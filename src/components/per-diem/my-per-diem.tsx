"use client";
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PenLine } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import { formatMoney } from "@/domain/money/money";
import { balanceFor, memberDays, type PdTrip } from "@/domain/per-diem/per-diem";
import { HandoutLine } from "./handout-line";
import { SignScreen, type ToSign } from "./sign-screen";
import type { SignTexts } from "./texts";
import { useDates, usePerDiem } from "./use-per-diem";

/** A person's own per diem: cash waiting for their signature first, then their days and what they received. */
export function MyPerDiem({ me, trips: fromServer, jobs, names, timezone, rateCents, asOf, texts }: {
  me: string;
  trips: PdTrip[];
  jobs: Record<string, { projectId: string; name: string; canOpen: boolean }>;
  names: Record<string, string>;
  timezone: string;
  rateCents: number;
  asOf: number;
  texts: SignTexts;
}) {
  const t = useTranslations("perDiem");
  const { locale, short, long } = useDates();
  const { trips, today, run } = usePerDiem({ me, trips: fromServer, timezone, rateCents, asOf, hrefFor: () => "/per-diem" });
  const [signing, setSigning] = useState<ToSign | null>(null);
  const nameOf = (id: string | null) => (id ? (names[id] ?? "?") : "?");
  // Changes this phone made for other people's trips (a crew lead's) belong on the job screen.
  const mine = trips
    .filter((x) => x.members.some((m) => m.employeeId === me) || x.handouts.some((h) => h.employeeId === me))
    .map((x) => ({ ...x, handouts: x.handouts.filter((h) => h.employeeId === me) }));
  const waiting = mine.flatMap((x) => x.handouts.filter((h) => h.status === "active" && h.signStatus === "waiting").map((h) => ({ h, x })));
  const jobOf = (x: PdTrip) => jobs[x.id]?.name ?? "?";
  const open = (x: PdTrip, h: PdTrip["handouts"][number]) =>
    setSigning({ handoutId: h.id, cents: h.cents, days: h.days, handedOn: h.handedOn, job: jobOf(x), giver: nameOf(h.givenBy), signer: nameOf(me), giverPhone: false });

  return (
    <div className="space-y-4">
      {waiting.length > 0 && (
        <section aria-labelledby="pd-waiting" className="space-y-3 rounded-2xl border-2 border-accent-600 bg-amber-50 p-4">
          <h2 id="pd-waiting" className="text-lg font-bold">
            {t("mine.waitingTitle")}
          </h2>
          <p>{t("mine.waitingHelp")}</p>
          <ul className="space-y-3">
            {waiting.map(({ h, x }) => (
              <li key={h.id} className="space-y-2">
                <p className="font-semibold">
                  {jobOf(x)} · {t("handedBy", { name: nameOf(h.givenBy), date: short(h.handedOn) })}
                </p>
                <button type="button" onClick={() => open(x, h)} className={`${buttonClasses("primary", "lg")} w-full`}>
                  <PenLine aria-hidden className="size-6" />
                  {t("mine.signNow", { amount: formatMoney(h.cents, locale) })}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mine.length === 0 && <p className="rounded-2xl border border-neutral-200 bg-white p-4">{t("mine.empty")}</p>}
      {mine.map((x) => {
        const b = balanceFor(x, me, today);
        const m = x.members.find((y) => y.employeeId === me && y.active);
        const job = jobs[x.id];
        return (
          <section key={x.id} aria-label={jobOf(x)} className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
            <h2 className={`text-lg font-bold ${x.status === "void" ? "line-through" : ""}`}>
              {job?.canOpen ? (
                <Link href={`/jobs/${job.projectId}#per-diem`} className="text-brand-700 underline">
                  {job.name}
                </Link>
              ) : (
                jobOf(x)
              )}
            </h2>
            <p>{m?.end ? t("dates", { from: long(m.start), to: long(m.end) }) : t("runningSince", { date: long(m?.start ?? x.start) })}</p>
            {x.status === "void" && <p className="font-semibold">{t("tripVoided", { reason: x.voidReason ?? "" })}</p>}
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[
                [t("mine.myDays"), String(b.days)],
                [t("owed"), formatMoney(b.owedCents, locale)],
                [t("mine.received"), formatMoney(b.handedCents, locale)],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col-reverse rounded-lg bg-neutral-100 px-1 py-2">
                  <dt className="text-xs font-semibold text-neutral-700">{label}</dt>
                  <dd className="text-lg font-bold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {m && b.days > 0 && (
              <details>
                <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t("mine.myDays")}</summary>
                <ul className="grid grid-cols-2 gap-1 text-base sm:grid-cols-3">
                  {memberDays(m, x.skipped, today)
                    .filter((d) => d.counts)
                    .map((d) => (
                      <li key={d.day}>✓ {long(d.day)}</li>
                    ))}
                </ul>
              </details>
            )}
            {x.handouts.length === 0 ? (
              <p className="text-neutral-700">{t("mine.noCash")}</p>
            ) : (
              <ul className="space-y-2">
                {x.handouts.map((h) => (
                  <HandoutLine key={h.id} h={h} giver={nameOf(h.givenBy)} signer={nameOf(me)} timezone={timezone}>
                    {h.status === "active" && h.signStatus === "disputed" && (
                      <button type="button" onClick={() => open(x, h)} className={buttonClasses("secondary", "md")}>
                        {t("mine.signNow", { amount: formatMoney(h.cents, locale) })}
                      </button>
                    )}
                  </HandoutLine>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {signing && <SignScreen key={signing.handoutId} item={signing} texts={texts} run={run} onClose={() => setSigning(null)} />}
    </div>
  );
}
