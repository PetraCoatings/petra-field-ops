import { getTranslations } from "next-intl/server";
import { NextResponse, type NextRequest } from "next/server";
import { centsToDecimal } from "@/domain/money/money";
import type { PdHandout, PdTrip } from "@/domain/per-diem/per-diem";
import { byGiver, byJob, byPerson, openItems, stillOwed } from "@/domain/per-diem/report";
import { getProfile, needsTwoStep } from "@/lib/auth/dal";
import { canOpenManagePath } from "@/lib/auth/roles";
import { toCsv } from "@/lib/csv";
import { loadPerDiemReport } from "@/lib/per-diem/report";

/** The per diem report as a spreadsheet, with the same view and filters as the page. */
export async function GET(request: NextRequest) {
  const profile = await getProfile();
  if (!profile || needsTwoStep(profile) || !canOpenManagePath(profile.role, "/manage/per-diem")) return new NextResponse("Not allowed", { status: 403 });
  const r = await loadPerDiemReport(Object.fromEntries(request.nextUrl.searchParams));
  const t = await getTranslations("perDiemReport");
  const ts = await getTranslations("perDiem.status");
  const { names, filter, today } = r;
  const money = centsToDecimal;
  const signedAt = (h: PdHandout) => (h.signature ? new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: r.timezone }).format(new Date(h.signature.signedAt)) : "");
  const status = (h: PdHandout) => (h.status === "void" ? t("voidLabel") : ts(h.signStatus));
  // A voided amount goes in the note, so adding up the column gives the right total.
  const amount = (h: PdHandout) => (h.status === "void" ? "" : money(h.cents));
  const note = (h: PdHandout) => (h.status === "void" ? `${money(h.cents)}: ${h.voidReason ?? ""}` : (h.disputeNote ?? ""));
  const cash = (h: PdHandout) => [h.handedOn, amount(h), h.status === "active" && h.days !== null ? String(h.days) : "", names.person(h.givenBy), status(h), signedAt(h), note(h)];
  const cashCols = [t("date"), t("amount"), t("daysPaid"), t("giver"), t("status"), t("signedAt", { when: "" }).trim(), t("note")];
  const blank = cashCols.map(() => "");
  const dates = (x: PdTrip) => [x.start, x.end ?? ""];
  const lines: string[][] = [];

  if (r.view === "jobs") {
    lines.push([t("job"), t("jobNumber"), t("from"), t("to"), t("person"), t("daily"), t("days"), t("owed"), t("handed"), t("left"), ...cashCols]);
    for (const { trip, people } of byJob(r.trips, filter, today, names)) {
      for (const p of people) {
        const who = [names.job(trip.projectId), r.jobNumber(trip.projectId), ...dates(trip), names.person(p.employeeId)];
        const sums = trip.status === "void" ? [t("voidLabel"), "", "", "", ""] : [money(trip.rateCents), String(p.days), money(p.owedCents), money(p.handedCents), money(stillOwed(p))];
        // Totals only on a person's first line, so adding up a column gives the right total.
        if (p.handouts.length === 0) lines.push([...who, ...sums, ...blank]);
        p.handouts.forEach((h, i) => lines.push([...who, ...(i === 0 ? sums : ["", "", "", "", ""]), ...cash(h)]));
      }
    }
  } else if (r.view === "people") {
    lines.push([t("person"), t("job"), t("jobNumber"), t("days"), t("owed"), t("handed"), t("left")]);
    for (const p of byPerson(r.trips, filter, today, names)) {
      for (const x of p.trips) lines.push([names.person(p.employeeId), names.job(x.trip.projectId), r.jobNumber(x.trip.projectId), String(x.days), money(x.owedCents), money(x.handedCents), money(x.leftCents)]);
    }
  } else if (r.view === "givers") {
    lines.push([t("receiver"), t("job"), t("jobNumber"), ...cashCols]);
    for (const g of byGiver(r.trips, filter, names)) for (const { trip, h } of g.rows) lines.push([names.person(h.employeeId), names.job(trip.projectId), r.jobNumber(trip.projectId), ...cash(h)]);
  } else {
    const open = openItems(r.trips, today, names);
    lines.push([t("trip"), t("job"), t("jobNumber"), t("person"), t("left"), ...cashCols]);
    const job = (x: PdTrip) => [names.job(x.projectId), r.jobNumber(x.projectId)];
    for (const x of open.running) lines.push([`${t("running")}: ${x.trip.start}`, ...job(x.trip), names.person(x.trip.startedBy), "", ...blank]);
    for (const x of open.owed) lines.push([t("owedStill"), ...job(x.trip), names.person(x.employeeId), money(x.leftCents), ...blank]);
    for (const { trip, h } of open.unsigned) lines.push([t("unsigned"), ...job(trip), names.person(h.employeeId), "", ...cash(h)]);
  }
  const file = r.view === "open" ? `per-diem-open-${today}` : `per-diem-${r.view}-${filter.from}-to-${filter.to}`;
  return new NextResponse(toCsv(lines), { headers: { "Cache-Control": "private, no-store", "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}.csv"` } });
}
