/** Why the server refused a per diem change, in words the screens can translate (perDiem.errors.*). */
export const PER_DIEM_ERRORS = [
  "forbidden",
  "invalid",
  "generic",
  "storage",
  "trip_missing",
  "trip_void",
  "trip_ended",
  "already_running",
  "conflict",
  "no_people",
  "bad_date",
  "joined_later",
  "has_cash",
  "not_on_trip",
  "bad_amount",
  "bad_rate",
  "handout_missing",
  "handout_void",
  "already_signed",
  "disputed",
  "wrong_amount",
  "reason_required",
  "own_dates",
] as const;
export type PerDiemError = (typeof PER_DIEM_ERRORS)[number];
export type PerDiemConflict = { name: string; job: string; startedBy: string | null; from: string; to: string | null };
/** Extra facts for the message: whose other trip it is, who already started one, who joined later. */
export type PerDiemRefusal = { conflicts?: PerDiemConflict[]; startedBy?: string | null; from?: string; name?: string };

export function toPerDiemError(v: unknown): PerDiemError {
  return (PER_DIEM_ERRORS as readonly unknown[]).includes(v) ? (v as PerDiemError) : "generic";
}
