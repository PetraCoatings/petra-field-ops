import { describe, expect, it } from "vitest";
import { cleanReading, fillIn } from "./reading";

const today = "2026-12-22";
const good = { vendor: "  Harbor   Freight ", date: "2026-12-20", total: "38.5", category: "tools", description: "socket set" };

describe("what was read from a receipt photo", () => {
  it("keeps what the form would accept", () => {
    expect(cleanReading(good, today)).toEqual({ vendor: "Harbor Freight", spentOn: "2026-12-20", amount: "38.50", category: "tools", description: "socket set" });
  });
  it("leaves out anything missing, unclear or impossible", () => {
    expect(cleanReading({ vendor: null, date: null, total: null, category: null, description: null }, today)).toEqual({});
    for (const date of ["2026-12-23", "2025-12-01", "2026-02-30", "12/20/2026", "2026-13-01"]) expect(cleanReading({ ...good, date }, today).spentOn).toBeUndefined();
    for (const total of ["0", "0.00", "-5.00", "about 40", "1,204.50", "12.345"]) expect(cleanReading({ ...good, total }, today).amount).toBeUndefined();
    expect(cleanReading({ ...good, category: "beer", description: "x", vendor: "  " }, today)).toEqual({ spentOn: "2026-12-20", amount: "38.50" });
  });
  it("never replaces what the person typed", () => {
    expect(fillIn(cleanReading(good, today), new Set(["amount", "vendor", "note"]))).toEqual({ spentOn: "2026-12-20", category: "tools", description: "socket set" });
  });
});
