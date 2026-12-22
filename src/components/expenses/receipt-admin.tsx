"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { DateInput, inputClass, ReasonInput } from "@/components/per-diem/fields";
import { buttonClasses } from "@/components/ui/button-styles";
import { Card } from "@/components/ui/card";
import type { Expense, ExpenseError } from "@/domain/expenses/expenses";
import { centsToDecimal, parseMoney } from "@/domain/money/money";
import { setReimbursement, updateExpense, voidExpense } from "@/lib/actions/expenses";
import type { ExpenseOutcome } from "@/lib/expenses/run";
import { ReceiptFields, type FieldValues } from "./receipt-fields";

type Open = "edit" | "void" | "decline" | "paid" | null;

/** Office admin: approve and pay back own-money receipts, correct a receipt, or void it. */
export function ReceiptAdmin({ expense: e, projects, today }: { expense: Expense; projects: { id: string; name: string }[]; today: string }) {
  const t = useTranslations("expenses");
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState<ExpenseError | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [projectId, setProjectId] = useState(e.projectId);
  const [v, setV] = useState<FieldValues>({ spentOn: e.spentOn, vendor: e.vendor, amount: centsToDecimal(e.cents), category: e.category, description: e.description, paidWith: e.paidWith, note: e.note ?? "" });

  const run = (fn: () => Promise<ExpenseOutcome>) =>
    startTransition(async () => {
      setError(null);
      setSaved(false);
      const r = await fn().catch((): ExpenseOutcome => ({ ok: false, error: "generic" }));
      if (!r.ok) return setError(r.error);
      setOpen(null);
      setSaved(true);
      router.refresh();
    });
  const show = (o: Open) => {
    setOpen(o);
    setText("");
    setError(null);
    setSaved(false);
  };
  const saveEdit = () => {
    const cents = parseMoney(v.amount);
    if (cents === null) return setError("bad_amount");
    if (!v.category) return setError("bad_category");
    const category = v.category;
    run(() => updateExpense(e.id, { projectId, spentOn: v.spentOn, vendor: v.vendor, cents, category, description: v.description, paidWith: v.paidWith, note: v.note }));
  };
  const cancel = (
    <button type="button" disabled={busy} onClick={() => show(null)} className={buttonClasses("ghost")}>
      {t("cancel")}
    </button>
  );
  return (
    <Card title={t("officeTitle")}>
      <div className="space-y-4">
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 font-medium text-red-900">
            {t(`errors.${error}`)}
          </p>
        )}
        {saved && (
          <p role="status" className="font-semibold text-green-900">
            {t("saved")}
          </p>
        )}
        {open === null && (
          <div className="flex flex-wrap gap-2">
            {e.reimbursement === "waiting" && (
              <>
                <button type="button" disabled={busy} onClick={() => run(() => setReimbursement({ id: e.id, status: "approved" }))} className={buttonClasses("primary")}>
                  {t("approve")}
                </button>
                <button type="button" disabled={busy} onClick={() => show("decline")} className={buttonClasses("secondary")}>
                  {t("decline")}
                </button>
              </>
            )}
            {e.reimbursement === "approved" && (
              <button type="button" disabled={busy} onClick={() => show("paid")} className={buttonClasses("primary")}>
                {t("markPaid")}
              </button>
            )}
            {e.reimbursement && e.reimbursement !== "waiting" && (
              <button type="button" disabled={busy} onClick={() => run(() => setReimbursement({ id: e.id, status: "waiting" }))} className={buttonClasses("secondary")}>
                {t("undoDecision")}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => show("edit")} className={buttonClasses("secondary")}>
              {t("edit")}
            </button>
            <button type="button" disabled={busy} onClick={() => show("void")} className={buttonClasses("ghost")}>
              {t("void")}
            </button>
          </div>
        )}
        {open === "decline" && (
          <>
            <ReasonInput label={t("declineReason")} help={t("declineReasonHelp")} value={text} onChange={setText} />
            <button type="button" disabled={busy} onClick={() => run(() => setReimbursement({ id: e.id, status: "declined", reason: text }))} className={buttonClasses("danger")}>
              {t("decline")}
            </button>
            {cancel}
          </>
        )}
        {open === "paid" && (
          <>
            <ReasonInput label={t("how")} help={t("howHelp")} value={text} onChange={setText} />
            <DateInput label={t("paidOn")} value={paidOn} max={today} onChange={setPaidOn} />
            <button type="button" disabled={busy} onClick={() => run(() => setReimbursement({ id: e.id, status: "paid", how: text, paidOn }))} className={buttonClasses("primary")}>
              {t("markPaid")}
            </button>
            {cancel}
          </>
        )}
        {open === "void" && (
          <>
            <p className="text-neutral-700">{t("voidHelp")}</p>
            <ReasonInput label={t("reason")} help={t("reasonHelp")} value={text} onChange={setText} />
            <button type="button" disabled={busy} onClick={() => run(() => voidExpense(e.id, text))} className={buttonClasses("danger")}>
              {t("void")}
            </button>
            {cancel}
          </>
        )}
        {open === "edit" && (
          <div role="group" aria-label={t("edit")} className="space-y-4">
            <div className="space-y-1">
              <label htmlFor={id} className="block text-sm font-semibold text-neutral-800">
                {t("job")}
              </label>
              <select id={id} value={projectId} onChange={(x) => setProjectId(x.target.value)} className={inputClass}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <ReceiptFields value={v} onChange={(p) => setV((x) => ({ ...x, ...p }))} today={today} />
            <button type="button" disabled={busy} onClick={saveEdit} className={buttonClasses("primary")}>
              {busy ? t("saving") : t("saveChanges")}
            </button>
            {cancel}
          </div>
        )}
      </div>
    </Card>
  );
}
