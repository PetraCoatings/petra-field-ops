/**
 * The phone's "send when there's signal" queue for Time Clock presses, daily report saves and per diem
 * (docs/ARCHITECTURE_PLAN.md §8). Each press is kept on this phone with its
 * own id and the time it was tapped, and sent to /api/sync/* in the order
 * it was made. The server ignores a press it already has (same id), so
 * resending is always safe. Nothing is dropped silently: a press the server
 * refuses stays in the list, marked, until the person dismisses it.
 *
 * States: pending (saved on this phone) → sending → synced (server confirmed)
 *         or failed (the server said no: e.g. "already clocked in").
 */
import type { PendingOp } from "@/domain/per-diem/per-diem";
import type { PerDiemRefusal } from "@/domain/per-diem/refusals";

export type ClockPayload = {
  id: string;
  action: "clock_in" | "switch" | "break_start" | "break_end" | "clock_out";
  category?: "job" | "drive" | "ride" | null;
  projectId?: string | null;
  deviceTs: string;
  gps: { status: "captured"; lat: number; lng: number; accuracy: number } | { status: "denied" | "unavailable" | "timeout" | "not_requested" };
  employeeIds?: string[];
};
/** A daily report save (or submit) made with no signal; the newest one per report is kept. */
export type ReportPayload = {
  reportId: string;
  href: string; // the report's page, to open it from the Sync page
  label: string; // "Xbow RIB 3 · Mon, Nov 23"
  content: unknown;
  basedOn: number;
  submit: boolean;
  deviceTs: string;
};
/** A per diem change: a trip started or ended, cash handed out, a signature (see domain/per-diem). */
export type PerDiemPayload = PendingOp & {
  label: string; // "Acme Warehouse · Ivan · $120", for the Sync page
  href: string; // where to see it
};
type Base = {
  id: string;
  owner: string; // employee id of the person signed in when it was saved
  state: "pending" | "sending" | "synced" | "failed";
  error?: string;
  createdAt: string;
  syncedAt?: string;
};
export type OutboxItem =
  | (Base & { kind: "clock"; payload: ClockPayload; results?: { employeeId: string; ok: boolean; error?: string }[] })
  | (Base & { kind: "report"; payload: ReportPayload; results?: undefined; version?: number })
  | (Base & { kind: "perDiem"; payload: PerDiemPayload; results?: undefined; detail?: PerDiemRefusal });

/**
 * A refusal that means "it was already done": e.g. the crew lead clocked this
 * person in, then their own Clock in arrived. Their time is right, so it's
 * not shown as an error.
 */
const ALREADY: Record<ClockPayload["action"], string> = {
  clock_in: "already_clocked_in",
  clock_out: "not_clocked_in",
  break_start: "on_lunch",
  break_end: "not_on_lunch",
  switch: "no_change",
};
export function isAlreadyDone(action: ClockPayload["action"], error: string | undefined): boolean {
  return error !== undefined && ALREADY[action] === error;
}

const KEY = "petra.outbox.v1";
const EVENT = "petra-outbox";
const KEEP_SYNCED_MS = 24 * 3_600_000;

function read(): OutboxItem[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as OutboxItem[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function write(list: OutboxItem[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage full or blocked: nothing more we can do here
  }
  window.dispatchEvent(new Event(EVENT));
}

export function outboxItems(): OutboxItem[] {
  const now = Date.now();
  return read().filter((i) => i.state !== "synced" || !i.syncedAt || now - Date.parse(i.syncedAt) < KEEP_SYNCED_MS);
}
export function subscribeOutbox(fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", onStorage);
  };
}
function update(id: string, patch: Partial<Base> & { results?: unknown; version?: number; detail?: unknown }) {
  write(read().map((i) => (i.id === id ? ({ ...i, ...patch } as OutboxItem) : i)));
}
export function addToOutbox(owner: string, payload: ClockPayload): OutboxItem {
  const item: OutboxItem = { id: payload.id, kind: "clock", owner, payload, state: "pending", createdAt: new Date().toISOString() };
  if (!read().some((i) => i.id === item.id)) write([...read(), item]);
  return item;
}

/** Keeps a daily report save on this phone (replacing an older unsent one for the same report). */
export function queueReport(owner: string, payload: ReportPayload): OutboxItem {
  const id = `report:${payload.reportId}`;
  const item: OutboxItem = { id, kind: "report", owner, payload, state: "pending", createdAt: new Date().toISOString() };
  write([...read().filter((i) => i.id !== id), item]);
  return item;
}
export function queuedReport(reportId: string): Extract<OutboxItem, { kind: "report" }> | undefined {
  return read().find((i): i is Extract<OutboxItem, { kind: "report" }> => i.kind === "report" && i.payload.reportId === reportId && i.state !== "synced");
}

/**
 * Keeps a per diem change on this phone, then sends it. Resolves with what
 * happened within `waitMs`, like submitPress. Null means the phone couldn't
 * even keep it (storage full or blocked): it's about cash, so the screen must
 * say so rather than pretend it was saved.
 */
export async function submitPerDiem(owner: string, id: string, payload: PerDiemPayload, waitMs = 4000): Promise<Extract<OutboxItem, { kind: "perDiem" }> | null> {
  const find = () => read().find((i): i is Extract<OutboxItem, { kind: "perDiem" }> => i.id === id && i.kind === "perDiem") ?? null;
  if (!find()) write([...read(), { id, kind: "perDiem", owner, payload, state: "pending", createdAt: new Date().toISOString() }]);
  if (!find()) return null;
  await sendWithin(owner, id, waitMs);
  return find();
}

/** Per diem changes to show on top of what the server said when the screen was made (see pressesSince). */
export function perDiemSince(items: OutboxItem[], owner: string, asOf: number): PendingOp[] {
  return items
    .filter((i): i is Extract<OutboxItem, { kind: "perDiem" }> => i.kind === "perDiem" && i.owner === owner)
    .filter((i) => i.state === "pending" || i.state === "sending" || (i.state === "synced" && Date.parse(i.syncedAt ?? "") > asOf))
    .map((i) => ({ op: i.payload.op, deviceTs: i.payload.deviceTs, sent: i.state === "synced" }));
}
export function dismissOutboxItem(id: string) {
  write(read().filter((i) => i.id !== id));
}
export function retryOutboxItem(id: string) {
  update(id, { state: "pending", error: undefined });
}

let running: Promise<number> | null = null;

/**
 * Sends this person's waiting presses and report saves, oldest first. Stops at
 * the first one that can't reach the server (still no signal), so order is
 * kept. Returns how many the server answered (accepted or refused).
 */
export function syncOutbox(owner: string): Promise<number> {
  if (running) return running;
  // (The flag is cleared after the run is stored: a run with nothing to send
  // finishes synchronously, and clearing it inside would leave it stuck.)
  const run = (async () => {
    let answered = 0;
    {
      const waiting = read()
        .filter((i) => i.owner === owner && (i.state === "pending" || i.state === "sending"))
        .sort((a, b) => a.payload.deviceTs.localeCompare(b.payload.deviceTs));
      for (const item of waiting) {
        update(item.id, { state: "sending" });
        const url = { clock: "/api/sync/clock", report: "/api/sync/report", perDiem: "/api/sync/per-diem" }[item.kind];
        const body =
          item.kind === "clock"
            ? { ...item.payload, deviceNow: new Date().toISOString() }
            : item.kind === "perDiem"
              ? { ...item.payload.op, deviceTs: item.payload.deviceTs, deviceNow: new Date().toISOString() }
              : { id: item.payload.reportId, content: item.payload.content, basedOn: item.payload.basedOn, submit: item.payload.submit };
        let res: Response;
        try {
          // Weak signal can leave a request hanging for minutes and hold up the
          // whole queue: give up after 20 s and try again later. (Sending twice
          // is safe: each press and save carries its own id.)
          res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
        } catch {
          update(item.id, { state: "pending" });
          return answered; // no signal: try again later
        }
        if (res.status === 401) {
          update(item.id, { state: "pending" });
          return answered; // signed out: wait until they sign in again
        }
        const answer = (await res.json().catch(() => null)) as { ok: boolean; error?: string; results?: { employeeId: string; ok: boolean; error?: string }[]; version?: number; detail?: PerDiemRefusal } | null;
        if (!res.ok || !answer) {
          update(item.id, { state: "pending" });
          return answered; // server trouble: try again later
        }
        answered++;
        if (!answer.ok) {
          update(item.id, { state: "failed", error: answer.error ?? "generic", ...(item.kind === "perDiem" ? { detail: answer.detail } : {}) });
          continue;
        }
        if (item.kind === "report") {
          update(item.id, { state: "synced", syncedAt: new Date().toISOString(), version: answer.version });
          continue;
        }
        if (item.kind === "perDiem") {
          update(item.id, { state: "synced", syncedAt: new Date().toISOString(), error: undefined, detail: undefined });
          continue;
        }
        const mine = answer.results?.find((r) => r.employeeId === owner) ?? answer.results?.[0];
        const action = item.payload.action;
        const allFailed = answer.results?.every((r) => !r.ok && !isAlreadyDone(action, r.error));
        update(item.id, {
          state: allFailed ? "failed" : "synced",
          error: allFailed ? (mine?.error ?? "generic") : undefined,
          syncedAt: new Date().toISOString(),
          results: answer.results,
        });
      }
    }
    return answered;
  })();
  running = run.finally(() => {
    running = null;
  });
  return running;
}

async function sendWithin(owner: string, id: string, waitMs: number): Promise<void> {
  // A send already under way may have started before this item was added: run again once it ends.
  const send = async () => {
    await syncOutbox(owner);
    const now = read().find((i) => i.id === id);
    if (now && now.state === "pending") await syncOutbox(owner);
  };
  await Promise.race([send(), new Promise((r) => setTimeout(r, waitMs))]);
}

/**
 * Records a press: saved on the phone first, then sent. Resolves with what
 * happened within `waitMs` (kept short so nobody waits on a weak signal):
 * synced (with the server's answer), failed, or still saved on the phone and
 * sending in the background (see settledPress).
 */
export async function submitPress(owner: string, payload: ClockPayload, waitMs = 3000): Promise<Extract<OutboxItem, { kind: "clock" }>> {
  addToOutbox(owner, payload);
  await sendWithin(owner, payload.id, waitMs);
  return read().find((i) => i.id === payload.id) as Extract<OutboxItem, { kind: "clock" }>;
}

/** What the phone thinks the current status is, applying presses not sent yet on top of the server's. */
export type PredictedOpen = { kind: "work" | "lunch"; category: "job" | "drive" | "ride" | null; projectId: string | null; start: number } | null;
export function predictOpen(serverOpen: PredictedOpen, pending: ClockPayload[]): PredictedOpen {
  let open = serverOpen;
  for (const p of [...pending].sort((a, b) => a.deviceTs.localeCompare(b.deviceTs))) {
    const at = Date.parse(p.deviceTs);
    if (p.action === "clock_in" || p.action === "switch") open = { kind: "work", category: p.category ?? "job", projectId: p.projectId ?? null, start: at };
    else if (p.action === "break_start") open = open ? { ...open, kind: "lunch", start: at } : open;
    else if (p.action === "break_end") open = open ? { ...open, kind: "work", start: at } : open;
    else if (p.action === "clock_out") open = null;
  }
  return open;
}

/** Resolves once a press is answered (synced or failed), or with null after `timeoutMs`. */
export function settledPress(id: string, timeoutMs = 60_000): Promise<Extract<OutboxItem, { kind: "clock" }> | null> {
  return new Promise((resolve) => {
    const check = () => {
      const item = read().find((i) => i.id === id);
      if (item && item.kind === "clock" && (item.state === "synced" || item.state === "failed")) {
        stop();
        resolve(item);
      }
    };
    const timer = setTimeout(() => {
      stop();
      resolve(null);
    }, timeoutMs);
    const unsubscribe = subscribeOutbox(check);
    function stop() {
      clearTimeout(timer);
      unsubscribe();
    }
    check();
  });
}

/**
 * This person's own presses that the Time Clock screen should apply on top of
 * what the server said when the screen was made (`asOf`): everything not sent
 * yet, plus presses sent since then. The second part matters when the screen
 * was opened from the copy saved on the phone (no signal): without it, it
 * would show the status from when that copy was saved.
 */
export function pressesSince(items: OutboxItem[], owner: string, asOf: number): ClockPayload[] {
  return items
    .filter((i): i is Extract<OutboxItem, { kind: "clock" }> => i.kind === "clock" && i.owner === owner)
    .filter((i) => {
      if (i.state === "pending" || i.state === "sending") return true;
      if (i.state !== "synced" || Date.parse(i.payload.deviceTs) <= asOf) return false;
      const mine = i.results?.find((r) => r.employeeId === owner);
      return !mine || mine.ok || isAlreadyDone(i.payload.action, mine.error);
    })
    .map((i) => i.payload);
}
