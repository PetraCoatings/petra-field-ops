import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CATEGORIES, MAX_PHOTOS, PAID_WITH, toExpenseError, type ExpenseError } from "@/domain/expenses/expenses";
import { centsToDecimal } from "@/domain/money/money";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const expenseFields = z.object({
  projectId: uuid,
  spentOn: z.iso.date(),
  vendor: z.string().trim().max(120),
  cents: z.number().int().min(1).max(10_000_000),
  category: z.enum(CATEGORIES),
  description: z.string().trim().max(200),
  paidWith: z.enum(PAID_WITH),
  note: z.string().trim().max(1000),
});
export type ExpenseFields = z.infer<typeof expenseFields>;

const addSchema = expenseFields.extend({
  id: uuid,
  deviceTs: z.iso.datetime({ offset: true }),
  photos: z
    .array(z.object({ id: uuid, width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096), sizeBytes: z.number().int().min(1).max(20_971_520) }))
    .min(1)
    .max(MAX_PHOTOS),
});

export type ExpenseOutcome = { ok: true } | { ok: false; error: ExpenseError };

export const fieldArgs = (p: ExpenseFields) => ({
  p_project_id: p.projectId,
  p_spent_on: p.spentOn,
  p_vendor: p.vendor,
  p_amount: centsToDecimal(p.cents),
  p_category: p.category,
  p_description: p.description,
  p_paid_with: p.paidWith,
  p_note: p.note || null,
});

/** Calls an expense database function and turns its answer into an outcome. */
export async function callExpense(supabase: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<ExpenseOutcome> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : /^2[23]/.test(error.code) ? "invalid" : "generic" };
  const r = data as { ok: boolean; error?: string };
  return r.ok ? { ok: true } : { ok: false, error: toExpenseError(r.error) };
}

/** Saves a receipt after the phone uploaded its photos to receipts/{projectId}/{photoId}.jpg (and _thumb.jpg). */
export async function addExpense(supabase: SupabaseClient, payload: unknown): Promise<ExpenseOutcome> {
  const parsed = addSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const p = parsed.data;
  return callExpense(supabase, "add_expense", { p_id: p.id, ...fieldArgs(p), p_photos: p.photos, p_device_ts: p.deviceTs });
}
