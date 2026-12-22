import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { ReimbursementBadge } from "@/components/expenses/expense-row";
import { ReceiptAdmin } from "@/components/expenses/receipt-admin";
import { Card, DefinitionList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { formatMoney } from "@/domain/money/money";
import { requireProfile } from "@/lib/auth/dal";
import { parseDateOnly } from "@/lib/dates";
import { directoryNames } from "@/lib/db/queries";
import { fetchAll } from "@/lib/db/fetch-all";
import { loadExpense, myReimbursementJobs } from "@/lib/expenses/load";
import { perDiemSettings } from "@/lib/per-diem/load";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("expenses");
  return { title: t("receipt") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One receipt: its photos, details and history; office admins correct, void and pay back here. */
export default async function ReceiptPage({ params }: PageProps<"/receipts/[id]">) {
  const profile = await requireProfile();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const loaded = await loadExpense(id);
  if (!loaded) notFound();
  const { expense: e, photoUrls, changes } = loaded;
  const isAdmin = profile.role === "office_admin";
  const supabase = await createClient();
  const [t, format, locale, names, { data: job }, settings, projects] = await Promise.all([
    getTranslations("expenses"),
    getFormatter(),
    getLocale(),
    directoryNames([e.enteredBy, e.voidedBy, ...changes.map((c) => c.by)]),
    supabase.from("projects").select("name, job_number").eq("id", e.projectId).maybeSingle(),
    perDiemSettings(),
    isAdmin && e.status === "active" ? fetchAll<{ id: string; name: string }>((from, to) => supabase.from("projects").select("id, name").order("name").order("id").range(from, to)) : [],
  ]);
  // The crew lead may no longer be on this job.
  const jobName = job ? `${job.name as string}${job.job_number ? ` (#${job.job_number as string})` : ""}` : ((await myReimbursementJobs()).get(e.id) ?? "?");
  const who = (x: string | null) => (x && names.get(x)?.display_name) || "?";
  const day = (d: string) => format.dateTime(parseDateOnly(d), { month: "short", day: "numeric", year: "numeric" });
  return (
    <>
      <PageHeader title={`${e.vendor} · ${formatMoney(e.cents, locale, { cents: true })}`} backHref={job ? `/jobs/${e.projectId}#expenses` : "/reimbursements"} backLabel={job ? t("backToJob") : t("mine.title")} />
      <div className="space-y-4">
        {e.status === "void" && <p className="rounded-xl bg-neutral-200 px-4 py-3 font-semibold">{t("voidedBy", { name: who(e.voidedBy), reason: e.voidReason ?? "" })}</p>}
        <Card>
          <DefinitionList
            items={[
              { label: t("date"), value: day(e.spentOn) },
              { label: t("job"), value: jobName },
              { label: t("category"), value: t(`categories.${e.category}`) },
              { label: t("description"), value: e.description },
              { label: t("paidWith"), value: t(`paidWithShort.${e.paidWith}`) },
              { label: t("enteredBy"), value: who(e.enteredBy) },
              ...(e.note ? [{ label: t("note"), value: <span className="whitespace-pre-wrap">{e.note}</span> }] : []),
            ]}
          />
          {e.reimbursement && e.status === "active" && (
            <div className="mt-4 space-y-1 border-t border-neutral-200 pt-3">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {t("reimbursementTitle")}: <ReimbursementBadge status={e.reimbursement} />
              </p>
              {e.declineReason && <p>{t("declinedReason", { reason: e.declineReason })}</p>}
              {e.paidBackOn && <p>{t("paidBackLine", { date: day(e.paidBackOn), how: e.paidBackHow ?? "" })}</p>}
            </div>
          )}
          {changes.length > 0 && (
            <ul className="mt-4 space-y-1 border-t border-neutral-200 pt-3 text-sm text-neutral-700">
              {changes.map((c, i) => (
                <li key={i}>
                  {t("categoryChanged", {
                    from: t(`categories.${c.from}`),
                    to: t(`categories.${c.to}`),
                    name: who(c.by),
                    when: format.dateTime(new Date(c.at), { month: "short", day: "numeric", year: "numeric", timeZone: settings.timezone }),
                  })}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {isAdmin && e.status === "active" && <ReceiptAdmin key={`${e.reimbursement}:${e.cents}:${e.category}`} expense={e} projects={projects} today={settings.today} />}
        {photoUrls.map((url, i) =>
          url ? (
            <a key={i} href={url} target="_blank" rel="noopener" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from Storage */}
              <img src={url} alt={t("photoAlt", { n: i + 1 })} className="w-full rounded-2xl border border-neutral-300 bg-white object-contain" />
            </a>
          ) : (
            <p key={i} className="text-neutral-600">
              {t("photoMissing")}
            </p>
          ),
        )}
      </div>
    </>
  );
}
