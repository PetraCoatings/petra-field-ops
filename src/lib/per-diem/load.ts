import "server-only";
import { addDays, localDate } from "@/domain/time/zoned";
import { toCents } from "@/domain/money/money";
import { needsEndReminder, type PdHandout, type PdTrip, type SignDevice, type SignStatus } from "@/domain/per-diem/per-diem";
import type { Profile } from "@/lib/auth/dal";
import { fetchAll } from "@/lib/db/fetch-all";
import { createClient } from "@/lib/supabase/server";
import { serverNow } from "@/lib/time/my-time";

const SELECT = `id, project_id, start_date, first_day_counts, end_date, last_day_counts, daily_rate, status, started_by, void_reason, change_reason,
  per_diem_members(employee_id, start_date, first_day_counts, own_start, end_date, last_day_counts, own_end, is_active),
  per_diem_skipped_days(employee_id, day),
  per_diem_handouts(id, employee_id, amount, days, given_by, handed_on, device_ts, status, sign_status, dispute_note, void_reason, voided_by,
    per_diem_signatures(signed_at, device, gps_status))`;

type SignatureRow = { signed_at: string; device: SignDevice; gps_status: string };
type TripRow = {
  id: string;
  project_id: string;
  start_date: string;
  first_day_counts: boolean;
  end_date: string | null;
  last_day_counts: boolean;
  daily_rate: string | number;
  status: "active" | "void";
  started_by: string | null;
  void_reason: string | null;
  change_reason: string | null;
  per_diem_members: { employee_id: string; start_date: string; first_day_counts: boolean; own_start: boolean; end_date: string | null; last_day_counts: boolean; own_end: boolean; is_active: boolean }[];
  per_diem_skipped_days: { employee_id: string; day: string }[];
  per_diem_handouts: {
    id: string;
    employee_id: string;
    amount: string | number;
    days: number | null;
    given_by: string | null;
    handed_on: string;
    device_ts: string;
    status: "active" | "void";
    sign_status: SignStatus;
    dispute_note: string | null;
    void_reason: string | null;
    voided_by: string | null;
    per_diem_signatures: SignatureRow | SignatureRow[] | null;
  }[];
};

function toTrip(r: TripRow): PdTrip {
  const handouts: PdHandout[] = [...r.per_diem_handouts]
    .sort((a, b) => a.device_ts.localeCompare(b.device_ts))
    .map((h) => {
      const s = Array.isArray(h.per_diem_signatures) ? h.per_diem_signatures[0] : h.per_diem_signatures;
      return {
        id: h.id,
        employeeId: h.employee_id,
        cents: toCents(h.amount),
        days: h.days,
        givenBy: h.given_by,
        handedOn: h.handed_on,
        status: h.status,
        signStatus: h.sign_status,
        disputeNote: h.dispute_note,
        voidReason: h.void_reason,
        voidedBy: h.voided_by,
        signature: s ? { signedAt: s.signed_at, device: s.device, hasLocation: s.gps_status === "captured" } : null,
      };
    });
  return {
    id: r.id,
    projectId: r.project_id,
    start: r.start_date,
    firstDayCounts: r.first_day_counts,
    end: r.end_date,
    lastDayCounts: r.last_day_counts,
    rateCents: toCents(r.daily_rate),
    status: r.status,
    startedBy: r.started_by,
    voidReason: r.void_reason,
    changeReason: r.change_reason,
    members: r.per_diem_members.map((m) => ({
      employeeId: m.employee_id,
      start: m.start_date,
      firstDayCounts: m.first_day_counts,
      ownStart: m.own_start,
      end: m.end_date,
      lastDayCounts: m.last_day_counts,
      ownEnd: m.own_end,
      active: m.is_active,
    })),
    skipped: r.per_diem_skipped_days.map((s) => ({ employeeId: s.employee_id, day: s.day })),
    handouts,
  };
}

/** Trips this person may see (Row Level Security decides), newest first. */
export async function loadTrips(filter: { projectId?: string; tripIds?: string[] } = {}): Promise<PdTrip[]> {
  if (filter.tripIds?.length === 0) return [];
  const supabase = await createClient();
  const rows = await fetchAll<TripRow>((from, to) => {
    let q = supabase.from("per_diem_trips").select(SELECT).order("start_date", { ascending: false }).order("id").range(from, to);
    if (filter.projectId) q = q.eq("project_id", filter.projectId);
    if (filter.tripIds) q = q.in("id", filter.tripIds);
    return q;
  });
  return rows.map(toTrip);
}

export type PerDiemSettings = { timezone: string; rateCents: number; today: string };
export async function perDiemSettings(): Promise<PerDiemSettings> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("company_timezone, per_diem_daily_rate").single();
  const timezone = (data?.company_timezone as string | undefined) ?? "America/Chicago";
  return { timezone, rateCents: toCents((data?.per_diem_daily_rate as string | number | undefined) ?? 40), today: localDate(serverNow(), timezone) };
}

/** Job names for trips this person is on, including jobs they aren't assigned to. */
export async function myTripJobs(): Promise<Map<string, { projectId: string; name: string; canOpen: boolean }>> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_per_diem_jobs");
  return new Map(((data ?? []) as { trip_id: string; project_id: string; project_name: string; can_open: boolean }[]).map((r) => [r.trip_id, { projectId: r.project_id, name: r.project_name, canOpen: r.can_open }]));
}

export type HomePerDiem = {
  /** Trips running now that this person is on, or started. */
  running: { tripId: string; projectId: string; job: string; since: string; canOpen: boolean }[];
  waitingForMe: number;
  /** Trips someone may have forgotten to end: shown to whoever started them, and to office admins. */
  reminders: { tripId: string; projectId: string; job: string; since: string }[];
};

/** What the home screen says about per diem. */
export async function homePerDiem(profile: Pick<Profile, "employeeId" | "role">): Promise<HomePerDiem> {
  const me = profile.employeeId;
  const supabase = await createClient();
  const [{ today }, jobs, { data: tripRows }, { data: mine }, { count }] = await Promise.all([
    perDiemSettings(),
    myTripJobs(),
    supabase.from("per_diem_trips").select("id, project_id, start_date, end_date, status, started_by, projects(name)").eq("status", "active").is("end_date", null).order("start_date").limit(200),
    supabase.from("per_diem_members").select("trip_id, start_date, end_date").eq("employee_id", me).eq("is_active", true).order("start_date", { ascending: false }).limit(200),
    supabase.from("per_diem_handouts").select("id", { count: "exact", head: true }).eq("employee_id", me).eq("status", "active").eq("sign_status", "waiting"),
  ]);
  const own = new Map(((mine ?? []) as { trip_id: string; start_date: string; end_date: string | null }[]).filter((m) => m.end_date === null || m.end_date >= today).map((m) => [m.trip_id, m.start_date]));
  const trips = ((tripRows ?? []) as unknown as { id: string; project_id: string; start_date: string; end_date: null; status: "active"; started_by: string | null; projects: { name: string } | null }[]).map((t) => ({
    tripId: t.id,
    projectId: t.project_id,
    startedBy: t.started_by,
    start: t.start_date,
    end: t.end_date,
    status: t.status,
    job: t.projects?.name ?? jobs.get(t.id)?.name ?? "?",
    canOpen: t.projects !== null,
  }));
  return {
    running: trips.filter((t) => (own.get(t.tripId) ?? (t.startedBy === me ? t.start : "9999")) <= today).map((t) => ({ tripId: t.tripId, projectId: t.projectId, job: t.job, since: own.get(t.tripId) ?? t.start, canOpen: t.canOpen })),
    waitingForMe: count ?? 0,
    reminders: trips.filter((t) => needsEndReminder(t, today) && (t.startedBy === me || profile.role === "office_admin")).map((t) => ({ tripId: t.tripId, projectId: t.projectId, job: t.job, since: t.start })),
  };
}

/** Counts for the Management dashboard. */
export async function perDiemCounts(): Promise<{ waiting: number; disputed: number }> {
  const supabase = await createClient();
  const count = { count: "exact" as const, head: true };
  const [w, d] = await Promise.all([
    supabase.from("per_diem_handouts").select("id", count).eq("status", "active").eq("sign_status", "waiting"),
    supabase.from("per_diem_handouts").select("id", count).eq("status", "active").eq("sign_status", "disputed"),
  ]);
  return { waiting: w.count ?? 0, disputed: d.count ?? 0 };
}

export const daysAgo = (today: string, n: number) => addDays(today, -n);
