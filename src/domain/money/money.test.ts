import { describe, expect, it } from "vitest";
import { centsToDecimal, formatMoney, parseMoney, toCents } from "./money";

describe("money", () => {
  it("reads what people type", () => {
    expect(parseMoney("120")).toBe(12000);
    expect(parseMoney(" $1,250.50 ")).toBe(125050);
    expect(parseMoney("40.5")).toBe(4050);
    for (const bad of ["", "0", "-5", "abc", "1.234", "12,50", "1e3", "9999999"]) expect(parseMoney(bad), bad).toBeNull();
  });
  it("keeps exact cents", () => {
    expect(toCents("1.10") + toCents(2.2)).toBe(330);
    expect(centsToDecimal(330)).toBe("3.30");
  });
  it("shows cents only when there are some", () => {
    expect(formatMoney(12000, "en")).toBe("$120");
    expect(formatMoney(4050, "en")).toBe("$40.50");
    expect(formatMoney(12000, "en", { cents: true })).toBe("$120.00");
    expect(formatMoney(12000, "es")).toBe("$120");
  });
});
