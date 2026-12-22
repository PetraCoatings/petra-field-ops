import { describe, expect, it } from "vitest";
import { CATEGORIES, receiptProblem, toExpenseError, totals, type Expense } from "./expenses";

const ok = { spentOn: "2026-12-20", vendor: "Love's", cents: 8415, category: "fuel" as const, description: "diesel for the truck" };

describe("a receipt", () => {
  it("lists the categories in the owner's order", () => {
    expect(CATEGORIES).toEqual(["fuel", "sundries", "lodging", "meals", "auto", "materials", "tools", "other"]);
  });
  it("needs a photo and every field but the note; not a future date", () => {
    const today = "2026-12-22";
    expect(receiptProblem(ok, today, 1)).toBeNull();
    expect(receiptProblem(ok, today, 0)).toBe("no_photo");
    expect(receiptProblem({ ...ok, spentOn: "2026-12-23" }, today, 1)).toBe("bad_date");
    expect(receiptProblem({ ...ok, spentOn: "" }, today, 1)).toBe("bad_date");
    expect(receiptProblem({ ...ok, vendor: " " }, today, 1)).toBe("bad_vendor");
    expect(receiptProblem({ ...ok, cents: null }, today, 1)).toBe("bad_amount");
    expect(receiptProblem({ ...ok, category: null }, today, 1)).toBe("bad_category");
    expect(receiptProblem({ ...ok, description: "x" }, today, 1)).toBe("bad_description");
  });
  it("turns an unknown refusal into a general message", () => {
    expect(toExpenseError("void")).toBe("void");
    expect(toExpenseError("boom")).toBe("generic");
    expect(toExpenseError(undefined)).toBe("generic");
  });
});

describe("totals", () => {
  const e = (over: Partial<Expense>) => ({ status: "active" as const, cents: 1000, category: "fuel" as const, paidWith: "company_card" as const, reimbursement: null, ...over });
  it("adds up by category and by who paid, leaving out voided and not approved receipts", () => {
    const t = totals([e({}), e({ category: "tools", cents: 2550, paidWith: "own_money", reimbursement: "waiting" }), e({ cents: 5 }), e({ status: "void", cents: 99999 }), e({ paidWith: "own_money", reimbursement: "declined", cents: 777 })]);
    expect(t).toEqual({
      cents: 3555,
      count: 3,
      byCategory: [
        { category: "fuel", cents: 1005 },
        { category: "tools", cents: 2550 },
      ],
      byPaidWith: { company_card: 1005, own_money: 2550 },
    });
  });
});
