import { describe, expect, it } from "vitest";
import { applyOps, balanceFor, blockDays, memberDays, needsEndReminder, tripPeople, type PdHandout, type PdMember, type PdTrip, type PendingOp } from "./per-diem";

const member = (x: Partial<PdMember> = {}): PdMember => ({ employeeId: "ivan", start: "2026-12-07", firstDayCounts: false, ownStart: false, end: null, lastDayCounts: false, ownEnd: false, active: true, ...x });
const cash = (x: Partial<PdHandout> = {}): PdHandout => ({ id: "h", employeeId: "ivan", cents: 4000, days: 1, givenBy: "carlos", handedOn: "2026-12-08", status: "active", signStatus: "waiting", disputeNote: null, voidReason: null, voidedBy: null, signature: null, ...x });
const trip = (x: Partial<PdTrip> = {}): PdTrip => ({ id: "t", projectId: "job", start: "2026-12-07", firstDayCounts: false, end: null, lastDayCounts: false, rateCents: 4000, status: "active", startedBy: "carlos", voidReason: null, changeReason: null, members: [member()], skipped: [], handouts: [], ...x });
const counted = (m: PdMember, skipped: PdTrip["skipped"], today: string) => memberDays(m, skipped, today).filter((d) => d.counts).map((d) => d.day.slice(8));

describe("which days count", () => {
  it("every day while running, but not the drive-up day unless marked", () => {
    expect(counted(member(), [], "2026-12-10")).toEqual(["08", "09", "10"]);
    expect(counted(member({ firstDayCounts: true }), [], "2026-12-10")).toEqual(["07", "08", "09", "10"]);
  });
  it("not the drive-home day unless marked, and nothing after it", () => {
    expect(counted(member({ end: "2026-12-11" }), [], "2026-12-20")).toEqual(["08", "09", "10"]);
    expect(counted(member({ end: "2026-12-11", lastDayCounts: true }), [], "2026-12-20")).toEqual(["08", "09", "10", "11"]);
  });
  it("not days unchecked for that person", () => {
    expect(counted(member(), [{ employeeId: "ivan", day: "2026-12-09" }, { employeeId: "oscar", day: "2026-12-08" }], "2026-12-10")).toEqual(["08", "10"]);
  });
  it("a one-day trip counts if either box was checked", () => {
    const one = { end: "2026-12-07" };
    expect(counted(member(one), [], "2026-12-20")).toEqual([]);
    expect(counted(member({ ...one, firstDayCounts: true }), [], "2026-12-20")).toEqual(["07"]);
    expect(counted(member({ ...one, lastDayCounts: true }), [], "2026-12-20")).toEqual(["07"]);
  });
  it("nothing before the trip starts, across a month and a year end", () => {
    expect(memberDays(member(), [], "2026-12-06")).toEqual([]);
    expect(counted(member({ start: "2026-12-30" }), [], "2027-01-02")).toEqual(["31", "01", "02"]);
  });
});

describe("money", () => {
  it("owed, handed out and left; voided cash doesn't count, disputed cash does", () => {
    const t = trip({ handouts: [cash(), cash({ id: "h2", cents: 2550, signStatus: "disputed" }), cash({ id: "h3", status: "void" })] });
    expect(balanceFor(t, "ivan", "2026-12-10")).toEqual({ employeeId: "ivan", days: 3, owedCents: 12000, handedCents: 6550, leftCents: 5450, waiting: 1, disputed: 1 });
  });
  it("a lump sum handed out ahead shows as a minus", () => {
    expect(balanceFor(trip({ handouts: [cash({ cents: 20000 })] }), "ivan", "2026-12-08").leftCents).toBe(-16000);
  });
  it("uses the trip's own rate and a date range", () => {
    expect(balanceFor(trip({ rateCents: 5000, handouts: [cash()] }), "ivan", "2026-12-12", { from: "2026-12-09", to: "2026-12-10" })).toMatchObject({ days: 2, owedCents: 10000, handedCents: 0 });
  });
  it("a voided trip owes nothing but its people still show", () => {
    const t = trip({ status: "void", members: [member({ active: false })] });
    expect(balanceFor(t, "ivan", "2026-12-12").owedCents).toBe(0);
    expect(tripPeople(t)).toEqual(["ivan"]);
  });
});

it("reminds after 14 days, only while running", () => {
  expect(needsEndReminder(trip(), "2026-12-20")).toBe(false);
  expect(needsEndReminder(trip(), "2026-12-21")).toBe(true);
  expect(needsEndReminder(trip({ end: "2026-12-21" }), "2026-12-30")).toBe(false);
  expect(needsEndReminder(trip({ status: "void" }), "2026-12-30")).toBe(false);
});

describe("changes waiting on the phone", () => {
  const ctx = { me: "carlos", rateCents: 4000, projectId: "job", dateOf: (iso: string) => iso.slice(0, 10) };
  const ops: PendingOp[] = [
    { deviceTs: "2026-12-09T15:00:00Z", op: { op: "handout", handoutId: "h1", tripId: "new", employeeId: "ivan", cents: 8000 } },
    { deviceTs: "2026-12-07T12:00:00Z", op: { op: "start", tripId: "new", projectId: "job", start: "2026-12-07", firstDayCounts: true, employeeIds: ["carlos", "ivan"] } },
    { deviceTs: "2026-12-09T15:01:00Z", op: { op: "sign", signatureId: "s", handoutId: "h1", cents: 8000, wording: "…", image: "data:", gps: { status: "denied" } } },
    { deviceTs: "2026-12-10T12:00:00Z", op: { op: "day", tripId: "new", day: "2026-12-08", employeeIds: ["ivan"], counts: false } },
    { deviceTs: "2026-12-11T12:00:00Z", op: { op: "end", tripId: "new", end: "2026-12-11", lastDayCounts: false } },
  ];
  it("a whole trip works with no signal: start, cash, signature, a day off, end", () => {
    const [t] = applyOps([], ops, ctx);
    expect(t).toMatchObject({ start: "2026-12-07", end: "2026-12-11", unsent: true });
    expect(t.handouts).toMatchObject([{ id: "h1", signStatus: "signed", handedOn: "2026-12-09", givenBy: "carlos", signature: { device: "giver_phone" } }]);
    expect(balanceFor(t, "ivan", "2026-12-20")).toMatchObject({ days: 3, owedCents: 12000, leftCents: 4000 });
    expect(balanceFor(t, "carlos", "2026-12-20")).toMatchObject({ days: 4 });
  });
  it("applying them again on top of the server's copy changes nothing", () => {
    const once = applyOps([], ops, ctx);
    expect(applyOps(once, ops, ctx)).toEqual(once);
  });
  it("ignores another job's trip", () => {
    expect(applyOps([], [{ deviceTs: "1", op: { op: "start", tripId: "x", projectId: "elsewhere", start: "2026-12-07", firstDayCounts: false, employeeIds: ["ivan"] } }], ctx)).toEqual([]);
  });
  it("joining late, going home early, and being taken off", () => {
    const early = applyOps([trip()], [{ deviceTs: "1", op: { op: "member", tripId: "t", employeeId: "ivan", start: null, firstDayCounts: false, end: "2026-12-09", lastDayCounts: false, remove: false } }], ctx);
    expect(counted(early[0].members[0], [], "2026-12-20")).toEqual(["08"]);
    // Ending the trip later doesn't move his own last day.
    expect(applyOps(early, [{ deviceTs: "2", op: { op: "end", tripId: "t", end: "2026-12-12", lastDayCounts: true } }], ctx)[0].members[0]).toMatchObject({ end: "2026-12-09", ownEnd: true });
    const late = applyOps([trip()], [{ deviceTs: "1", op: { op: "member", tripId: "t", employeeId: "oscar", start: "2026-12-10", firstDayCounts: true, end: null, lastDayCounts: false, remove: false } }], ctx);
    expect(balanceFor(late[0], "oscar", "2026-12-11").days).toBe(2);
    const off = applyOps([trip()], [{ deviceTs: "1", op: { op: "member", tripId: "t", employeeId: "ivan", start: null, firstDayCounts: false, end: null, lastDayCounts: false, remove: true } }], ctx);
    expect(tripPeople(off[0])).toEqual([]);
  });
});

describe("blocks of days", () => {
  it("3 days at $40 is $120; any other amount isn't a block", () => {
    expect(blockDays(12000, 4000)).toBe(3);
    expect(blockDays(4000, 4000)).toBe(1);
    expect(blockDays(10000, 4000)).toBeNull();
    expect(blockDays(-4000, 4000)).toBeNull();
  });
});

describe("saved on this phone", () => {
  it("is only said until the server has it", () => {
    const start = { op: { op: "start" as const, tripId: "t1", projectId: "p1", start: "2026-12-08", firstDayCounts: true, employeeIds: ["ivan"] }, deviceTs: "2026-12-08T12:00:00Z" };
    const ctx = { me: "carlos", rateCents: 4000, dateOf: (iso: string) => iso.slice(0, 10) };
    expect(applyOps([], [start], ctx)[0].unsent).toBe(true);
    expect(applyOps([], [{ ...start, sent: true }], ctx)[0].unsent).toBe(false);
  });
});
