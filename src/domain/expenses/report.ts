import { CATEGORIES, counts, PAID_WITH, totals, type Category, type Expense, type PaidWith } from "./expenses";

/** What the report can be narrowed to. "counted" leaves out voided and not approved receipts. */
export const REPORT_STATUSES = ["counted", "open", "waiting", "approved", "paid", "declined", "void"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ExpenseReportFilter = { from: string; to: string; projectId?: string; category?: Category; paidWith?: PaidWith; status: ReportStatus };

type Search = Record<string, string | string[] | undefined>;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the filters from the page's address; anything that isn't valid is ignored. Starts with this month so far. */
export function reportFilter(sp: Search, today: string): ExpenseReportFilter {
  const text = (k: string, re: RegExp) => (typeof sp[k] === "string" && re.test(sp[k]) ? sp[k] : undefined);
  return {
    from: text("from", DATE) ?? `${today.slice(0, 7)}-01`,
    to: text("to", DATE) ?? today,
    projectId: text("project", UUID),
    category: CATEGORIES.find((c) => c === sp.category),
    paidWith: PAID_WITH.find((p) => p === sp.paid),
    status: REPORT_STATUSES.find((s) => s === sp.status) ?? "counted",
  };
}

function hasStatus(e: Expense, status: ReportStatus): boolean {
  if (status === "void") return e.status === "void";
  if (status === "counted") return counts(e);
  if (status === "open") return counts(e) && e.reconciledAt === null;
  return e.status === "active" && e.reimbursement === status;
}

export type Subtotal<K> = { key: K; cents: number; count: number };
export type ExpenseReport = {
  rows: Expense[];
  totalCents: number;
  byJob: Subtotal<string>[];
  byCategory: Subtotal<Category>[];
  /** Everything on the company card in these dates, whatever the other filters say: it's compared with the card statement. */
  cardCents: number;
  /** Receipts in the list not entered in QuickBooks yet. */
  openCount: number;
};

/** Oldest first, like a card statement. Dates are inclusive. */
export function expenseReport(all: readonly Expense[], f: ExpenseReportFilter, jobName: (id: string) => string): ExpenseReport {
  const inDates = all.filter((e) => e.spentOn >= f.from && e.spentOn <= f.to);
  const rows = inDates
    .filter((e) => (!f.projectId || e.projectId === f.projectId) && (!f.category || e.category === f.category) && (!f.paidWith || e.paidWith === f.paidWith) && hasStatus(e, f.status))
    .sort((a, b) => a.spentOn.localeCompare(b.spentOn) || jobName(a.projectId).localeCompare(jobName(b.projectId)) || a.vendor.localeCompare(b.vendor) || a.id.localeCompare(b.id));
  const group = <K extends string>(key: (e: Expense) => K): Subtotal<K>[] => {
    const m = new Map<K, Subtotal<K>>();
    for (const e of rows) {
      const g = m.get(key(e)) ?? { key: key(e), cents: 0, count: 0 };
      m.set(g.key, { ...g, cents: g.cents + e.cents, count: g.count + 1 });
    }
    return [...m.values()];
  };
  return {
    rows,
    totalCents: rows.reduce((s, e) => s + e.cents, 0),
    byJob: group((e) => e.projectId).sort((a, b) => jobName(a.key).localeCompare(jobName(b.key))),
    byCategory: group((e) => e.category).sort((a, b) => CATEGORIES.indexOf(a.key) - CATEGORIES.indexOf(b.key)),
    cardCents: totals(inDates).byPaidWith.company_card,
    openCount: rows.filter((e) => counts(e) && e.reconciledAt === null).length,
  };
}
