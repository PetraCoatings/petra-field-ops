import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SaveForOffline } from "@/components/offline/save-for-offline";
import { MyPerDiem } from "@/components/per-diem/my-per-diem";
import { signTexts } from "@/components/per-diem/texts";
import { PageHeader } from "@/components/ui/page-header";
import { requireProfile } from "@/lib/auth/dal";
import { directoryNames } from "@/lib/db/queries";
import { loadTrips, myTripJobs, perDiemSettings } from "@/lib/per-diem/load";
import { serverNow } from "@/lib/time/my-time";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("perDiem.mine");
  return { title: t("title") };
}

/** My per diem: everyone's own days and cash received, and where they sign for it on their own phone. */
export default async function MyPerDiemPage() {
  const profile = await requireProfile();
  const t = await getTranslations();
  const me = profile.employeeId;
  const jobs = await myTripJobs();
  const [trips, settings] = await Promise.all([loadTrips({ tripIds: [...jobs.keys()] }), perDiemSettings()]);
  const names = await directoryNames([me, ...trips.flatMap((x) => x.handouts.filter((h) => h.employeeId === me).map((h) => h.givenBy))]);
  // Only their own part of each trip is sent to the phone.
  const own = trips.map((x) => ({
    ...x,
    members: x.members.filter((m) => m.employeeId === me),
    skipped: x.skipped.filter((s) => s.employeeId === me),
    handouts: x.handouts.filter((h) => h.employeeId === me),
  }));
  return (
    <>
      <PageHeader title={t("perDiem.mine.title")} backHref="/" backLabel={t("common.home")} />
      <SaveForOffline />
      <MyPerDiem
        me={me}
        trips={own}
        jobs={Object.fromEntries(jobs)}
        names={Object.fromEntries([...names].map(([id, n]) => [id, n.display_name]))}
        timezone={settings.timezone}
        rateCents={settings.rateCents}
        asOf={serverNow()}
        texts={signTexts()}
      />
    </>
  );
}
