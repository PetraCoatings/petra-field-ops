/** Job expense receipts: the rules the screens share. The database checks them all again. */
export const CATEGORIES = ["fuel", "sundries", "lodging", "meals", "auto", "materials", "tools", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const PAID_WITH = ["company_card", "own_money"] as const;
export type PaidWith = (typeof PAID_WITH)[number];
export const REIMBURSEMENTS = ["waiting", "approved", "paid", "declined"] as const;
export type Reimbursement = (typeof REIMBURSEMENTS)[number];
export const MAX_PHOTOS = 10;

export type Expense = {
  id: string;
  projectId: string;
  spentOn: string; // YYYY-MM-DD
  vendor: string;
  cents: number;
  category: Category;
  description: string;
  paidWith: PaidWith;
  note: string | null;
  enteredBy: string | null;
  status: "active" | "void";
  voidReason: string | null;
  voidedBy: string | null;
  reimbursement: Reimbursement | null;
  decidedBy: string | null;
  declineReason: string | null;
  paidBackHow: string | null;
  paidBackOn: string | null;
  paidBackBy: string | null;
  /** Entered in QuickBooks: who ticked it off, and when. */
  reconciledBy: string | null;
  reconciledAt: string | null;
};

/** Why a receipt wasn't accepted, in words the screens can translate (expenses.errors.*). */
export const EXPENSE_ERRORS = [
  "forbidden",
  "invalid",
  "generic",
  "storage",
  "bad_photo",
  "no_photo",
  "bad_date",
  "bad_vendor",
  "bad_amount",
  "bad_category",
  "bad_description",
  "missing",
  "void",
  "reason_required",
  "how_required",
  "changed",
  "already_paid",
] as const;
export type ExpenseError = (typeof EXPENSE_ERRORS)[number];
export function toExpenseError(v: unknown): ExpenseError {
  return (EXPENSE_ERRORS as readonly unknown[]).includes(v) ? (v as ExpenseError) : "generic";
}

export type ReceiptFields = { spentOn: string; vendor: string; cents: number | null; category: Category | null; description: string };

/** The first thing missing or wrong, in the order the form shows it; null when it can be saved. */
export function receiptProblem(f: ReceiptFields, today: string, photos: number): ExpenseError | null {
  if (photos < 1) return "no_photo";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.spentOn) || f.spentOn > today) return "bad_date";
  if (!f.vendor.trim()) return "bad_vendor";
  if (f.cents === null || f.cents <= 0 || f.cents > 10_000_000) return "bad_amount";
  if (!f.category) return "bad_category";
  if (f.description.trim().length < 2) return "bad_description";
  return null;
}

export type Totals = { cents: number; count: number; byCategory: { category: Category; cents: number }[]; byPaidWith: Record<PaidWith, number> };

/** Does it cost the company anything? Not when it's voided, or own money the office didn't approve. */
export function counts(e: Pick<Expense, "status" | "reimbursement">): boolean {
  return e.status === "active" && e.reimbursement !== "declined";
}

/** Totals of the receipts that count. Categories in the owner's order, only those used. */
export function totals(list: readonly Pick<Expense, "status" | "reimbursement" | "cents" | "category" | "paidWith">[]): Totals {
  const active = list.filter(counts);
  const sum = (l: readonly { cents: number }[]) => l.reduce((s, e) => s + e.cents, 0);
  return {
    cents: sum(active),
    count: active.length,
    byCategory: CATEGORIES.map((category) => ({ category, cents: sum(active.filter((e) => e.category === category)) })).filter((c) => c.cents > 0),
    byPaidWith: { company_card: sum(active.filter((e) => e.paidWith === "company_card")), own_money: sum(active.filter((e) => e.paidWith === "own_money")) },
  };
}
