"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CATEGORIES, type Category, type ExpenseError } from "@/domain/expenses/expenses";
import { setExpenseCategory, setExpenseReconciled } from "@/lib/actions/expenses";
import type { ExpenseOutcome } from "@/lib/expenses/run";

function useChange() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<ExpenseError | null>(null);
  const run = (fn: () => Promise<ExpenseOutcome>) =>
    start(async () => {
      setError(null);
      const r = await fn().catch((): ExpenseOutcome => ({ ok: false, error: "generic" }));
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  return { busy, error, run };
}

function Problem({ error }: { error: ExpenseError | null }) {
  const t = useTranslations("expenses.errors");
  return error && <span role="alert" className="block text-xs font-semibold text-red-900">{t(error)}</span>;
}

/** Change a receipt's category right in the report. */
export function CategorySelect({ id, category, label }: { id: string; category: Category; label: string }) {
  const t = useTranslations("expenses.categories");
  const { busy, error, run } = useChange();
  const [value, setValue] = useState(category);
  // Another change (or a refusal) brings back what the server has.
  const [server, setServer] = useState(category);
  if (server !== category) {
    setServer(category);
    setValue(category);
  }
  return (
    <>
      <select
        aria-label={label}
        value={error ? category : value}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.value as Category;
          setValue(next);
          run(() => setExpenseCategory(id, next));
        }}
        className="min-h-11 rounded-lg border-2 border-neutral-300 bg-white px-2 print:hidden"
      >
        {CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {t(c)}
          </option>
        ))}
      </select>
      <span className="hidden print:inline">{t(category)}</span>
      <Problem error={error} />
    </>
  );
}

/** Tick a receipt off once it's entered in QuickBooks. */
export function ReconciledBox({ id, checked, label }: { id: string; checked: boolean; label: string }) {
  const { busy, error, run } = useChange();
  return (
    <>
      <label className="flex size-11 items-center justify-center print:hidden">
        <input type="checkbox" aria-label={label} checked={busy ? !checked : checked} disabled={busy} onChange={(e) => {
          const next = e.target.checked;
          run(() => setExpenseReconciled(id, next));
        }} className="size-6 accent-brand-700" />
      </label>
      <Problem error={error} />
    </>
  );
}
