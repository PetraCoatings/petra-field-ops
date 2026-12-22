import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { centsToDecimal } from "@/domain/money/money";
import { toPerDiemError, type PerDiemError, type PerDiemRefusal } from "@/domain/per-diem/refusals";

/**
 * One per diem change as sent by the phone (right away, or later from its
 * "send when there's signal" queue). The database functions check who may do
 * it and make repeats harmless; ids are made on the phone.
 */
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const day = z.iso.date();
const reason = z.string().max(500).optional();
const cents = z.number().int().min(1).max(1_000_000);
const times = { deviceTs: z.iso.datetime({ offset: true }), deviceNow: z.iso.datetime({ offset: true }) };

const schema = z.discriminatedUnion("op", [
  z.object({ ...times, op: z.literal("start"), tripId: uuid, projectId: uuid, start: day, firstDayCounts: z.boolean(), employeeIds: z.array(uuid).min(1).max(50) }),
  z.object({ ...times, op: z.literal("end"), tripId: uuid, end: day, lastDayCounts: z.boolean() }),
  z.object({ ...times, op: z.literal("member"), tripId: uuid, employeeId: uuid, start: day.nullable(), firstDayCounts: z.boolean(), end: day.nullable(), lastDayCounts: z.boolean(), remove: z.boolean(), reason }),
  z.object({ ...times, op: z.literal("day"), tripId: uuid, day, employeeIds: z.array(uuid).min(1).max(50), counts: z.boolean(), reason }),
  z.object({ ...times, op: z.literal("handout"), handoutId: uuid, tripId: uuid, employeeId: uuid, cents }),
  z.object({
    ...times,
    op: z.literal("sign"),
    signatureId: uuid,
    handoutId: uuid,
    cents,
    wording: z.string().trim().min(10).max(1000),
    image: z.string().max(200_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/),
    gps: z.discriminatedUnion("status", [
      z.object({ status: z.literal("captured"), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e6) }),
      z.object({ status: z.enum(["denied", "unavailable", "timeout", "not_requested"]) }),
    ]),
  }),
  z.object({ ...times, op: z.literal("dispute"), handoutId: uuid, note: z.string().trim().min(3).max(500) }),
]);

export type PerDiemOutcome = { ok: true } | { ok: false; error: PerDiemError; detail?: PerDiemRefusal };

function toCall(p: z.infer<typeof schema>): [string, Record<string, unknown>] {
  switch (p.op) {
    case "start":
      return ["start_per_diem_trip", { p_id: p.tripId, p_project_id: p.projectId, p_start: p.start, p_first_day_counts: p.firstDayCounts, p_employee_ids: p.employeeIds }];
    case "end":
      return ["end_per_diem_trip", { p_trip_id: p.tripId, p_end: p.end, p_last_day_counts: p.lastDayCounts }];
    case "member":
      return [
        "set_per_diem_member",
        { p_trip_id: p.tripId, p_employee_id: p.employeeId, p_start: p.start, p_first_day_counts: p.firstDayCounts, p_end: p.end, p_last_day_counts: p.lastDayCounts, p_remove: p.remove, p_reason: p.reason ?? null },
      ];
    case "day":
      return ["set_per_diem_day", { p_trip_id: p.tripId, p_day: p.day, p_employee_ids: p.employeeIds, p_counts: p.counts, p_reason: p.reason ?? null }];
    case "handout":
      return ["hand_out_per_diem", { p_id: p.handoutId, p_trip_id: p.tripId, p_employee_id: p.employeeId, p_amount: centsToDecimal(p.cents), p_device_ts: p.deviceTs, p_device_now: p.deviceNow }];
    case "sign":
      return [
        "sign_per_diem_handout",
        {
          p_id: p.signatureId,
          p_handout_id: p.handoutId,
          p_amount: centsToDecimal(p.cents),
          p_wording: p.wording,
          p_image: p.image,
          p_signed_at: p.deviceTs,
          p_gps_status: p.gps.status,
          p_gps_lat: p.gps.status === "captured" ? p.gps.lat : null,
          p_gps_lng: p.gps.status === "captured" ? p.gps.lng : null,
          p_gps_accuracy_m: p.gps.status === "captured" ? p.gps.accuracy : null,
          p_device_now: p.deviceNow,
        },
      ];
    case "dispute":
      return ["dispute_per_diem_handout", { p_handout_id: p.handoutId, p_note: p.note }];
  }
}

/** Calls a per diem database function and turns its answer into an outcome. */
export async function callPerDiem(supabase: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<PerDiemOutcome> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : error.code === "22023" || error.code === "23514" ? "invalid" : "generic" };
  const r = data as { ok: boolean; error?: string } & PerDiemRefusal;
  if (r.ok) return { ok: true };
  return { ok: false, error: toPerDiemError(r.error), detail: { conflicts: r.conflicts, startedBy: r.startedBy, from: r.from, name: r.name } };
}

export async function runPerDiemOp(supabase: SupabaseClient, payload: unknown): Promise<PerDiemOutcome> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return callPerDiem(supabase, ...toCall(parsed.data));
}
