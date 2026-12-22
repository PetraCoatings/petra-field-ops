import "server-only";
import type { Category } from "@/domain/expenses/expenses";
import { expenseReport, reportFilter } from "@/domain/expenses/report";
import { fetchAll } from "@/lib/db/fetch-all";
import { directoryNames } from "@/lib/db/queries";
import { perDiemSettings } from "@/lib/per-diem/load";
import { createClient } from "@/lib/supabase/server";
import { loadExpenses } from "./load";

/** Everything the expense report (page, printout and CSV) needs. */
export async function loadExpenseReport(sp: Record<string, string | string[] | undefined>) {
  const supabase = await createClient();
  const settings = await perDiemSettings();
  const filter = reportFilter(sp, settings.today);
  const [all, projects, { data: app }] = await Promise.all([
    loadExpenses({ from: filter.from, to: filter.to }),
    fetchAll<{ id: string; name: string; job_number: string | null }>((from, to) => supabase.from("projects").select("id, name, job_number").order("name").order("id").range(from, to)),
    supabase.from("app_settings").select("expense_accounts").single(),
  ]);
  const jobs = new Map(projects.map((p) => [p.id, p]));
  const jobName = (id: string) => jobs.get(id)?.name ?? "?";
  const report = expenseReport(all, filter, jobName);
  const people = await directoryNames(report.rows.flatMap((e) => [e.enteredBy, e.reconciledBy]));
  const accounts = (app?.expense_accounts ?? {}) as Partial<Record<Category, string>>;
  return {
    ...report,
    filter,
    today: settings.today,
    timezone: settings.timezone,
    accounts,
    jobName,
    jobNumber: (id: string) => jobs.get(id)?.job_number ?? "",
    person: (id: string | null) => (id && people.get(id)?.display_name) || "",
    jobOptions: projects.map((p) => ({ id: p.id, name: p.job_number ? `${p.name} (#${p.job_number})` : p.name })),
  };
}
