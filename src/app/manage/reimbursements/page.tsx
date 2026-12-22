import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { ExpenseRow } from "@/components/expenses/expense-row";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { totals } from "@/domain/expenses/expenses";
import { formatMoney } from "@/domain/money/money";
import { requireManagePath } from "@/lib/auth/dal";
import { directoryNames } from "@/lib/db/queries";
import { fetchAll } from "@/lib/db/fetch-all";
import { loadExpenses, receiptThumbs } from "@/lib/expenses/load";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expenses.manage");
  return { title: t("title") };
}

/** Receipts people paid with their own money: what to approve, what to pay back, and what's done. */
export default async function ReimbursementsPage() {
  const profile = await requireManagePath("/manage/reimbursements");
  const supabase = await createClient();
  const [t, locale, all, projects] = await Promise.all([
    getTranslations("expenses.manage"),
    getLocale(),
    loadExpenses({ ownMoney: true }),
    fetchAll<{ id: string; name: string }>((from, to) => supabase.from("projects").select("id, name").order("id").range(from, to)),
  ]);
  const list = all.filter((e) => e.status === "active");
  const groups = [
    { key: "waiting" as const, rows: list.filter((e) => e.reimbursement === "waiting") },
    { key: "approved" as const, rows: list.filter((e) => e.reimbursement === "approved") },
    { key: "closed" as const, rows: list.filter((e) => e.reimbursement === "paid" || e.reimbursement === "declined").slice(0, 100) },
  ];
  const [names, thumbs] = await Promise.all([directoryNames(list.map((e) => e.enteredBy)), receiptThumbs(groups.flatMap((g) => g.rows).slice(0, 200))]);
  const job = new Map(projects.map((p) => [p.id, p.name]));
  return (
    <div className="space-y-4">
      <PageHeader title={t("title")} />
      <p className="text-neutral-700">
        {t("intro")} {profile.role !== "office_admin" && t("adminOnly")}
      </p>
      {groups.map((g) => (
        <Card key={g.key} title={`${t(g.key)} (${g.rows.length})`} actions={g.key !== "closed" && g.rows.length > 0 && <span className="font-bold">{t("total", { amount: formatMoney(totals(g.rows).cents, locale, { cents: true }) })}</span>}>
          {g.rows.length === 0 ? (
            <p className="text-neutral-700">{t("empty")}</p>
          ) : (
            <ul className="divide-y divide-neutral-200">
              {g.rows.map((e) => (
                <li key={e.id}>
                  <ExpenseRow expense={e} thumb={thumbs[e.id]} job={job.get(e.projectId)} enteredBy={(e.enteredBy && names.get(e.enteredBy)?.display_name) || undefined} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
