import { describe, expect, it } from "vitest";
import type { PdHandout, PdMember, PdTrip } from "./per-diem";
import { byGiver, byJob, byPerson, openItems } from "./report";

const member = (employeeId: string, start: string, end: string | null): PdMember => ({ employeeId, start, firstDayCounts: true, ownStart: false, end, lastDayCounts: true, ownEnd: false, active: true });
const cash = (id: string, employeeId: string, dollars: number, handedOn: string, p: Partial<PdHandout> = {}): PdHandout => ({
  id, employeeId, cents: dollars * 100, days: null, givenBy: "lead", handedOn, status: "active", signStatus: "signed", disputeNote: null, voidReason: null, voidedBy: null, signature: null, ...p,
});
const trip = (id: string, projectId: string, start: string, end: string | null, people: string[], handouts: PdHandout[] = []): PdTrip => ({
  id, projectId, start, firstDayCounts: true, end, lastDayCounts: true, rateCents: 4000, status: "active", startedBy: "lead", voidReason: null, changeReason: null, members: people.map((p) => member(p, start, end)), skipped: [], handouts,
});
const names = { person: (id: string | null) => id ?? "?", job: (id: string) => id };
const TODAY = "2026-12-22";
// Nov 28 to Dec 2 (5 days) for Ana and Ben; still running since Dec 7 for Ana.
const trips = [
  trip("t1", "p1", "2026-11-28", "2026-12-02", ["ana", "ben"], [
    cash("h1", "ana", 120, "2026-11-30"),
    cash("h2", "ana", 80, "2026-12-02", { givenBy: "pm" }),
    cash("h3", "ben", 100, "2026-12-01", { signStatus: "waiting" }),
    cash("h4", "ben", 900, "2026-12-01", { status: "void", voidReason: "typo" }),
  ]),
  trip("t2", "p2", "2026-12-07", null, ["ana"], [cash("h5", "ana", 700, "2026-12-08", { signStatus: "disputed", disputeNote: "only 600" })]),
];

describe("per diem reports", () => {
  it("by job: whole-trip figures for any trip that touches the dates", () => {
    const r = byJob(trips, { from: "2026-12-01", to: "2026-12-05" }, TODAY, names);
    expect(r.map((x) => x.trip.id)).toEqual(["t1"]);
    expect(r[0].people.map((p) => [p.employeeId, p.days, p.owedCents, p.handedCents, p.leftCents])).toEqual([
      ["ana", 5, 20000, 20000, 0],
      ["ben", 5, 20000, 10000, 10000],
    ]);
    expect(r[0].people[1].handouts.map((h) => h.id)).toEqual(["h3", "h4"]); // the voided one stays listed
  });

  it("by person: only days and cash inside the dates; what's left is for everything", () => {
    const r = byPerson(trips, { from: "2026-12-01", to: "2026-12-31" }, TODAY, names);
    const ana = r.find((x) => x.employeeId === "ana")!;
    // Dec 1–2, then Dec 7–22.
    expect([ana.days, ana.owedCents, ana.handedCents]).toEqual([18, 72000, 78000]);
    expect(ana.leftCents).toBe(0); // $60 ahead on t2, nothing left on t1
    expect(r.find((x) => x.employeeId === "ben")!.leftCents).toBe(10000);
  });

  it("by giver: voided cash is listed but not counted", () => {
    const r = byGiver(trips, { from: "2026-12-01", to: "2026-12-05" }, names);
    expect(r.map((g) => [g.giverId, g.totalCents, g.rows.map((x) => x.h.id)])).toEqual([
      ["lead", 10000, ["h3", "h4"]],
      ["pm", 8000, ["h2"]],
    ]);
  });

  it("needs attention: running trips, people owed, and cash not signed for", () => {
    const r = openItems(trips, TODAY, names);
    expect(r.running).toEqual([{ trip: trips[1], remind: true }]);
    expect(r.owed.map((o) => [o.employeeId, o.leftCents])).toEqual([["ben", 10000]]);
    expect(r.unsigned.map((x) => x.h.id)).toEqual(["h5", "h3"]);
  });

  it("filters by job and person", () => {
    expect(byJob(trips, { projectId: "p2" }, TODAY, names).map((x) => x.trip.id)).toEqual(["t2"]);
    expect(byPerson(trips, { employeeId: "ben" }, TODAY, names).map((x) => x.employeeId)).toEqual(["ben"]);
    expect(byGiver(trips, { employeeId: "pm" }, names).map((x) => x.giverId)).toEqual(["pm"]);
  });
});
