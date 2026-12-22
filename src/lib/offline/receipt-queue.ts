/**
 * Expense receipts are always kept on this phone first (IndexedDB, with their
 * photos) and then sent: photos to the private receipts bucket, then the
 * receipt itself (/api/sync/expense). With no signal they wait and go later,
 * like job photos. Ids are made on the phone, so a retry never saves one
 * twice; a receipt the server refuses stays listed, marked, until removed.
 */
import { createClient } from "@/lib/supabase/client";
import { toExpenseError, type Category, type ExpenseError, type PaidWith } from "@/domain/expenses/expenses";
import { idbStore } from "./idb";
import { isNetworkError } from "./photo-queue";

export type ReceiptPhoto = { id: string; full: Blob; thumb: Blob; width: number; height: number };
export type NewReceipt = {
  id: string;
  owner: string;
  projectId: string;
  jobName: string;
  spentOn: string;
  vendor: string;
  cents: number;
  category: Category;
  description: string;
  paidWith: PaidWith;
  note: string;
  photos: ReceiptPhoto[];
  deviceTs: string;
};
export type QueuedReceipt = NewReceipt & { state: "pending" | "failed"; error?: ExpenseError };

const store = idbStore<QueuedReceipt>("petra-receipts", "queue", "id");
const COUNTS = "petra.receiptq.v1"; // { [owner]: { pending, failed } } so the header badge can read it instantly
const EVENT = "petra-outbox";
type Counts = Record<string, { pending: number; failed: number }>;

export async function queuedReceipts(owner: string): Promise<QueuedReceipt[]> {
  try {
    return (await store.all()).filter((r) => r.owner === owner).sort((a, b) => a.deviceTs.localeCompare(b.deviceTs));
  } catch {
    return [];
  }
}

async function refreshCounts() {
  const counts: Counts = {};
  for (const r of await store.all().catch(() => [])) {
    const c = (counts[r.owner] ??= { pending: 0, failed: 0 });
    c[r.state]++;
  }
  try {
    window.localStorage.setItem(COUNTS, JSON.stringify(counts));
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(EVENT));
}
export function receiptCounts(owner: string): { pending: number; failed: number } {
  try {
    return (JSON.parse(window.localStorage.getItem(COUNTS) ?? "{}") as Counts)[owner] ?? { pending: 0, failed: 0 };
  } catch {
    return { pending: 0, failed: 0 };
  }
}

export async function removeQueuedReceipt(id: string): Promise<void> {
  await store.remove(id);
  await refreshCounts();
}
export async function retryQueuedReceipt(id: string): Promise<void> {
  const r = await store.get(id);
  if (r) await store.put({ ...r, state: "pending", error: undefined });
  await refreshCounts();
}

type Sent = "ok" | "network" | ExpenseError;

async function send(r: QueuedReceipt): Promise<Sent> {
  try {
    const supabase = createClient();
    // Signed out: keep it and send it once they've signed in again.
    if (!(await supabase.auth.getSession()).data.session) return "network";
    for (const p of r.photos) {
      for (const [path, blob] of [
        [`${r.projectId}/${p.id}.jpg`, p.full],
        [`${r.projectId}/${p.id}_thumb.jpg`, p.thumb],
      ] as const) {
        const { error } = await supabase.storage.from("receipts").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (error && !/exists|duplicate/i.test(error.message)) {
          const status = Number((error as { status?: unknown; statusCode?: unknown }).status ?? 0);
          return isNetworkError(error) || status >= 500 || status === 429 ? "network" : "forbidden";
        }
      }
    }
    const res = await fetch("/api/sync/expense", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        id: r.id,
        projectId: r.projectId,
        spentOn: r.spentOn,
        vendor: r.vendor,
        cents: r.cents,
        category: r.category,
        description: r.description,
        paidWith: r.paidWith,
        note: r.note,
        deviceTs: r.deviceTs,
        photos: r.photos.map((p) => ({ id: p.id, width: p.width, height: p.height, sizeBytes: p.full.size })),
      }),
    });
    if (res.status === 401 || res.status >= 500 || res.redirected) return "network";
    const body = (await res.json()) as { ok: boolean; error?: string };
    return body.ok ? "ok" : toExpenseError(body.error);
  } catch (e) {
    return isNetworkError(e) ? "network" : "generic";
  }
}

let running: Promise<number> | null = null;

/** Sends this person's waiting receipts, oldest first; stops when there's no signal. Returns how many were sent. */
export function syncReceipts(owner: string): Promise<number> {
  if (running) return running;
  running = (async () => {
    let sent = 0;
    for (const r of (await queuedReceipts(owner)).filter((x) => x.state === "pending")) {
      const result = await send(r);
      if (result === "network") break;
      if (result === "ok") {
        await store.remove(r.id);
        sent++;
      } else {
        await store.put({ ...r, state: "failed", error: result });
      }
    }
    await refreshCounts();
    return sent;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Keeps a new receipt on the phone, then tries to send it. A refused one is handed back, not kept. */
export async function submitReceipt(r: NewReceipt): Promise<"sent" | "queued" | ExpenseError> {
  try {
    await store.put({ ...r, state: "pending" });
  } catch {
    return "storage";
  }
  await refreshCounts();
  if (running) await running; // a send that started before this receipt was kept
  await syncReceipts(r.owner);
  const left = await store.get(r.id).catch(() => undefined);
  if (!left) return "sent";
  if (left.state === "pending") return "queued";
  await removeQueuedReceipt(r.id);
  return left.error ?? "generic";
}
