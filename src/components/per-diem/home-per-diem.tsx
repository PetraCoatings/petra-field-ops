"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Banknote, PenLine, TriangleAlert } from "lucide-react";
import type { HomePerDiem as Notes } from "@/lib/per-diem/load";
import { useDates } from "./use-per-diem";

const row = "flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-3 text-base font-semibold";

/**
 * Per diem on the home screen: running since, cash waiting for a signature,
 * and trips someone may have forgotten to end. The home screen opens from the
 * copy saved on the phone, so this asks for fresh notes as well.
 */
export function HomePerDiem({ initial }: { initial: Notes }) {
  const t = useTranslations("perDiem");
  const { short } = useDates();
  const [notes, setNotes] = useState(initial);
  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/per-diem/home", { signal: stop.signal, credentials: "same-origin" })
      .then(async (r) => {
        // Signed out, but the saved copy of this screen was still on the phone: sign in again.
        if (r.redirected || r.status === 401) window.location.replace("/login");
        return r.ok && !r.redirected ? ((await r.json()) as Notes | null) : null;
      })
      .then((n) => n && setNotes(n))
      .catch(() => {}); // no signal: keep what the saved copy says
    return () => stop.abort();
  }, []);
  const { running, waitingForMe, reminders } = notes;
  if (running.length === 0 && waitingForMe === 0 && reminders.length === 0) return null;
  return (
    <section aria-label={t("title")} className="space-y-2">
      {waitingForMe > 0 && (
        <Link href="/per-diem" className={`${row} border-accent-600 bg-amber-50 text-amber-950`}>
          <PenLine aria-hidden className="size-6 shrink-0" />
          {t("mine.home", { count: waitingForMe })}
        </Link>
      )}
      {reminders.map((r) => (
        <Link key={r.tripId} href={`/jobs/${r.projectId}#per-diem`} className={`${row} border-accent-600 bg-amber-50 text-amber-950`}>
          <TriangleAlert aria-hidden className="size-6 shrink-0" />
          <span>
            <span className="block">{r.job}</span>
            <span className="block text-sm font-normal">{t("reminder", { date: short(r.since) })}</span>
          </span>
        </Link>
      ))}
      {running
        .filter((r) => !reminders.some((x) => x.tripId === r.tripId))
        .map((r) => (
          <Link key={r.tripId} href={r.canOpen ? `/jobs/${r.projectId}#per-diem` : "/per-diem"} className={`${row} border-neutral-200 bg-white`}>
            <Banknote aria-hidden className="size-6 shrink-0 text-brand-700" />
            <span>
              <span className="block">{t("runningSince", { date: short(r.since) })}</span>
              <span className="block text-sm font-normal text-neutral-700">{r.job}</span>
            </span>
          </Link>
        ))}
    </section>
  );
}
