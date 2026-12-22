import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { FileDown } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button-styles";
import { PageHeader } from "@/components/ui/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { formatMoney } from "@/domain/money/money";
import type { PdHandout, PdTrip } from "@/domain/per-diem/per-diem";
import { byGiver, byJob, byPerson, openItems, stillOwed } from "@/domain/per-diem/report";
import { requireManagePath } from "@/lib/auth/dal";
import { loadPerDiemReport, VIEWS } from "@/lib/per-diem/report";
import { serverNow } from "@/lib/time/my-time";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("perDiemReport");
  return { title: t("title") };
}

const field = "block min-h-11 w-full rounded-xl border-2 border-neutral-300 bg-white px-3 text-base";
const th = "px-3 py-2 font-semibold";
const td = "px-3 py-2";
const num = "px-3 py-2 text-right tabular-nums";

/** Per diem report: by job, by person, by giver, and what still needs attention. Prints as a cash receipt record. */
export default async function PerDiemReportPage({ searchParams }: PageProps<"/manage/per-diem">) {
  await requireManagePath("/manage/per-diem");
  const r = await loadPerDiemReport(await searchParams);
  const t = await getTranslations("perDiemReport");
  const tp = await getTranslations("perDiem");
  const locale = await getLocale();
  const { names, filter, view, today } = r;
  const pay = (c: number) => formatMoney(c, locale, { cents: true });
  const dayFmt = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const day = (d: string) => dayFmt.format(new Date(`${d}T12:00:00Z`));
  const whenFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: r.timezone });
  const dates = (x: PdTrip) => (x.end ? t("range", { from: day(x.start), to: day(x.end) }) : t("since", { date: day(x.start) }));
  const query = (over: Record<string, string>) => new URLSearchParams({ view, from: filter.from, to: filter.to, project: filter.projectId ?? "", person: filter.employeeId ?? "", ...over }).toString();
  const jobLink = (x: PdTrip) => (
    <Link href={`/jobs/${x.projectId}#per-diem`} className="text-brand-700 underline print:text-black print:no-underline">
      {names.job(x.projectId)}
      {r.jobNumber(x.projectId) && ` (#${r.jobNumber(x.projectId)})`}
    </Link>
  );

  const table = (head: ReactNode, body: ReactNode, label: string) => (
    <div className="overflow-x-auto print:overflow-visible">
      <table aria-label={label} className="w-full text-left text-sm">
        <thead className="border-b-2 border-neutral-300 text-neutral-700">
          <tr>{head}</tr>
        </thead>
        <tbody className="divide-y divide-neutral-200 align-top">{body}</tbody>
      </table>
    </div>
  );
  /** One cash handout per line, with the signature next to it. */
  const cashTable = (rows: { trip: PdTrip; h: PdHandout }[], show: { job?: boolean; receiver?: boolean; giver?: boolean }, label: string) =>
    table(
      <>
        <th className={th}>{t("date")}</th>
        {show.receiver && <th className={th}>{t("receiver")}</th>}
        {show.job && <th className={th}>{t("job")}</th>}
        <th className={`${th} text-right`}>{t("amount")}</th>
        {show.giver && <th className={th}>{t("giver")}</th>}
        <th className={th}>{t("status")}</th>
      </>,
      rows.map(({ trip, h }) => (
        <tr key={h.id} className="break-inside-avoid">
          <td className={`${td} whitespace-nowrap`}>{day(h.handedOn)}</td>
          {show.receiver && <td className={td}>{names.person(h.employeeId)}</td>}
          {show.job && <td className={td}>{jobLink(trip)}</td>}
          <td className={`${num} ${h.status === "void" ? "text-neutral-600 line-through" : "font-semibold"}`}>{pay(h.cents)}
            {h.days !== null && <span className="block text-xs font-normal">{tp("days", { count: h.days })}</span>}
          </td>
          {show.giver && <td className={td}>{names.person(h.givenBy)}</td>}
          <td className={td}>
            {h.status === "void" ? (
              <span className="font-semibold">
                {t("voidLabel")}: {h.voidReason}
              </span>
            ) : (
              <span className={h.signStatus === "disputed" ? "font-bold text-red-900" : h.signStatus === "waiting" ? "font-semibold text-amber-900" : "font-semibold text-green-900"}>{tp(`status.${h.signStatus}`)}</span>
            )}
            {h.disputeNote && h.signStatus === "disputed" && <span className="block">“{h.disputeNote}”</span>}
            {h.signature && (
              <span className="block">
                {/* eslint-disable-next-line @next/next/no-img-element -- private image, checked per person */}
                <img src={`/per-diem-signature/${h.id}`} alt={tp("signatureOf", { name: names.person(h.employeeId) })} className="my-1 h-12 border-b border-neutral-400 bg-white" />
                <span className="text-xs text-neutral-700">{t("signedAt", { when: whenFmt.format(new Date(h.signature.signedAt)) })}</span>
              </span>
            )}
          </td>
        </tr>
      )),
      label,
    );
  const card = (key: string, title: ReactNode, children: ReactNode) => (
    <section key={key} className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm print:rounded-none print:border-0 print:border-t-2 print:border-black print:p-0 print:pt-2 print:shadow-none">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
  const empty = <p className="rounded-2xl border border-neutral-200 bg-white p-4">{t("empty")}</p>;

  let body: ReactNode;
  if (view === "jobs") {
    const rows = byJob(r.trips, filter, today, names);
    body = rows.length === 0 ? empty : rows.map(({ trip, people }) =>
      card(
        trip.id,
        <>
          {jobLink(trip)} <span className={`block text-base font-normal ${trip.status === "void" ? "line-through" : ""}`}>{dates(trip)} · {tp("rateBy", { rate: pay(trip.rateCents), name: names.person(trip.startedBy) })}</span>
          {trip.status === "void" && <span className="block text-base">{tp("tripVoided", { reason: trip.voidReason ?? "" })}</span>}
        </>,
        <>
          {table(
            <>
              <th className={th}>{t("person")}</th>
              <th className={`${th} text-right`}>{t("days")}</th>
              <th className={`${th} text-right`}>{t("owed")}</th>
              <th className={`${th} text-right`}>{t("handed")}</th>
              <th className={`${th} text-right`}>{t("left")}</th>
            </>,
            <>
              {people.map((p) => (
                <tr key={p.employeeId}>
                  <td className={td}>{names.person(p.employeeId)}</td>
                  <td className={num}>{p.days}</td>
                  <td className={num}>{pay(p.owedCents)}</td>
                  <td className={num}>{pay(p.handedCents)}</td>
                  <td className={num}>{pay(stillOwed(p))}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className={td}>{t("total")}</td>
                <td className={num}>{people.reduce((s, p) => s + p.days, 0)}</td>
                <td className={num}>{pay(people.reduce((s, p) => s + p.owedCents, 0))}</td>
                <td className={num}>{pay(people.reduce((s, p) => s + p.handedCents, 0))}</td>
                <td className={num}>{pay(people.reduce((s, p) => s + stillOwed(p), 0))}</td>
              </tr>
            </>,
            `${names.job(trip.projectId)}: ${t("title")}`,
          )}
          {people.some((p) => p.handouts.length > 0) && cashTable(people.flatMap((p) => p.handouts.map((h) => ({ trip, h }))), { receiver: true, giver: true }, `${names.job(trip.projectId)}: ${t("handed")}`)}
        </>,
      ),
    );
  } else if (view === "people") {
    const rows = byPerson(r.trips, filter, today, names);
    body = rows.length === 0 ? empty : rows.map((p) =>
      card(
        p.employeeId,
        names.person(p.employeeId),
        <>
          {table(
            <>
              <th className={th}>{t("job")}</th>
              <th className={`${th} text-right`}>{t("days")}</th>
              <th className={`${th} text-right`}>{t("owed")}</th>
              <th className={`${th} text-right`}>{t("handed")}</th>
              <th className={`${th} text-right`}>{t("left")}</th>
            </>,
            <>
              {p.trips.map((x) => (
                <tr key={x.trip.id}>
                  <td className={td}>
                    {jobLink(x.trip)} <span className="block text-neutral-700">{dates(x.trip)}</span>
                  </td>
                  <td className={num}>{x.days}</td>
                  <td className={num}>{pay(x.owedCents)}</td>
                  <td className={num}>{pay(x.handedCents)}</td>
                  <td className={num}>{pay(x.leftCents)}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td className={td}>{t("total")}</td>
                <td className={num}>{p.days}</td>
                <td className={num}>{pay(p.owedCents)}</td>
                <td className={num}>{pay(p.handedCents)}</td>
                <td className={num}>{pay(p.leftCents)}</td>
              </tr>
            </>,
            names.person(p.employeeId),
          )}
          {p.trips.some((x) => x.handouts.length > 0) && cashTable(p.trips.flatMap((x) => x.handouts.map((h) => ({ trip: x.trip, h }))), { job: true, giver: true }, `${names.person(p.employeeId)}: ${t("handed")}`)}
        </>,
      ),
    );
  } else if (view === "givers") {
    const rows = byGiver(r.trips, filter, names);
    body = rows.length === 0 ? empty : rows.map((g) =>
      card(
        g.giverId ?? "none",
        <span className="flex flex-wrap justify-between gap-2">
          <span>{names.person(g.giverId)}</span>
          <span>
            {t("total")} {pay(g.totalCents)} <span className="text-base font-normal">({t("count", { count: g.rows.filter((x) => x.h.status === "active").length })})</span>
          </span>
        </span>,
        cashTable(g.rows, { receiver: true, job: true }, names.person(g.giverId)),
      ),
    );
  } else {
    const open = openItems(r.trips, today, names);
    const none = <p className="text-neutral-700">{t("allGood")}</p>;
    body = (
      <>
        {card("unsigned", t("unsigned"), open.unsigned.length ? cashTable(open.unsigned, { receiver: true, job: true, giver: true }, t("unsigned")) : none)}
        {card(
          "running",
          t("running"),
          open.running.length ? (
            <ul className="divide-y divide-neutral-200">
              {open.running.map(({ trip, remind }) => (
                <li key={trip.id} className="py-2">
                  <span className="font-semibold">{jobLink(trip)}</span> · {dates(trip)} · {names.person(trip.startedBy)}
                  {remind && <span className="block font-semibold text-amber-900">{tp("reminder", { date: day(trip.start) })}</span>}
                </li>
              ))}
            </ul>
          ) : none,
        )}
        {card(
          "owed",
          t("owedStill"),
          open.owed.length
            ? table(
                <>
                  <th className={th}>{t("person")}</th>
                  <th className={th}>{t("job")}</th>
                  <th className={`${th} text-right`}>{t("days")}</th>
                  <th className={`${th} text-right`}>{t("left")}</th>
                </>,
                open.owed.map((x) => (
                  <tr key={`${x.trip.id}:${x.employeeId}`}>
                    <td className={td}>{names.person(x.employeeId)}</td>
                    <td className={td}>{jobLink(x.trip)}</td>
                    <td className={num}>{x.days}</td>
                    <td className={num}>{pay(x.leftCents)}</td>
                  </tr>
                )),
                t("owedStill"),
              )
            : none,
        )}
      </>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("title")}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <a href={`/manage/per-diem/export?${query({})}`} className={buttonClasses("secondary", "md")}>
              <FileDown aria-hidden className="size-5" />
              {t("csv")}
            </a>
            <PrintButton label={t("print")} />
          </div>
        }
      />
      <p className="text-base text-neutral-700 print:hidden">{t("help")}</p>
      <nav aria-label={t("title")} className="flex flex-wrap gap-2 print:hidden">
        {VIEWS.map((v) => (
          <Link key={v} href={`/manage/per-diem?${query({ view: v })}`} aria-current={v === view ? "page" : undefined} className={buttonClasses(v === view ? "primary" : "secondary", "md")}>
            {t(`views.${v}`)}
          </Link>
        ))}
      </nav>
      {view !== "open" && (
        <form className="grid items-end gap-3 rounded-2xl border border-neutral-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5 print:hidden">
          <input type="hidden" name="view" value={view} />
          <label className="block text-sm font-semibold">
            {t("from")}
            <input type="date" name="from" defaultValue={filter.from} className={field} />
          </label>
          <label className="block text-sm font-semibold">
            {t("to")}
            <input type="date" name="to" defaultValue={filter.to} className={field} />
          </label>
          <label className="block text-sm font-semibold">
            {t("job")}
            <select name="project" defaultValue={filter.projectId ?? ""} className={field}>
              <option value="">{t("all")}</option>
              {r.jobOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            {view === "givers" ? t("giver") : t("person")}
            <select name="person" defaultValue={filter.employeeId ?? ""} className={field}>
              <option value="">{t("all")}</option>
              {r.peopleOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonClasses("primary", "md")}>
            {t("show")}
          </button>
        </form>
      )}
      <p className="hidden text-sm print:block">
        {t(`views.${view}`)}
        {view !== "open" && ` · ${t("range", { from: day(filter.from), to: day(filter.to) })}`}
        {filter.projectId && view !== "open" && ` · ${names.job(filter.projectId)}`}
        {filter.employeeId && view !== "open" && ` · ${names.person(filter.employeeId)}`} · {t("printed", { when: whenFmt.format(new Date(serverNow())) })}
      </p>
      {filter.from > filter.to && view !== "open" && <Alert tone="warning">{t("badDates")}</Alert>}
      {view !== "open" && <p className="text-sm text-neutral-700">{t(`${view}Help`)}</p>}
      {body}
    </div>
  );
}
