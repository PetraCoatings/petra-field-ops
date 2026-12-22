import { describe, expect, it } from "vitest";
import { isAlreadyDone, predictOpen, pressesSince, type ClockPayload, type OutboxItem, type PerDiemPayload } from "./outbox";

const press = (action: ClockPayload["action"], deviceTs: string, extra: Partial<ClockPayload> = {}): ClockPayload => ({
  id: deviceTs,
  action,
  deviceTs,
  gps: { status: "not_requested" },
  ...extra,
});

describe("status while presses wait to be sent", () => {
  it("applies waiting presses in the order they were made", () => {
    const pending = [
      press("switch", "2026-11-23T13:15:00Z", { category: "job", projectId: "p1" }),
      press("clock_in", "2026-11-23T12:00:00Z", { category: "drive" }),
    ];
    expect(predictOpen(null, pending)).toEqual({ kind: "work", category: "job", projectId: "p1", start: Date.parse("2026-11-23T13:15:00Z") });
    expect(predictOpen(null, [...pending, press("break_start", "2026-11-23T17:30:00Z")])).toMatchObject({ kind: "lunch", category: "job" });
    expect(predictOpen(null, [...pending, press("clock_out", "2026-11-23T22:45:00Z")])).toBeNull();
  });
  it("starts from what the server last said", () => {
    const server = { kind: "work" as const, category: "drive" as const, projectId: null, start: 1 };
    expect(predictOpen(server, [])).toBe(server);
    expect(predictOpen(server, [press("break_start", "2026-11-23T17:30:00Z")])).toMatchObject({ kind: "lunch", category: "drive" });
  });
});

describe("sending the queue", () => {
  it("keeps sending after a run that had nothing to send (regression)", async () => {
    const store = new Map<string, string>();
    const calls: string[] = [];
    Object.assign(globalThis, {
      window: {
        localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
        dispatchEvent: () => true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      fetch: async (_url: string, init: { body: string }) => {
        calls.push(JSON.parse(init.body).id);
        return new Response(JSON.stringify({ ok: true, results: [{ employeeId: "me", ok: true }] }), { status: 200 });
      },
    });
    const { syncOutbox, submitPress } = await import("./outbox");
    await syncOutbox("me"); // nothing waiting: finishes at once
    const item = await submitPress("me", { id: "a", action: "clock_in", category: "job", deviceTs: "2026-11-23T12:00:00Z", gps: { status: "not_requested" } }, 2000);
    expect(calls).toEqual(["a"]);
    expect(item.state).toBe("synced");
    // Sending again never repeats a confirmed press.
    await syncOutbox("me");
    expect(calls).toEqual(["a"]);
  });
});

describe("a press made while another send is under way", () => {
  it("is still sent right away", async () => {
    const store = new Map<string, string>();
    const calls: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    Object.assign(globalThis, {
      window: {
        localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
        dispatchEvent: () => true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      fetch: async (_url: string, init: { body: string }) => {
        const id = JSON.parse(init.body).id;
        calls.push(id);
        if (id === "first") await gate; // the first send is slow
        return new Response(JSON.stringify({ ok: true, results: [{ employeeId: "me", ok: true }] }), { status: 200 });
      },
    });
    const { addToOutbox, syncOutbox, submitPress } = await import("./outbox");
    addToOutbox("me", { id: "first", action: "clock_in", category: "job", deviceTs: "2026-11-23T12:00:00Z", gps: { status: "not_requested" } });
    const slow = syncOutbox("me");
    const pressed = submitPress("me", { id: "second", action: "clock_out", deviceTs: "2026-11-23T13:00:00Z", gps: { status: "not_requested" } }, 3000);
    release();
    await slow;
    expect((await pressed).state).toBe("synced");
    expect(calls).toEqual(["first", "second"]);
  });
});

describe("the Time Clock status opened from the copy saved on the phone", () => {
  const me = "me";
  const press = (id: string, action: ClockPayload["action"], at: string): ClockPayload => ({ id, action, category: action === "clock_in" ? "job" : null, deviceTs: at, gps: { status: "not_requested" } });
  const item = (p: ClockPayload, state: OutboxItem["state"], results?: { employeeId: string; ok: boolean; error?: string }[]): OutboxItem => ({ id: p.id, kind: "clock", owner: me, state, createdAt: p.deviceTs, payload: p, results });
  const savedAt = Date.parse("2026-11-25T13:00:00Z"); // when the saved copy was made

  it("applies presses sent since the copy was made, and everything not sent yet", () => {
    const items = [
      item(press("a", "clock_in", "2026-11-25T12:00:00Z"), "synced", [{ employeeId: me, ok: true }]), // already in the copy
      item(press("b", "break_start", "2026-11-25T17:00:00Z"), "synced", [{ employeeId: me, ok: true }]), // sent after the copy
      item(press("c", "break_end", "2026-11-25T17:30:00Z"), "pending"),
      item(press("d", "clock_out", "2026-11-25T18:00:00Z"), "synced", [{ employeeId: me, ok: false, error: "before_last_entry" }]), // refused
      { ...item(press("e", "clock_out", "2026-11-25T19:00:00Z"), "pending"), owner: "someone else" },
    ];
    expect(pressesSince(items, me, savedAt).map((p) => p.id)).toEqual(["b", "c"]);
    // So the screen shows "back from lunch", not the morning's status.
    expect(predictOpen({ kind: "work", category: "job", projectId: null, start: Date.parse("2026-11-25T12:00:00Z") }, pressesSince(items, me, savedAt))).toMatchObject({ kind: "work", start: Date.parse("2026-11-25T17:30:00Z") });
  });

  it("treats \"already done\" as fine (the crew lead did it first)", () => {
    expect(isAlreadyDone("clock_in", "already_clocked_in")).toBe(true);
    expect(isAlreadyDone("clock_out", "not_clocked_in")).toBe(true);
    expect(isAlreadyDone("clock_out", "before_last_entry")).toBe(false);
    expect(isAlreadyDone("clock_in", undefined)).toBe(false);
    const already = item(press("f", "clock_in", "2026-11-25T14:00:00Z"), "synced", [{ employeeId: me, ok: false, error: "already_clocked_in" }]);
    expect(pressesSince([already], me, savedAt).map((p) => p.id)).toEqual(["f"]);
  });
});

describe("per diem in the queue", () => {
  const phone = (answer: (body: Record<string, unknown>) => Response | Promise<Response>, setItem?: () => void) => {
    const store = new Map<string, string>();
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    Object.assign(globalThis, {
      window: {
        localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: setItem ?? ((k: string, v: string) => store.set(k, v)) },
        dispatchEvent: () => true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      fetch: async (url: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        calls.push({ url, body });
        return answer(body);
      },
    });
    return calls;
  };
  const handout = (deviceTs: string): PerDiemPayload => ({ op: { op: "handout", handoutId: "h1", tripId: "t1", employeeId: "ivan", cents: 12000 }, deviceTs, label: "Acme · Ivan · $120", href: "/jobs/p1" });
  const sign = (deviceTs: string): PerDiemPayload => ({ op: { op: "sign", signatureId: "s1", handoutId: "h1", cents: 12000, wording: "I received $120", image: "data:image/png;base64,AA==", gps: { status: "denied" } }, deviceTs, label: "Acme · Ivan · $120", href: "/jobs/p1" });

  it("keeps cash and its signature with no signal, then sends them in order", async () => {
    let signal = false;
    const calls = phone(() => {
      if (!signal) throw new Error("no signal");
      return new Response(JSON.stringify({ ok: true }));
    });
    const { submitPerDiem, syncOutbox, outboxItems, perDiemSince } = await import("./outbox");
    expect((await submitPerDiem("lead", "a", handout("2026-12-08T12:00:00Z")))?.state).toBe("pending");
    expect((await submitPerDiem("lead", "b", sign("2026-12-08T12:01:00Z")))?.state).toBe("pending");
    expect(perDiemSince(outboxItems(), "lead", 0).map((p) => p.op.op)).toEqual(["handout", "sign"]);
    expect(perDiemSince(outboxItems(), "someone-else", 0)).toEqual([]);
    signal = true;
    calls.length = 0;
    expect(await syncOutbox("lead")).toBe(2);
    expect(calls.map((c) => [c.url, c.body.op])).toEqual([["/api/sync/per-diem", "handout"], ["/api/sync/per-diem", "sign"]]);
    expect(calls[0].body).toMatchObject({ cents: 12000, deviceTs: "2026-12-08T12:00:00Z" });
    expect(outboxItems().map((i) => i.state)).toEqual(["synced", "synced"]);
  });

  it("keeps what the server refused, with whose other trip it is", async () => {
    const detail = { conflicts: [{ name: "Ivan", job: "Other job", startedBy: "Maria", from: "2026-12-01", to: null }] };
    phone(() => new Response(JSON.stringify({ ok: false, error: "conflict", detail })));
    const { submitPerDiem } = await import("./outbox");
    expect(await submitPerDiem("lead", "c", { op: { op: "start", tripId: "t9", projectId: "p1", start: "2026-12-08", firstDayCounts: false, employeeIds: ["ivan"] }, deviceTs: "2026-12-08T12:00:00Z", label: "Acme", href: "/jobs/p1" })).toMatchObject({ state: "failed", error: "conflict", detail });
  });

  it("says so when the phone can't even keep it", async () => {
    const calls = phone(() => new Response(JSON.stringify({ ok: true })), () => {
      throw new Error("QuotaExceededError");
    });
    const { submitPerDiem } = await import("./outbox");
    expect(await submitPerDiem("lead", "d", handout("2026-12-08T12:00:00Z"))).toBeNull();
    expect(calls).toEqual([]);
  });
});
