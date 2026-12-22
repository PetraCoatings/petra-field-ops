"use client";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ReceiptText } from "lucide-react";
import type { Expense, Reimbursement } from "@/domain/expenses/expenses";
import { formatMoney } from "@/domain/money/money";
import { useDates } from "@/components/per-diem/use-per-diem";

const tones: Record<Reimbursement, string> = {
  waiting: "bg-amber-100 text-amber-950",
  approved: "bg-brand-50 text-brand-900",
  paid: "bg-green-100 text-green-900",
  declined: "bg-red-100 text-red-900",
};

export function ReimbursementBadge({ status }: { status: Reimbursement }) {
  const t = useTranslations("expenses");
  return <span className={`inline-block rounded-full px-2 py-0.5 text-sm font-semibold ${tones[status]}`}>{t(`reimbursement.${status}`)}</span>;
}

/** One receipt in a list: tap it to see its photo and details. */
export function ExpenseRow({ expense: e, thumb, job, enteredBy }: { expense: Expense; thumb?: string; job?: string; enteredBy?: string }) {
  const t = useTranslations("expenses");
  const locale = useLocale();
  const { short } = useDates();
  const isVoid = e.status === "void";
  return (
    <Link href={`/receipts/${e.id}`} className="flex min-h-16 items-center gap-3 py-3">
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from Storage
        <img src={thumb} alt="" loading="lazy" className="size-14 shrink-0 rounded-lg border border-neutral-200 bg-neutral-100 object-cover" />
      ) : (
        <span className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-100">
          <ReceiptText aria-hidden className="size-6 text-neutral-500" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-base font-semibold">{e.vendor}</span>
          <span className={`shrink-0 text-base font-bold tabular-nums ${isVoid ? "text-neutral-600 line-through" : ""}`}>{formatMoney(e.cents, locale, { cents: true })}</span>
        </span>
        <span className="block text-sm text-neutral-800">
          {t(`categories.${e.category}`)} · {e.description}
        </span>
        <span className="block text-sm text-neutral-600">{[short(e.spentOn), job, enteredBy].filter(Boolean).join(" · ")}</span>
        {isVoid ? (
          <span className="block text-sm font-semibold text-neutral-700">{t("voided", { reason: e.voidReason ?? "" })}</span>
        ) : (
          e.reimbursement && <ReimbursementBadge status={e.reimbursement} />
        )}
      </span>
    </Link>
  );
}
