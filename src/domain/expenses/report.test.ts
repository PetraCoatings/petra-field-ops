import { describe, expect, it } from "vitest";
import type { Expense } from "./expenses";
import { expenseReport, reportFilter } from "./report";

let n = 0;
const e = (over: Partial<Expense>): Expense => ({
  id: `e${++n}`,
  projectId: "acme",
  spentOn: "2026-12-10",
  vendor: "Love's",
  cents: 1000,
  category: "fuel",
  description: "diesel",
  paidWith: "company_card",
  note: null,
  enteredBy: "carlos",
  status: "active",
  voidReason: null,
  voidedBy: null,
  reimbursement: null,
  decidedBy: null,
  declineReason: null,
  paidBackHow: null,
  paidBackOn: null,
  paidBackBy: null,
  reconciledBy: null,
  reconciledAt: null,
  ...over,
});
const job = (id: string) => ({ acme: "Acme Warehouse", zed: "Zed Plant" })[id] ?? "?";
const all = [
  e({ id: "card", cents: 8415, reconciledAt: "2026-12-11T15:00:00Z", reconciledBy: "olivia" }),
  e({ id: "tools", projectId: "zed", category: "tools", cents: 3850, spentOn: "2026-12-05" }),
  e({ id: "own", paidWith: "own_money", reimbursement: "waiting", cents: 6100, spentOn: "2026-12-31" }),
  e({ id: "declined", paidWith: "own_money", reimbursement: "declined", cents: 500 }),
  e({ id: "void", status: "void", cents: 99999 }),
  e({ id: "november", spentOn: "2026-11-30", cents: 777 }),
];
const dec = { from: "2026-12-01", to: "2026-12-31", status: "counted" as const };
const ids = (f: Partial<Parameters<typeof expenseReport>[1]>) => expenseReport(all, { ...dec, ...f }, job).rows.map((r) => r.id);

describe("expense report", () => {
  it("lists what counts in the dates, first and last day included, oldest first", () => {
    const r = expenseReport(all, dec, job);
    expect(r.rows.map((x) => x.id)).toEqual(["tools", "card", "own"]);
    expect(r.totalCents).toBe(8415 + 3850 + 6100);
    expect(r.byJob).toEqual([
      { key: "acme", cents: 14515, count: 2 },
      { key: "zed", cents: 3850, count: 1 },
    ]);
    expect(r.byCategory).toEqual([
      { key: "fuel", cents: 14515, count: 2 },
      { key: "tools", cents: 3850, count: 1 },
    ]);
    expect(r.openCount).toBe(2);
  });
  it("filters by job, category, how it was paid and status", () => {
    expect(ids({ projectId: "zed" })).toEqual(["tools"]);
    expect(ids({ category: "fuel" })).toEqual(["card", "own"]);
    expect(ids({ paidWith: "own_money" })).toEqual(["own"]);
    expect(ids({ status: "open" })).toEqual(["tools", "own"]);
    expect(ids({ status: "waiting" })).toEqual(["own"]);
    expect(ids({ status: "declined" })).toEqual(["declined"]);
    expect(ids({ status: "void" })).toEqual(["void"]);
  });
  it("keeps the card total for the dates whole, whatever else is filtered", () => {
    expect(expenseReport(all, { ...dec, projectId: "zed", category: "tools", status: "open" }, job).cardCents).toBe(8415 + 3850);
  });
  it("reads the filters from the address and ignores nonsense", () => {
    expect(reportFilter({}, "2026-12-22")).toEqual({ from: "2026-12-01", to: "2026-12-22", projectId: undefined, category: undefined, paidWith: undefined, status: "counted" });
    expect(reportFilter({ from: "2026-13-01", category: "beer", paid: "own_money", status: "open", project: "x" }, "2026-12-22")).toMatchObject({ from: "2026-12-01", category: undefined, paidWith: "own_money", status: "open", projectId: undefined });
  });
});
