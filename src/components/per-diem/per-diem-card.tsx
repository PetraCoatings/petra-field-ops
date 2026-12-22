import { activeDirectory, directoryNames } from "@/lib/db/queries";
import type { Profile } from "@/lib/auth/dal";
import type { AssignmentRow } from "@/lib/db/types";
import { loadTrips, perDiemSettings } from "@/lib/per-diem/load";
import { serverNow } from "@/lib/time/my-time";
import { PerDiemPanel } from "./per-diem-panel";
import { signTexts } from "./texts";

/** Loads per diem for the job screen. Row Level Security limits an installer to their own days and cash. */
export async function PerDiemCard({ job, assigned, profile }: { job: { id: string; name: string; crew_lead_id: string | null }; assigned: Pick<AssignmentRow, "employee_id" | "role_on_job">[]; profile: Profile }) {
  const me = profile.employeeId;
  const office = profile.role === "project_manager" || profile.role === "office_admin";
  const canManage = office || (profile.role === "crew_lead" && (job.crew_lead_id === me || assigned.some((a) => a.employee_id === me && a.role_on_job === "lead")));
  const [trips, settings, directory] = await Promise.all([loadTrips({ projectId: job.id }), perDiemSettings(), canManage ? activeDirectory() : []]);
  const names = await directoryNames([me, ...trips.flatMap((t) => [t.startedBy, ...t.members.map((m) => m.employeeId), ...t.handouts.flatMap((h) => [h.employeeId, h.givenBy])])]);
  return (
    <PerDiemPanel
      me={me}
      canManage={canManage}
      isAdmin={profile.role === "office_admin"}
      projectId={job.id}
      jobName={job.name}
      trips={trips}
      names={Object.fromEntries([...names].map(([id, n]) => [id, n.display_name]))}
      people={directory.map((d) => ({ id: d.id, name: d.display_name }))}
      crew={[...new Set([...(job.crew_lead_id ? [job.crew_lead_id] : []), ...assigned.map((a) => a.employee_id)])]}
      timezone={settings.timezone}
      rateCents={settings.rateCents}
      asOf={serverNow()}
      texts={signTexts()}
    />
  );
}
