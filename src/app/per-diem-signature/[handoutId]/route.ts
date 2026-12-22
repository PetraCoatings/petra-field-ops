import { NextResponse } from "next/server";
import { getProfile } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signature for a cash handout, as a picture. Row Level Security decides who may see it. */
export async function GET(_request: Request, { params }: RouteContext<"/per-diem-signature/[handoutId]">) {
  const { handoutId } = await params;
  if (!UUID.test(handoutId) || !(await getProfile())) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("per_diem_signatures").select("image").eq("handout_id", handoutId).maybeSingle();
  if (!data) return new NextResponse("Not found", { status: 404 });
  // A signature never changes, so the browser may keep it for this person.
  return new NextResponse(new Uint8Array(Buffer.from((data.image as string).split(",")[1], "base64")), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
}
