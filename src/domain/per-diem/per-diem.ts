/**
 * Cash per diem rules (owner request, 2026-12-22), shared by the job screen
 * (which must work with no signal), "My per diem" and the reports. The
 * database (migration 20261222000100) decides what may be saved; this works
 * out the days and money to show from what was saved.
 *
 * Dates are YYYY-MM-DD in the company's time zone. Money is whole cents.
 */
import { addDays } from "@/domain/time/zoned";

/** A trip still running after this many days reminds whoever started it, and office admins. */
export const REMIND_AFTER_DAYS = 14;

export type SignStatus = "waiting" | "signed" | "disputed";
export type SignDevice = "giver_phone" | "own_phone";

export type PdMember = {
  employeeId: string;
  start: string;
  firstDayCounts: boolean;
  ownStart: boolean;
  end: string | null;
  lastDayCounts: boolean;
  ownEnd: boolean;
  active: boolean;
};
export type PdHandout = {
  id: string;
  employeeId: string;
  cents: number;
  /** A block of whole days (3 days = $120); null for any other amount. */
  days: number | null;
  givenBy: string | null;
  handedOn: string;
  status: "active" | "void";
  signStatus: SignStatus;
  disputeNote: string | null;
  voidReason: string | null;
  voidedBy: string | null;
  signature: { signedAt: string; device: SignDevice; hasLocation: boolean } | null;
  /** Still waiting on this phone to be sent. */
  unsent?: boolean;
  /** A signature drawn on this phone that hasn't been sent yet. */
  unsentImage?: string;
};
export type PdTrip = {
  id: string;
  projectId: string;
  start: string;
  firstDayCounts: boolean;
  end: string | null;
  lastDayCounts: boolean;
  rateCents: number;
  status: "active" | "void";
  startedBy: string | null;
  voidReason: string | null;
  changeReason: string | null;
  members: PdMember[];
  skipped: { employeeId: string; day: string }[];
  handouts: PdHandout[];
  unsent?: boolean;
};

export type PdDay = { day: string; counts: boolean; why: "first" | "last" | "skipped" | null };

/**
 * A person's days on a trip so far: every day counts, except the first and
 * last unless they were marked to count, and any day unchecked. A one-day
 * trip is both the first and the last day: it counts if either was marked.
 */
export function memberDays(m: PdMember, skipped: PdTrip["skipped"], today: string): PdDay[] {
  if (!m.active) return [];
  const off = new Set(skipped.filter((s) => s.employeeId === m.employeeId).map((s) => s.day));
  const until = m.end !== null && m.end < today ? m.end : today;
  const out: PdDay[] = [];
  for (let day = m.start; day <= until; day = addDays(day, 1)) {
    const first = day === m.start;
    const last = day === m.end;
    let why: PdDay["why"] = null;
    if (first && last) why = m.firstDayCounts || m.lastDayCounts ? null : "first";
    else if (first && !m.firstDayCounts) why = "first";
    else if (last && !m.lastDayCounts) why = "last";
    if (why === null && off.has(day)) why = "skipped";
    out.push({ day, counts: why === null, why });
  }
  return out;
}

export type DateRange = { from?: string; to?: string };
export const inRange = (day: string, r: DateRange) => (!r.from || day >= r.from) && (!r.to || day <= r.to);

/** How many whole days an amount pays for; null if it isn't a whole number of days. The database works it out the same way. */
export function blockDays(cents: number, rateCents: number): number | null {
  return cents > 0 && rateCents > 0 && cents % rateCents === 0 ? cents / rateCents : null;
}

export type PdBalance = { employeeId: string; days: number; owedCents: number; handedCents: number; leftCents: number; waiting: number; disputed: number };

/** Days, owed, handed out and what's left for one person on a trip. Voided cash doesn't count. */
export function balanceFor(trip: PdTrip, employeeId: string, today: string, range: DateRange = {}): PdBalance {
  const m = trip.members.find((x) => x.employeeId === employeeId);
  const days = m && trip.status === "active" ? memberDays(m, trip.skipped, today).filter((d) => d.counts && inRange(d.day, range)).length : 0;
  const cash = trip.handouts.filter((h) => h.employeeId === employeeId && h.status === "active" && inRange(h.handedOn, range));
  const owedCents = days * trip.rateCents;
  const handedCents = cash.reduce((sum, h) => sum + h.cents, 0);
  return {
    employeeId,
    days,
    owedCents,
    handedCents,
    leftCents: owedCents - handedCents,
    waiting: cash.filter((h) => h.signStatus === "waiting").length,
    disputed: cash.filter((h) => h.signStatus === "disputed").length,
  };
}

/** Everyone on the trip, plus anyone taken off it who still has cash recorded. */
export function tripPeople(trip: PdTrip): string[] {
  const ids = [...trip.members.filter((m) => m.active || trip.status === "void").map((m) => m.employeeId), ...trip.handouts.map((h) => h.employeeId)];
  return [...new Set(ids)];
}

export function daysRunning(trip: Pick<PdTrip, "start">, today: string): number {
  return Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${trip.start}T12:00:00Z`)) / 86_400_000);
}
export function needsEndReminder(trip: Pick<PdTrip, "start" | "end" | "status">, today: string): boolean {
  return trip.status === "active" && trip.end === null && daysRunning(trip, today) >= REMIND_AFTER_DAYS;
}

// ---------------------------------------------------------------------------
// Changes made on the phone, kept in the outbox until they're sent
// ---------------------------------------------------------------------------
export type GpsReading = { status: "captured"; lat: number; lng: number; accuracy: number } | { status: "denied" | "unavailable" | "timeout" | "not_requested" };
export type PdOp =
  | { op: "start"; tripId: string; projectId: string; start: string; firstDayCounts: boolean; employeeIds: string[] }
  | { op: "end"; tripId: string; end: string; lastDayCounts: boolean }
  | { op: "member"; tripId: string; employeeId: string; start: string | null; firstDayCounts: boolean; end: string | null; lastDayCounts: boolean; remove: boolean; reason?: string }
  | { op: "day"; tripId: string; day: string; employeeIds: string[]; counts: boolean; reason?: string }
  | { op: "handout"; handoutId: string; tripId: string; employeeId: string; cents: number }
  | { op: "sign"; signatureId: string; handoutId: string; cents: number; wording: string; image: string; gps: GpsReading }
  | { op: "dispute"; handoutId: string; note: string };

export type PendingOp = {
  op: PdOp;
  deviceTs: string;
  /** The server has it already; this screen is just older than that. */
  sent?: boolean;
};

/**
 * What the trips look like with the phone's unsent changes on top. Applying a
 * change the server already has makes no difference.
 */
export function applyOps(trips: PdTrip[], pending: PendingOp[], ctx: { me: string; rateCents: number; projectId?: string; dateOf: (iso: string) => string }): PdTrip[] {
  let out = trips;
  let waiting = true;
  const patchTrip = (id: string, fn: (t: PdTrip) => PdTrip) => {
    out = out.map((t) => (t.id === id ? { ...fn(t), unsent: waiting || t.unsent } : t));
  };
  const patchHandout = (id: string, fn: (h: PdHandout) => PdHandout) => {
    out = out.map((t) => (t.handouts.some((h) => h.id === id) ? { ...t, handouts: t.handouts.map((h) => (h.id === id ? { ...fn(h), unsent: waiting || h.unsent } : h)) } : t));
  };
  for (const { op, deviceTs, sent } of [...pending].sort((a, b) => a.deviceTs.localeCompare(b.deviceTs))) {
    waiting = !sent;
    if (op.op === "start") {
      if (out.some((t) => t.id === op.tripId) || (ctx.projectId && ctx.projectId !== op.projectId)) continue;
      const common = { start: op.start, firstDayCounts: op.firstDayCounts, end: null, lastDayCounts: false };
      out = [
        {
          ...common,
          id: op.tripId,
          projectId: op.projectId,
          rateCents: ctx.rateCents,
          status: "active",
          startedBy: ctx.me,
          voidReason: null,
          changeReason: null,
          members: op.employeeIds.map((employeeId) => ({ ...common, employeeId, ownStart: false, ownEnd: false, active: true })),
          skipped: [],
          handouts: [],
          unsent: waiting,
        },
        ...out,
      ];
    } else if (op.op === "end") {
      patchTrip(op.tripId, (t) =>
        t.end !== null
          ? t
          : {
              ...t,
              end: op.end,
              lastDayCounts: op.lastDayCounts,
              members: t.members.map((m) => (m.ownEnd && m.end !== null && m.end < op.end ? m : { ...m, end: op.end, lastDayCounts: op.lastDayCounts, ownEnd: false })),
            },
      );
    } else if (op.op === "member") {
      patchTrip(op.tripId, (t) => {
        if (op.remove) return { ...t, members: t.members.map((m) => (m.employeeId === op.employeeId ? { ...m, active: false } : m)) };
        const next: PdMember = {
          employeeId: op.employeeId,
          start: op.start ?? t.start,
          firstDayCounts: op.start === null ? t.firstDayCounts : op.firstDayCounts,
          ownStart: op.start !== null,
          end: op.end ?? t.end,
          lastDayCounts: op.end === null ? t.lastDayCounts : op.lastDayCounts,
          ownEnd: op.end !== null,
          active: true,
        };
        return { ...t, members: [...t.members.filter((m) => m.employeeId !== op.employeeId), next] };
      });
    } else if (op.op === "day") {
      patchTrip(op.tripId, (t) => {
        const rest = t.skipped.filter((s) => !(s.day === op.day && op.employeeIds.includes(s.employeeId)));
        return { ...t, skipped: op.counts ? rest : [...rest, ...op.employeeIds.map((employeeId) => ({ employeeId, day: op.day }))] };
      });
    } else if (op.op === "handout") {
      out = out.map((t) =>
        t.id !== op.tripId || t.handouts.some((h) => h.id === op.handoutId)
          ? t
          : {
              ...t,
              handouts: [
                ...t.handouts,
                {
                  id: op.handoutId,
                  employeeId: op.employeeId,
                  cents: op.cents,
                  days: blockDays(op.cents, t.rateCents),
                  givenBy: ctx.me,
                  handedOn: ctx.dateOf(deviceTs),
                  status: "active",
                  signStatus: "waiting",
                  disputeNote: null,
                  voidReason: null,
                  voidedBy: null,
                  signature: null,
                  unsent: waiting,
                },
              ],
            },
      );
    } else if (op.op === "sign") {
      patchHandout(op.handoutId, (h) =>
        h.signStatus === "signed" || h.status === "void"
          ? h
          : {
              ...h,
              signStatus: "signed",
              signature: { signedAt: deviceTs, device: h.employeeId === ctx.me ? "own_phone" : "giver_phone", hasLocation: op.gps.status === "captured" },
              unsentImage: op.image,
            },
      );
    } else {
      patchHandout(op.handoutId, (h) => (h.signStatus !== "waiting" || h.status === "void" ? h : { ...h, signStatus: "disputed", disputeNote: op.note }));
    }
  }
  return out;
}
