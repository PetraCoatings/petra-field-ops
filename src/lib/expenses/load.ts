import "server-only";
import type { Category, Expense, PaidWith, Reimbursement } from "@/domain/expenses/expenses";
import { toCents } from "@/domain/money/money";
import { fetchAll } from "@/lib/db/fetch-all";
import { createClient } from "@/lib/supabase/server";
import { hasReadingKey } from "./read-receipt";

type Client = Awaited<ReturnType<typeof createClient>>;
export type ExpensePhoto = { id: string; storagePath: string; thumbPath: string };
export type ExpenseWithPhotos = Expense & { photos: ExpensePhoto[] };
export type CategoryChange = { from: Category; to: Category; by: string | null; at: string };

const SELECT = `id, project_id, spent_on, vendor, amount, category, description, paid_with, note, entered_by, status, void_reason, voided_by,
  reimbursement, decided_by, decline_reason, paid_back_how, paid_back_on, paid_back_by, reconciled_by, reconciled_at, expense_photos(id, position, storage_path, thumb_path)`;

type Row = {
  id: string;
  project_id: string;
  spent_on: string;
  vendor: string;
  amount: string | number;
  category: Category;
  description: string;
  paid_with: PaidWith;
  note: string | null;
  entered_by: string | null;
  status: "active" | "void";
  void_reason: string | null;
  voided_by: string | null;
  reimbursement: Reimbursement | null;
  decided_by: string | null;
  decline_reason: string | null;
  paid_back_how: string | null;
  paid_back_on: string | null;
  paid_back_by: string | null;
  reconciled_by: string | null;
  reconciled_at: string | null;
  expense_photos: { id: string; position: number; storage_path: string; thumb_path: string }[];
};

const toExpense = (r: Row): ExpenseWithPhotos => ({
  id: r.id,
  projectId: r.project_id,
  spentOn: r.spent_on,
  vendor: r.vendor,
  cents: toCents(r.amount),
  category: r.category,
  description: r.description,
  paidWith: r.paid_with,
  note: r.note,
  enteredBy: r.entered_by,
  status: r.status,
  voidReason: r.void_reason,
  voidedBy: r.voided_by,
  reimbursement: r.reimbursement,
  decidedBy: r.decided_by,
  declineReason: r.decline_reason,
  paidBackHow: r.paid_back_how,
  paidBackOn: r.paid_back_on,
  paidBackBy: r.paid_back_by,
  reconciledBy: r.reconciled_by,
  reconciledAt: r.reconciled_at,
  photos: [...r.expense_photos].sort((a, b) => a.position - b.position).map((p) => ({ id: p.id, storagePath: p.storage_path, thumbPath: p.thumb_path })),
});

export type ExpenseFilter = { projectId?: string; ownMoneyOf?: string; ownMoney?: boolean; from?: string; to?: string };

/** Receipts this person may see (Row Level Security decides), newest first. */
export async function loadExpenses(filter: ExpenseFilter = {}): Promise<ExpenseWithPhotos[]> {
  const supabase = await createClient();
  const rows = await fetchAll<Row>((from, to) => {
    let q = supabase.from("expenses").select(SELECT).order("spent_on", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to);
    if (filter.from) q = q.gte("spent_on", filter.from);
    if (filter.to) q = q.lte("spent_on", filter.to);
    if (filter.projectId) q = q.eq("project_id", filter.projectId);
    if (filter.ownMoneyOf) q = q.eq("entered_by", filter.ownMoneyOf);
    if (filter.ownMoneyOf || filter.ownMoney) q = q.eq("paid_with", "own_money");
    return q;
  });
  return rows.map(toExpense);
}

/** One receipt with links to its photos (good for an hour) and its category changes; null when it isn't theirs to see. */
export async function loadExpense(id: string): Promise<{ expense: ExpenseWithPhotos; photoUrls: (string | null)[]; changes: CategoryChange[] } | null> {
  const supabase = await createClient();
  const [{ data }, { data: changes }] = await Promise.all([
    supabase.from("expenses").select(SELECT).eq("id", id).maybeSingle(),
    supabase.from("expense_category_changes").select("from_category, to_category, changed_by, changed_at").eq("expense_id", id).order("changed_at"),
  ]);
  if (!data) return null;
  const expense = toExpense(data as unknown as Row);
  return {
    expense,
    photoUrls: await receiptUrls(supabase, expense.photos.map((p) => p.storagePath)),
    changes: ((changes ?? []) as { from_category: Category; to_category: Category; changed_by: string | null; changed_at: string }[]).map((c) => ({ from: c.from_category, to: c.to_category, by: c.changed_by, at: c.changed_at })),
  };
}

async function receiptUrls(supabase: Client, paths: string[]): Promise<(string | null)[]> {
  if (paths.length === 0) return [];
  const { data } = await supabase.storage.from("receipts").createSignedUrls(paths, 3600);
  return paths.map((_, i) => data?.[i]?.signedUrl ?? null);
}

/** Small pictures of each receipt's first photo, by receipt id. */
export async function receiptThumbs(list: readonly ExpenseWithPhotos[]): Promise<Record<string, string>> {
  const withPhoto = list.filter((e) => e.photos.length > 0);
  const urls = await receiptUrls(await createClient(), withPhoto.map((e) => e.photos[0].thumbPath));
  return Object.fromEntries(withPhoto.flatMap((e, i) => (urls[i] ? [[e.id, urls[i]]] : [])));
}

/** Job names for this person's own-money receipts, including jobs they're no longer on. */
export async function myReimbursementJobs(): Promise<Map<string, string>> {
  const { data } = await (await createClient()).rpc("my_reimbursement_jobs");
  return new Map(((data ?? []) as { expense_id: string; project_name: string }[]).map((r) => [r.expense_id, r.project_name]));
}

export async function reimbursementsWaiting(): Promise<number> {
  const { count } = await (await createClient()).from("expenses").select("id", { count: "exact", head: true }).eq("status", "active").eq("reimbursement", "waiting");
  return count ?? 0;
}

/** Can receipts be filled in from their photo? Needs the key on the server and the switch in Settings. */
export async function photoReadingOn(): Promise<boolean> {
  if (!hasReadingKey()) return false;
  const { data } = await (await createClient()).from("app_settings").select("read_receipts").single();
  return data?.read_receipts === true;
}
