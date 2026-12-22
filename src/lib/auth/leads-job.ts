import type { AppRole } from "./roles";

/** May this person run cash and receipts on this job? PMs and admins on any job; a crew lead on jobs they lead. The database checks it again. */
export function leadsJob(profile: { role: AppRole; employeeId: string }, job: { crew_lead_id: string | null }, assigned: readonly { employee_id: string; role_on_job: string }[]): boolean {
  if (profile.role === "project_manager" || profile.role === "office_admin") return true;
  return profile.role === "crew_lead" && (job.crew_lead_id === profile.employeeId || assigned.some((a) => a.employee_id === profile.employeeId && a.role_on_job === "lead"));
}
