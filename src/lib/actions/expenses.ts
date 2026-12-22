"use server";
import { revalidatePath } from "next/cache";
import { REIMBURSEMENTS } from "@/domain/expenses/expenses";
import { requireRole } from "@/lib/auth/dal";
import { callExpense, expenseFields, fieldArgs, type ExpenseFields, type ExpenseOutcome } from "@/lib/expenses/run";
import { createClient } from "@/lib/supabase/server";

/** Office changes to receipts. The database checks the person and the rules again, and the audit log keeps each change. */
async function office(fn: string, args: Record<string, unknown>): Promise<ExpenseOutcome> {
  await requireRole("office_admin");
  const r = await callExpense(await createClient(), fn, args);
  if (r.ok) {
    revalidatePath("/receipts", "layout");
    revalidatePath("/reimbursements");
    revalidatePath("/jobs", "layout");
    revalidatePath("/manage", "layout");
  }
  return r;
}

export async function updateExpense(id: string, fields: ExpenseFields): Promise<ExpenseOutcome> {
  const parsed = expenseFields.safeParse(fields);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return office("update_expense", { p_id: id, ...fieldArgs(parsed.data) });
}

export async function setExpenseCategory(id: string, category: string): Promise<ExpenseOutcome> {
  return office("set_expense_category", { p_id: id, p_category: category });
}

/** Ticked once it has been entered in QuickBooks. */
export async function setExpenseReconciled(id: string, reconciled: boolean): Promise<ExpenseOutcome> {
  return office("set_expense_reconciled", { p_id: id, p_reconciled: reconciled });
}

export async function voidExpense(id: string, reason: string): Promise<ExpenseOutcome> {
  return office("void_expense", { p_id: id, p_reason: reason });
}

export async function setReimbursement(p: { id: string; status: (typeof REIMBURSEMENTS)[number]; reason?: string; how?: string; paidOn?: string }): Promise<ExpenseOutcome> {
  return office("set_reimbursement", { p_id: p.id, p_status: p.status, p_reason: p.reason ?? null, p_how: p.how ?? null, p_paid_on: p.paidOn || null });
}
