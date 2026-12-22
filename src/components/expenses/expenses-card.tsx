import type { Profile } from "@/lib/auth/dal";
import { leadsJob } from "@/lib/auth/leads-job";
import { directoryNames } from "@/lib/db/queries";
import type { AssignmentRow } from "@/lib/db/types";
import { loadExpenses, photoReadingOn, receiptThumbs } from "@/lib/expenses/load";
import { perDiemSettings } from "@/lib/per-diem/load";
import { serverNow } from "@/lib/time/my-time";
import { ExpensesPanel } from "./expenses-panel";

/** Receipts on the job screen, for the crew lead of this job, PMs and the office. Installers don't see it. */
export async function ExpensesCard({ job, assigned, profile }: { job: { id: string; name: string; crew_lead_id: string | null }; assigned: Pick<AssignmentRow, "employee_id" | "role_on_job">[]; profile: Profile }) {
  if (!leadsJob(profile, job, assigned)) return null;
  const [list, { timezone }, readPhotos] = await Promise.all([loadExpenses({ projectId: job.id }), perDiemSettings(), photoReadingOn()]);
  const [names, thumbs] = await Promise.all([directoryNames(list.map((e) => e.enteredBy)), receiptThumbs(list.slice(0, 60))]);
  return (
    <ExpensesPanel
      owner={profile.employeeId}
      projectId={job.id}
      jobName={job.name}
      timezone={timezone}
      asOf={serverNow()}
      expenses={list}
      readPhotos={readPhotos}
      thumbs={thumbs}
      names={Object.fromEntries([...names].map(([id, n]) => [id, n.display_name]))}
    />
  );
}
