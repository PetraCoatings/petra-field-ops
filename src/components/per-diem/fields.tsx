"use client";
import { useId, type ReactNode } from "react";

export const inputClass = "block min-h-12 w-full rounded-xl border-2 border-neutral-300 bg-white px-3 text-base focus:border-brand-600 focus:outline-none";

export function DateInput({ label, value, onChange, min, max, help }: { label: string; value: string; onChange: (v: string) => void; min?: string; max?: string; help?: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-neutral-800">
        {label}
      </label>
      <input id={id} type="date" value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} className={inputClass} />
      {help && <p className="text-sm text-neutral-600">{help}</p>}
    </div>
  );
}

export function MoneyInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-neutral-800">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-xl font-bold">
          $
        </span>
        <input id={id} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} className={`${inputClass} text-xl font-bold`} />
      </div>
    </div>
  );
}

export function Check({ label, help, checked, onChange, disabled }: { label: ReactNode; help?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex min-h-12 items-center gap-3 py-1 ${disabled ? "text-neutral-500" : "cursor-pointer"}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-6 shrink-0 accent-brand-700" />
      <span>
        <span className="block text-base font-semibold">{label}</span>
        {help && <span className="block text-sm text-neutral-600">{help}</span>}
      </span>
    </label>
  );
}

export function ReasonInput({ label, help, value, onChange }: { label: string; help: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-neutral-800">
        {label}
      </label>
      <input id={id} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} className={inputClass} />
      <p className="text-sm text-neutral-600">{help}</p>
    </div>
  );
}
