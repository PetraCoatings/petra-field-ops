import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Card, DefinitionList } from "@/components/ui/card";
import { formatMoney } from "@/domain/money/money";
import { balanceFor, tripPeople } from "@/domain/per-diem/per-diem";
import { stillOwed } from "@/domain/per-diem/report";
import { loadTrips, perDiemSettings } from "@/lib/per-diem/load";

/** The job's per diem in Management: totals, cash not signed for, and links to the job screen and the report. */
export async function JobPerDiemSummary({ projectId }: { projectId: string }) {
  const [t, tr, locale, all, { today }] = await Promise.all([getTranslations("perDiem"), getTranslations("perDiemReport"), getLocale(), loadTrips({ projectId }), perDiemSettings()]);
  const trips = all.filter((x) => x.status === "active");
  const people = trips.flatMap((x) => tripPeople(x).map((id) => balanceFor(x, id, today)));
  const sum = (f: (b: (typeof people)[number]) => number) => people.reduce((s, b) => s + f(b), 0);
  const waiting = sum((b) => b.waiting);
  const disputed = sum((b) => b.disputed);
  const first = trips.at(-1)?.start;
  return (
    <Card title={t("title")}>
      <div className="space-y-3">
        {all.length === 0 ? (
          <p className="text-neutral-700">{t("none")}</p>
        ) : (
          <DefinitionList
            items={[
              { label: tr("days"), value: sum((b) => b.days) },
              { label: tr("owed"), value: formatMoney(sum((b) => b.owedCents), locale) },
              { label: tr("handed"), value: formatMoney(sum((b) => b.handedCents), locale) },
              { label: tr("left"), value: formatMoney(sum(stillOwed), locale) },
            ]}
          />
        )}
        {waiting > 0 && <p className="font-semibold text-amber-900">{t("waitingCount", { count: waiting })}</p>}
        {disputed > 0 && <p className="font-semibold text-red-900">{t("disputedCount", { count: disputed })}</p>}
        <p className="text-sm text-neutral-700">{t("manageSummary")}</p>
        <p className="flex flex-wrap gap-x-6 gap-y-2 font-semibold text-brand-700">
          <Link href={`/jobs/${projectId}#per-diem`} className="underline">
            {t("openJob")}
          </Link>
          {first && (
            <Link href={`/manage/per-diem?view=jobs&project=${projectId}&from=${first}`} className="underline">
              {t("report")}
            </Link>
          )}
        </p>
      </div>
    </Card>
  );
}
