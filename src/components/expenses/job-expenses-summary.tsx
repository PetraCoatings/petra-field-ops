import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Card } from "@/components/ui/card";
import { counts, totals } from "@/domain/expenses/expenses";
import { formatMoney } from "@/domain/money/money";
import { balanceFor, tripPeople } from "@/domain/per-diem/per-diem";
import { directoryNames } from "@/lib/db/queries";
import { loadExpenses, receiptThumbs } from "@/lib/expenses/load";
import { loadTrips, perDiemSettings } from "@/lib/per-diem/load";
import { ExpenseRow } from "./expense-row";

/** The job's expenses in Management: totals by category and by who paid, the per diem total, and every receipt. */
export async function JobExpensesSummary({ projectId }: { projectId: string }) {
  const [t, locale, list, trips, { today }] = await Promise.all([getTranslations("expenses"), getLocale(), loadExpenses({ projectId }), loadTrips({ projectId }), perDiemSettings()]);
  const [names, thumbs] = await Promise.all([directoryNames(list.map((e) => e.enteredBy)), receiptThumbs(list.slice(0, 200))]);
  const pay = (c: number) => formatMoney(c, locale, { cents: true });
  const sum = totals(list);
  const perDiem = trips.filter((x) => x.status === "active").flatMap((x) => tripPeople(x).map((id) => balanceFor(x, id, today)));
  const owed = perDiem.reduce((s, b) => s + b.owedCents, 0);
  const handed = perDiem.reduce((s, b) => s + b.handedCents, 0);
  return (
    <Card title={t("title")}>
      <div className="space-y-4">
        <div className="grid gap-6 md:grid-cols-3">
          <section aria-label={t("summary.byCategory")} className="space-y-2">
            <h3 className="font-bold">{t("summary.byCategory")}</h3>
            {sum.byCategory.length === 0 ? (
              <p className="text-neutral-700">{t("none")}</p>
            ) : (
              <ul className="space-y-1">
                {sum.byCategory.map((c) => (
                  <li key={c.category} className="flex justify-between gap-2">
                    <span>{t(`categories.${c.category}`)}</span>
                    <span className="tabular-nums">{pay(c.cents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label={t("summary.byPaidWith")} className="space-y-2">
            <h3 className="font-bold">{t("summary.byPaidWith")}</h3>
            <ul className="space-y-1">
              {(["company_card", "own_money"] as const).map((p) => (
                <li key={p} className="flex justify-between gap-2">
                  <span>{t(`paidWithShort.${p}`)}</span>
                  <span className="tabular-nums">{pay(sum.byPaidWith[p])}</span>
                </li>
              ))}
            </ul>
          </section>
          <dl className="space-y-1">
            {[
              [t("summary.total"), pay(sum.cents)],
              [t("summary.perDiem"), pay(owed)],
              [t("summary.all"), pay(sum.cents + owed)],
            ].map(([label, value], i) => (
              <div key={label} className={`flex justify-between gap-2 ${i === 1 ? "" : "font-bold"}`}>
                <dt>{label}</dt>
                <dd className="tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {owed + handed > 0 && (
          <p className="text-sm text-neutral-700">
            {t("summary.perDiem")}: {t("summary.perDiemLine", { owed: pay(owed), handed: pay(handed) })}
          </p>
        )}
        {list.length > 0 && (
          <ul aria-label={t("list")} className="max-h-[32rem] divide-y divide-neutral-200 overflow-y-auto border-t border-neutral-200">
            {list.map((e) => (
              <li key={e.id}>
                <ExpenseRow expense={e} thumb={thumbs[e.id]} enteredBy={(e.enteredBy && names.get(e.enteredBy)?.display_name) || undefined} />
              </li>
            ))}
          </ul>
        )}
        {list.some((e) => !counts(e)) && <p className="text-sm text-neutral-700">{t("summary.notCounted")}</p>}
        <Link href={`/jobs/${projectId}#expenses`} className="font-semibold text-brand-700 underline">
          {t("summary.addOnJob")}
        </Link>
      </div>
    </Card>
  );
}
