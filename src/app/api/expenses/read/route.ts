import { getLocale } from "next-intl/server";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_READ_PHOTOS } from "@/domain/expenses/reading";
import { getProfile, needsTwoStep } from "@/lib/auth/dal";
import { photoReadingOn } from "@/lib/expenses/load";
import { readReceipt } from "@/lib/expenses/read-receipt";
import { isSameOriginJson } from "@/lib/http/same-origin";
import { perDiemSettings } from "@/lib/per-diem/load";

export const maxDuration = 30;

const Body = z.object({ photos: z.array(z.string().min(1).max(3_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/)).min(1).max(MAX_READ_PHOTOS) });

/** Reads a receipt's photos to fill in the form. Saves nothing: the person checks the fields and taps Save. */
export async function POST(request: NextRequest) {
  const answer = (reading: unknown, status = 200) => NextResponse.json({ reading }, { status, headers: { "Cache-Control": "no-store" } });
  if (!isSameOriginJson(request)) return answer(null, 400);
  const profile = await getProfile();
  if (!profile || needsTwoStep(profile) || profile.role === "installer") return answer(null, 403);
  if (!(await photoReadingOn())) return answer(null);
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return answer(null, 400);
  const [{ today }, locale] = await Promise.all([perDiemSettings(), getLocale()]);
  return answer(await readReceipt(body.data.photos, today, locale, request.signal));
}
