"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ReceiptText } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import type { Expense } from "@/domain/expenses/expenses";
import { formatMoney } from "@/domain/money/money";
import { localDate } from "@/domain/time/zoned";
import { useHydrated } from "@/lib/use-hydrated";
import { ExpenseRow } from "./expense-row";
import { ReceiptForm } from "./receipt-form";
import { useQueuedReceipts } from "./use-queued-receipts";

const FIRST = 5;

/** "Job expenses" on the job screen: add a receipt and see the job's receipts, including ones still on this phone. */
export function ExpensesPanel({ owner, projectId, jobName, timezone, asOf, expenses, readPhotos, thumbs, names }: { owner: string; projectId: string; jobName: string; timezone: string; asOf: number; expenses: Expense[]; readPhotos: boolean; thumbs: Record<string, string>; names: Record<string, string> }) {
  const t = useTranslations("expenses");
  const locale = useLocale();
  const router = useRouter();
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<"sent" | "queued" | null>(null);
  const [all, setAll] = useState(false);
  // This screen may have been opened from the copy saved on the phone yesterday.
  const [now, setNow] = useState(asOf);
  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(id);
  }, [open]);
  const queued = useQueuedReceipts(owner).filter((q) => q.projectId === projectId && !expenses.some((e) => e.id === q.id));
  const shown = all ? expenses : expenses.slice(0, FIRST);
  return (
    <section id="expenses" aria-labelledby="expenses-title" data-ready={ready} className="scroll-mt-20 space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
      <h2 id="expenses-title" className="flex items-center gap-2 text-lg font-bold">
        <ReceiptText aria-hidden className="size-6 text-brand-700" />
        {t("title")}
      </h2>
      {done && !open && (
        <p role="status" className="rounded-xl bg-green-50 px-4 py-3 font-medium text-green-900">
          {t(done === "sent" ? "savedSent" : "savedQueued")}
        </p>
      )}
      {open ? (
        <ReceiptForm
          owner={owner}
          projectId={projectId}
          jobName={jobName}
          readPhotos={readPhotos}
          today={localDate(now, timezone)}
          onCancel={() => setOpen(false)}
          onDone={(r) => {
            setOpen(false);
            setDone(r);
            if (r === "sent") router.refresh();
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            setDone(null);
            setOpen(true);
          }}
          className={buttonClasses("primary", "lg", "w-full")}
        >
          <ReceiptText aria-hidden className="size-6" />
          {t("add")}
        </button>
      )}
      {queued.length + expenses.length === 0 ? (
        <p className="text-neutral-700">{t("none")}</p>
      ) : (
        <ul aria-label={t("list")} className="divide-y divide-neutral-200">
          {queued.map((q) => (
            <li key={q.id} className="flex items-center gap-3 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- photo still on this phone */}
              {q.url && <img src={q.url} alt="" className="size-14 shrink-0 rounded-lg object-cover" />}
              <div className="min-w-0">
                <p className="font-semibold">
                  {q.vendor} · {formatMoney(q.cents, locale, { cents: true })}
                </p>
                <p className="text-sm">{q.description}</p>
                {q.state === "failed" ? (
                  <p className="text-sm font-semibold text-red-900">
                    {t(`errors.${q.error ?? "generic"}`)}{" "}
                    <Link href="/sync" className="underline">
                      {t("openSync")}
                    </Link>
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-amber-900">{t("unsent")}</p>
                )}
              </div>
            </li>
          ))}
          {shown.map((e) => (
            <li key={e.id}>
              <ExpenseRow expense={e} thumb={thumbs[e.id]} enteredBy={e.enteredBy ? names[e.enteredBy] : undefined} />
            </li>
          ))}
        </ul>
      )}
      {!all && expenses.length > FIRST && (
        <button type="button" onClick={() => setAll(true)} className={buttonClasses("secondary", "md", "w-full")}>
          {t("showAll", { count: expenses.length })}
        </button>
      )}
      <Link href="/reimbursements" className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline">
        {t("mine.title")}
      </Link>
    </section>
  );
}
