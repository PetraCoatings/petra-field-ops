"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth/dal";
import { centsToDecimal } from "@/domain/money/money";
import { createClient } from "@/lib/supabase/server";
import { callPerDiem, type PerDiemOutcome } from "@/lib/per-diem/run-op";

/** Office corrections. Each needs a reason, which the audit log keeps; the database checks both. */
async function office(fn: string, args: Record<string, unknown>): Promise<PerDiemOutcome> {
  await requireRole("office_admin");
  const r = await callPerDiem(await createClient(), fn, args);
  if (r.ok) {
    revalidatePath("/jobs", "layout");
    revalidatePath("/manage", "layout");
  }
  return r;
}

export async function correctTrip(p: { tripId: string; start: string; firstDayCounts: boolean; end: string | null; lastDayCounts: boolean; rateCents: number; reason: string }): Promise<PerDiemOutcome> {
  return office("correct_per_diem_trip", {
    p_trip_id: p.tripId,
    p_start: p.start,
    p_first_day_counts: p.firstDayCounts,
    p_end: p.end,
    p_last_day_counts: p.lastDayCounts,
    p_daily_rate: centsToDecimal(p.rateCents),
    p_reason: p.reason,
  });
}

export async function voidTrip(p: { tripId: string; reason: string }): Promise<PerDiemOutcome> {
  return office("void_per_diem_trip", { p_trip_id: p.tripId, p_reason: p.reason });
}

/** Voids a cash entry; with a new amount, makes the replacement that has to be signed again. */
export async function voidHandout(p: { handoutId: string; reason: string; newCents: number | null }): Promise<PerDiemOutcome> {
  return office("void_per_diem_handout", {
    p_handout_id: p.handoutId,
    p_reason: p.reason,
    p_new_id: p.newCents === null ? null : randomUUID(),
    p_new_amount: p.newCents === null ? null : centsToDecimal(p.newCents),
  });
}
