import { getTranslations } from "next-intl/server";
import { NextResponse, type NextRequest } from "next/server";
import { centsToDecimal } from "@/domain/money/money";
import { localDate } from "@/domain/time/zoned";
import { getProfile, needsTwoStep } from "@/lib/auth/dal";
import { canOpenManagePath } from "@/lib/auth/roles";
import { toCsv } from "@/lib/csv";
import { loadExpenseReport } from "@/lib/expenses/report";

/** The expense report as a spreadsheet, one row per receipt, with the same filters as the page. */
export async function GET(request: NextRequest) {
  const profile = await getProfile();
  if (!profile || needsTwoStep(profile) || !canOpenManagePath(profile.role, "/manage/expenses")) return new NextResponse("Not allowed", { status: 403 });
  const r = await loadExpenseReport(Object.fromEntries(request.nextUrl.searchParams));
  const t = await getTranslations("expenseReport");
  const te = await getTranslations("expenses");
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? request.nextUrl.origin).replace(/\/$/, "");
  const lines = [
    // The owner's column order; what's after the photo link is extra.
    [t("date"), t("job"), t("jobNumber"), t("vendor"), t("amount"), t("category"), t("account"), t("what"), t("paidWith"), t("enteredBy"), t("note"), t("photoLink"), t("status"), t("reconciled"), t("reconciledBy"), t("reconciledOn")],
    ...r.rows.map((e) => [
      e.spentOn,
      r.jobName(e.projectId),
      r.jobNumber(e.projectId),
      e.vendor,
      centsToDecimal(e.cents),
      te(`categories.${e.category}`),
      r.accounts[e.category] ?? "",
      e.description,
      te(`paidWithShort.${e.paidWith}`),
      r.person(e.enteredBy),
      e.note ?? "",
      `${site}/receipts/${e.id}`,
      e.status === "void" ? t("statuses.void") : e.reimbursement ? te(`reimbursement.${e.reimbursement}`) : "",
      e.reconciledAt ? t("yes") : t("no"),
      r.person(e.reconciledBy),
      e.reconciledAt ? localDate(Date.parse(e.reconciledAt), r.timezone) : "",
    ]),
  ];
  return new NextResponse(toCsv(lines), {
    headers: { "Cache-Control": "private, no-store", "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="expenses-${r.filter.from}-to-${r.filter.to}.csv"` },
  });
}
