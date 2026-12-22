/** The per diem reports in Management, worked out from the trips (see per-diem.ts for the rules). */
import { balanceFor, inRange, needsEndReminder, tripPeople, type DateRange, type PdBalance, type PdHandout, type PdTrip } from "./per-diem";

export type Names = { person: (id: string | null) => string; job: (projectId: string) => string };
export type ReportFilter = DateRange & { projectId?: string; employeeId?: string };
export type PersonOnTrip = PdBalance & { handouts: PdHandout[] };
export type TripReport = { trip: PdTrip; people: PersonOnTrip[] };

/** What's still to hand out. Cash handed out ahead on one trip isn't taken off another. */
export const stillOwed = (b: Pick<PdBalance, "leftCents">) => Math.max(0, b.leftCents);

const touches = (t: PdTrip, today: string, r: DateRange) => (!r.to || t.start <= r.to) && (!r.from || (t.end ?? today) >= r.from);

/** By job: every trip that touches the dates (or had cash handed out in them), with the whole trip's figures. */
export function byJob(trips: PdTrip[], f: ReportFilter, today: string, names: Names): TripReport[] {
  return trips
    .filter((t) => (!f.projectId || t.projectId === f.projectId) && (touches(t, today, f) || t.handouts.some((h) => inRange(h.handedOn, f))))
    .map((trip) => ({
      trip,
      people: tripPeople(trip)
        .filter((id) => !f.employeeId || id === f.employeeId)
        .map((id) => ({ ...balanceFor(trip, id, today), handouts: trip.handouts.filter((h) => h.employeeId === id) }))
        .sort((a, b) => names.person(a.employeeId).localeCompare(names.person(b.employeeId))),
    }))
    .filter((r) => r.people.length > 0)
    .sort((a, b) => names.job(a.trip.projectId).localeCompare(names.job(b.trip.projectId)) || a.trip.start.localeCompare(b.trip.start));
}

export type PersonReport = {
  employeeId: string;
  days: number;
  owedCents: number;
  handedCents: number;
  /** For all of the person's trips, whatever the dates. */
  leftCents: number;
  trips: (PersonOnTrip & { trip: PdTrip })[];
};

/** By person: days and cash that fall in the dates. */
export function byPerson(trips: PdTrip[], f: ReportFilter, today: string, names: Names): PersonReport[] {
  const out = new Map<string, PersonReport>();
  for (const trip of trips) {
    if (f.projectId && trip.projectId !== f.projectId) continue;
    for (const id of tripPeople(trip)) {
      if (f.employeeId && id !== f.employeeId) continue;
      const row = out.get(id) ?? { employeeId: id, days: 0, owedCents: 0, handedCents: 0, leftCents: 0, trips: [] };
      const b = balanceFor(trip, id, today, f);
      const left = stillOwed(balanceFor(trip, id, today));
      const handouts = trip.handouts.filter((h) => h.employeeId === id && inRange(h.handedOn, f));
      row.days += b.days;
      row.owedCents += b.owedCents;
      row.handedCents += b.handedCents;
      row.leftCents += left;
      if (b.days > 0 || handouts.length > 0) row.trips.push({ ...b, leftCents: left, trip, handouts });
      out.set(id, row);
    }
  }
  return [...out.values()].filter((r) => r.trips.length > 0).sort((a, b) => names.person(a.employeeId).localeCompare(names.person(b.employeeId)));
}

export type HandoutRow = { trip: PdTrip; h: PdHandout };
export type GiverReport = { giverId: string | null; totalCents: number; rows: HandoutRow[] };

/** By giver: the cash each person handed out in the dates, to match against the cash they were given. */
export function byGiver(trips: PdTrip[], f: ReportFilter, names: Names): GiverReport[] {
  const out = new Map<string | null, GiverReport>();
  for (const trip of trips) {
    if (f.projectId && trip.projectId !== f.projectId) continue;
    for (const h of trip.handouts) {
      if (!inRange(h.handedOn, f) || (f.employeeId && h.givenBy !== f.employeeId)) continue;
      const row = out.get(h.givenBy) ?? { giverId: h.givenBy, totalCents: 0, rows: [] };
      if (h.status === "active") row.totalCents += h.cents;
      row.rows.push({ trip, h });
      out.set(h.givenBy, row);
    }
  }
  for (const r of out.values()) r.rows.sort((a, b) => a.h.handedOn.localeCompare(b.h.handedOn));
  return [...out.values()].sort((a, b) => names.person(a.giverId).localeCompare(names.person(b.giverId)));
}

export type OpenItems = {
  running: { trip: PdTrip; remind: boolean }[];
  owed: { trip: PdTrip; employeeId: string; days: number; leftCents: number }[];
  unsigned: HandoutRow[];
};

/** What still needs someone to do something, whatever the dates. Disputed cash first, then the oldest. */
export function openItems(trips: PdTrip[], today: string, names: Names): OpenItems {
  const active = trips.filter((t) => t.status === "active");
  return {
    running: active
      .filter((t) => t.end === null)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((trip) => ({ trip, remind: needsEndReminder(trip, today) })),
    owed: active
      .flatMap((trip) => tripPeople(trip).map((employeeId) => ({ trip, ...balanceFor(trip, employeeId, today) })))
      .filter((b) => b.leftCents > 0)
      .map(({ trip, employeeId, days, leftCents }) => ({ trip, employeeId, days, leftCents }))
      .sort((a, b) => names.person(a.employeeId).localeCompare(names.person(b.employeeId))),
    unsigned: active
      .flatMap((trip) => trip.handouts.filter((h) => h.status === "active" && h.signStatus !== "signed").map((h) => ({ trip, h })))
      .sort((a, b) => a.h.signStatus.localeCompare(b.h.signStatus) || a.h.handedOn.localeCompare(b.h.handedOn)),
  };
}
