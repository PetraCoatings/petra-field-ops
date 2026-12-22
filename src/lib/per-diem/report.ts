import "server-only";
import { directoryNames } from "@/lib/db/queries";
import { fetchAll } from "@/lib/db/fetch-all";
import { createClient } from "@/lib/supabase/server";
import type { Names, ReportFilter } from "@/domain/per-diem/report";
import { loadTrips, perDiemSettings } from "./load";

export const VIEWS = ["jobs", "people", "givers", "open"] as const;
export type View = (typeof VIEWS)[number];
type Search = Record<string, string | string[] | undefined>;

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Everything the per diem report (page, printout and CSV) needs. Starts with this month so far. */
export async function loadPerDiemReport(sp: Search) {
  const one = (k: string, re: RegExp) => (typeof sp[k] === "string" && re.test(sp[k]) ? sp[k] : undefined);
  const [trips, settings] = await Promise.all([loadTrips(), perDiemSettings()]);
  const supabase = await createClient();
  const [people, projects] = await Promise.all([
    directoryNames(trips.flatMap((t) => [t.startedBy, ...t.members.map((m) => m.employeeId), ...t.handouts.flatMap((h) => [h.employeeId, h.givenBy])])),
    fetchAll<{ id: string; name: string; job_number: string | null }>((from, to) => supabase.from("projects").select("id, name, job_number").order("id").range(from, to)),
  ]);
  const jobs = new Map(projects.map((p) => [p.id, p]));
  const names: Names = { person: (id) => (id ? (people.get(id)?.display_name ?? "?") : "?"), job: (id) => jobs.get(id)?.name ?? "?" };
  const filter: ReportFilter & { from: string; to: string } = {
    from: one("from", DATE) ?? `${settings.today.slice(0, 7)}-01`,
    to: one("to", DATE) ?? settings.today,
    projectId: one("project", UUID),
    employeeId: one("person", UUID),
  };
  const view: View = VIEWS.find((v) => v === sp.view) ?? "jobs";
  const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);
  return {
    trips,
    today: settings.today,
    timezone: settings.timezone,
    names,
    jobNumber: (id: string) => jobs.get(id)?.job_number ?? "",
    filter,
    view,
    jobOptions: [...new Set(trips.map((t) => t.projectId))].map((id) => ({ id, name: names.job(id) })).sort(byName),
    peopleOptions: [...people.values()].map((p) => ({ id: p.id, name: p.display_name })).sort(byName),
  };
}
