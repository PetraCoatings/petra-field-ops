import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth/dal";
import { addExpense } from "@/lib/expenses/run";
import { isSameOriginJson } from "@/lib/http/same-origin";
import { createClient } from "@/lib/supabase/server";

/** Where phones save receipts after uploading their photos (see lib/offline/receipt-queue.ts). */
export async function POST(request: NextRequest) {
  if (!isSameOriginJson(request)) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400 });
  if (!(await getProfile())) return NextResponse.json({ ok: false, error: "signed_out" }, { status: 401 });
  const r = await addExpense(await createClient(), await request.json().catch(() => null));
  if (r.ok) {
    revalidatePath("/jobs", "layout");
    revalidatePath("/reimbursements");
    revalidatePath("/manage", "layout");
  } else if (r.error === "generic") {
    // The database couldn't be reached or had a problem: the phone keeps the receipt and tries again.
    return NextResponse.json(r, { status: 503 });
  }
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
