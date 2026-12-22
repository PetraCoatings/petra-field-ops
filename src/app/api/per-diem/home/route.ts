import { NextResponse } from "next/server";
import { getProfile, needsTwoStep } from "@/lib/auth/dal";
import { homePerDiem } from "@/lib/per-diem/load";

/**
 * Fresh per diem notes for the home screen. The home screen opens from the
 * copy saved on the phone (so it's instant), which can be from yesterday.
 */
export async function GET() {
  const profile = await getProfile();
  if (!profile || needsTwoStep(profile)) return NextResponse.json(null, { status: 401 });
  return NextResponse.json(await homePerDiem(profile), { headers: { "Cache-Control": "private, no-store" } });
}
