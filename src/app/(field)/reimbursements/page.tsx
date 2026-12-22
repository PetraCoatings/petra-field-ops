import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { ExpenseRow } from "@/components/expenses/expense-row";
import { PageHeader } from "@/components/ui/page-header";
import { totals } from "@/domain/expenses/expenses";
import { formatMoney } from "@/domain/money/money";
import { requireRole } from "@/lib/auth/dal";
import { loadExpenses, myReimbursementJobs, receiptThumbs } from "@/lib/expenses/load";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expenses.mine");
  return { title: t("title") };
}

/** My reimbursements: receipts paid with one's own money, and whether they've been paid back. */
export default async function MyReimbursementsPage() {
  const profile = await requireRole("crew_lead", "project_manager", "office_admin");
  const [t, tc, locale, list, jobs] = await Promise.all([getTranslations("expenses.mine"), getTranslations("common"), getLocale(), loadExpenses({ ownMoneyOf: profile.employeeId }), myReimbursementJobs()]);
  const thumbs = await receiptThumbs(list.slice(0, 60));
  const open = totals(list.filter((e) => e.reimbursement === "waiting" || e.reimbursement === "approved")).cents;
  return (
    <>
      <PageHeader title={t("title")} backHref="/" backLabel={tc("home")} />
      <p className="mb-3 text-neutral-700">{t("intro")}</p>
      {list.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-4">{t("none")}</p>
      ) : (
        <>
          {open > 0 && <p className="mb-3 text-lg font-bold">{t("total", { amount: formatMoney(open, locale, { cents: true }) })}</p>}
          <ul className="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white px-4">
            {list.map((e) => (
              <li key={e.id}>
                <ExpenseRow expense={e} thumb={thumbs[e.id]} job={jobs.get(e.id)} />
                {e.status === "active" && e.declineReason && <p className="pb-3 text-sm text-red-900">{e.declineReason}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
