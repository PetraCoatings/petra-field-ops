import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { FileDown } from "lucide-react";
import { CategorySelect, ReconciledBox } from "@/components/expenses/report-controls";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button-styles";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { CATEGORIES, counts, PAID_WITH } from "@/domain/expenses/expenses";
import { REPORT_STATUSES } from "@/domain/expenses/report";
import { formatMoney } from "@/domain/money/money";
import { requireManagePath } from "@/lib/auth/dal";
import { loadExpenseReport } from "@/lib/expenses/report";
import { serverNow } from "@/lib/time/my-time";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expenseReport");
  return { title: t("title") };
}

const field = "block min-h-11 w-full rounded-xl border-2 border-neutral-300 bg-white px-3 text-base";
const th = "px-2 py-2 font-semibold";
const td = "px-2 py-2";

/** Expense receipts for the office to enter in QuickBooks: filters, category fixes, Reconciled, subtotals, CSV and a printout. */
export default async function ExpenseReportPage({ searchParams }: PageProps<"/manage/expenses">) {
  const profile = await requireManagePath("/manage/expenses");
  const isAdmin = profile.role === "office_admin";
  const [r, t, te, locale] = await Promise.all([loadExpenseReport(await searchParams), getTranslations("expenseReport"), getTranslations("expenses"), getLocale()]);
  const f = r.filter;
  const pay = (c: number) => formatMoney(c, locale, { cents: true });
  const dayFmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const day = (d: string) => dayFmt.format(new Date(`${d}T12:00:00Z`));
  const whenFmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: r.timezone });
  const printed = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: r.timezone }).format(new Date(serverNow()));
  const query = new URLSearchParams({ from: f.from, to: f.to, project: f.projectId ?? "", category: f.category ?? "", paid: f.paidWith ?? "", status: f.status }).toString();
  const missing = r.byCategory.some((c) => !r.accounts[c.key]);
  const subtotals = (title: string, rows: { key: string; label: string; cents: number; count: number }[]) => (
    <Card title={title}>
      <table aria-label={title} className="w-full text-left text-sm">
        <tbody className="divide-y divide-neutral-200">
          {rows.map((x) => (
            <tr key={x.key}>
              <td className={td}>{x.label}</td>
              <td className={`${td} text-right text-neutral-600`}>{t("shownCount", { count: x.count })}</td>
              <td className={`${td} text-right tabular-nums`}>{pay(x.cents)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className={td}>{t("total")}</td>
            <td />
            <td className={`${td} text-right tabular-nums`}>{pay(r.totalCents)}</td>
          </tr>
        </tbody>
      </table>
    </Card>
  );
  return (
    <div className="print-wide space-y-4">
      <PageHeader
        title={t("title")}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <a href={`/manage/expenses/export?${query}`} className={buttonClasses("secondary", "md")}>
              <FileDown aria-hidden className="size-5" />
              {t("csv")}
            </a>
            <PrintButton label={t("print")} />
          </div>
        }
      />
      <p className="text-base text-neutral-700 print:hidden">{t("help")}</p>
      <form className="grid items-end gap-3 rounded-2xl border border-neutral-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <label className="block text-sm font-semibold">
          {t("from")}
          <input type="date" name="from" defaultValue={f.from} className={field} />
        </label>
        <label className="block text-sm font-semibold">
          {t("to")}
          <input type="date" name="to" defaultValue={f.to} className={field} />
        </label>
        <label className="block text-sm font-semibold">
          {t("job")}
          <select name="project" defaultValue={f.projectId ?? ""} className={field}>
            <option value="">{t("all")}</option>
            {r.jobOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          {t("category")}
          <select name="category" defaultValue={f.category ?? ""} className={field}>
            <option value="">{t("all")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {te(`categories.${c}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          {t("paidWith")}
          <select name="paid" defaultValue={f.paidWith ?? ""} className={field}>
            <option value="">{t("all")}</option>
            {PAID_WITH.map((p) => (
              <option key={p} value={p}>
                {te(`paidWithShort.${p}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold">
          {t("status")}
          <select name="status" defaultValue={f.status} className={field}>
            {REPORT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`statuses.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClasses("primary", "md")}>
          {t("show")}
        </button>
      </form>
      <p className="hidden text-sm print:block">
        {[
          t("range", { from: day(f.from), to: day(f.to) }),
          f.projectId && r.jobName(f.projectId),
          f.category && te(`categories.${f.category}`),
          f.paidWith && te(`paidWithShort.${f.paidWith}`),
          t(`statuses.${f.status}`),
          t("printed", { when: printed }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {f.from > f.to && <Alert tone="warning">{t("badDates")}</Alert>}
      {(f.status === "void" || f.status === "declined") && <Alert>{t("notCounted")}</Alert>}
      {isAdmin && missing && (
        <div className="print:hidden">
          <Alert tone="warning">
            {t("setAccounts")}{" "}
            <Link href="/manage/settings#accounts" className="underline">
              {t("setAccountsLink")}
            </Link>
          </Alert>
        </div>
      )}
      <dl className="grid gap-3 sm:grid-cols-3">
        {[
          { label: t("cardTotal", { from: day(f.from), to: day(f.to) }), value: pay(r.cardCents), help: t("cardTotalHelp") },
          { label: t("shownTotal"), value: pay(r.totalCents), help: t("shownCount", { count: r.rows.length }) },
          { label: t("openCount"), value: r.openCount, help: "" },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm print:shadow-none">
            <dt className="text-sm font-semibold text-neutral-600">{s.label}</dt>
            <dd className="text-2xl font-bold tabular-nums">{s.value}</dd>
            {s.help && <dd className="text-sm text-neutral-600">{s.help}</dd>}
          </div>
        ))}
      </dl>
      {r.rows.length === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-4">{t("empty")}</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border border-neutral-200 bg-white print:overflow-visible print:rounded-none print:border-0">
            <table aria-label={t("title")} className="w-full text-left text-sm print:text-[11px]">
              <thead className="border-b-2 border-neutral-300 bg-neutral-50 text-neutral-700">
                <tr>
                  <th className={th}>{t("date")}</th>
                  <th className={th}>{t("job")}</th>
                  <th className={th}>{t("vendor")}</th>
                  <th className={`${th} text-right`}>{t("amount")}</th>
                  <th className={th}>{t("category")}</th>
                  <th className={th}>{t("account")}</th>
                  <th className={th}>{t("what")}</th>
                  <th className={th}>{t("paidWith")}</th>
                  <th className={th}>{t("enteredBy")}</th>
                  <th className={th}>{t("note")}</th>
                  <th className={`${th} print:hidden`}>{t("photo")}</th>
                  <th className={th}>{t("reconciled")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 align-top">
                {r.rows.map((e) => {
                  const which = { vendor: e.vendor, amount: pay(e.cents) };
                  const canChange = isAdmin && e.status === "active";
                  return (
                    <tr key={e.id} className="break-inside-avoid">
                      <td className={`${td} whitespace-nowrap`}>{day(e.spentOn)}</td>
                      <td className={td}>
                        {r.jobName(e.projectId)}
                        {r.jobNumber(e.projectId) && ` (#${r.jobNumber(e.projectId)})`}
                      </td>
                      <td className={td}>{e.vendor}</td>
                      <td className={`${td} text-right font-semibold tabular-nums ${counts(e) ? "" : "text-neutral-600 line-through"}`}>{pay(e.cents)}</td>
                      <td className={td}>{canChange ? <CategorySelect id={e.id} category={e.category} label={t("categoryLabel", which)} /> : te(`categories.${e.category}`)}</td>
                      <td className={td}>{r.accounts[e.category] ?? <span className="text-neutral-500">{t("noAccount")}</span>}</td>
                      <td className={td}>{e.description}</td>
                      <td className={td}>
                        {te(`paidWithShort.${e.paidWith}`)}
                        {e.reimbursement && e.status === "active" && <span className="block text-xs text-neutral-700">{te(`reimbursement.${e.reimbursement}`)}</span>}
                        {e.status === "void" && <span className="block text-xs font-semibold">{te("voided", { reason: e.voidReason ?? "" })}</span>}
                      </td>
                      <td className={td}>{r.person(e.enteredBy)}</td>
                      <td className={td}>{e.note}</td>
                      <td className={`${td} print:hidden`}>
                        <a href={`/receipts/${e.id}`} target="_blank" rel="noopener" className="font-semibold text-brand-700 underline">
                          {t("seePhoto")}
                        </a>
                      </td>
                      <td className={td}>
                        {canChange ? <ReconciledBox id={e.id} checked={e.reconciledAt !== null} label={t("reconcileLabel", which)} /> : <span className="print:hidden">{e.reconciledAt ? t("yes") : t("no")}</span>}
                        {e.reconciledAt && <span className="block text-xs text-neutral-700">{t("reconciledLine", { name: r.person(e.reconciledBy), when: whenFmt.format(new Date(e.reconciledAt)) })}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {isAdmin && <p className="text-sm text-neutral-700 print:hidden">{t("untick")}</p>}
          <div className="grid gap-4 lg:grid-cols-2">
            {subtotals(t("byJob"), r.byJob.map((x) => ({ ...x, label: `${r.jobName(x.key)}${r.jobNumber(x.key) ? ` (#${r.jobNumber(x.key)})` : ""}` })))}
            {subtotals(t("byCategory"), r.byCategory.map((x) => ({ ...x, label: `${te(`categories.${x.key}`)}${r.accounts[x.key] ? ` · ${r.accounts[x.key]}` : ""}` })))}
          </div>
        </>
      )}
    </div>
  );
}
