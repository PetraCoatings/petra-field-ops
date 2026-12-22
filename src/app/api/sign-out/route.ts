import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/http/same-origin";
import { createClient } from "@/lib/supabase/server";

/** Ends the session on this device only (see components/sign-out-form.tsx). */
export async function POST(request: NextRequest) {
  if (!isSameOriginJson(request)) return NextResponse.json({ ok: false }, { status: 400 });
  const supabase = await createClient();
  // (Supabase's default signs the person out on EVERY device, so signing out
  // of the office computer would also sign out their phone.)
  await supabase.auth.signOut({ scope: "local" });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
