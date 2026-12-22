"use client";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { DateInput, inputClass, MoneyInput } from "@/components/per-diem/fields";
import { CATEGORIES, PAID_WITH, type Category, type PaidWith } from "@/domain/expenses/expenses";

export type FieldValues = { spentOn: string; vendor: string; amount: string; category: Category | ""; description: string; paidWith: PaidWith; note: string };

/** The receipt's fields: the same for the crew lead adding one and the office correcting it. */
export function ReceiptFields({ value: v, onChange, today }: { value: FieldValues; onChange: (patch: Partial<FieldValues>) => void; today: string }) {
  const t = useTranslations("expenses");
  const id = useId();
  const label = "block text-sm font-semibold text-neutral-800";
  return (
    <>
      <DateInput label={t("date")} value={v.spentOn} max={today} onChange={(spentOn) => onChange({ spentOn })} />
      <div className="space-y-1">
        <label htmlFor={`${id}v`} className={label}>
          {t("vendor")}
        </label>
        <input id={`${id}v`} value={v.vendor} maxLength={120} autoComplete="off" onChange={(e) => onChange({ vendor: e.target.value })} className={inputClass} />
        <p className="text-sm text-neutral-600">{t("vendorHelp")}</p>
      </div>
      <MoneyInput label={t("amount")} value={v.amount} onChange={(amount) => onChange({ amount })} />
      <div className="space-y-1">
        <label htmlFor={`${id}c`} className={label}>
          {t("category")}
        </label>
        <select id={`${id}c`} value={v.category} onChange={(e) => onChange({ category: e.target.value as Category })} className={inputClass}>
          <option value="" disabled>
            {t("chooseCategory")}
          </option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`categoryChoices.${c}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}d`} className={label}>
          {t("description")}
        </label>
        <input id={`${id}d`} value={v.description} maxLength={200} autoComplete="off" onChange={(e) => onChange({ description: e.target.value })} className={inputClass} />
        <p className="text-sm text-neutral-600">{t("descriptionHelp")}</p>
      </div>
      <fieldset className="space-y-1">
        <legend className={label}>{t("paidWith")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {PAID_WITH.map((p) => (
            <label key={p} className={`flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-2 text-center font-semibold ${v.paidWith === p ? "border-brand-700 bg-brand-700 text-white" : "border-neutral-300 bg-white"}`}>
              <input type="radio" name={`${id}p`} value={p} checked={v.paidWith === p} onChange={() => onChange({ paidWith: p })} className="sr-only" />
              {t(`paidWithChoices.${p}`)}
            </label>
          ))}
        </div>
        {v.paidWith === "own_money" && <p className="text-sm text-neutral-700">{t("ownMoneyHelp")}</p>}
      </fieldset>
      <div className="space-y-1">
        <label htmlFor={`${id}n`} className={label}>
          {t("note")}
        </label>
        <textarea id={`${id}n`} value={v.note} maxLength={1000} rows={2} onChange={(e) => onChange({ note: e.target.value })} className={`${inputClass} py-2`} />
      </div>
    </>
  );
}
