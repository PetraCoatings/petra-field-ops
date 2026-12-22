import { parseMoney } from "@/domain/money/money";
import { CATEGORIES, type Category } from "./expenses";

/** At most this many photos of one receipt are read, to keep the upload small. */
export const MAX_READ_PHOTOS = 4;

/** What could be read from a receipt's photo. Anything unclear is left out, never guessed. */
export type Reading = Partial<{ vendor: string; spentOn: string; amount: string; category: Category; description: string }>;

type Raw = { vendor: string | null; date: string | null; total: string | null; category: string | null; description: string | null };

const text = (s: string | null, max: number) => s?.replace(/\s+/g, " ").trim().slice(0, max).trim() || undefined;

/** Keeps only what the receipt form would accept: a real date in the past year, a positive amount, a known category. */
export function cleanReading(raw: Raw, today: string): Reading {
  const out: Reading = {};
  const vendor = text(raw.vendor, 120);
  if (vendor) out.vendor = vendor;
  const description = text(raw.description, 200);
  if (description && description.length >= 3) out.description = description;
  const day = raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? new Date(`${raw.date}T12:00:00Z`) : null;
  if (raw.date && day && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === raw.date) {
    const age = Date.parse(`${today}T12:00:00Z`) - day.getTime();
    if (age >= 0 && age <= 366 * 86_400_000) out.spentOn = raw.date;
  }
  const cents = raw.total && /^\d{1,6}(\.\d{1,2})?$/.test(raw.total.trim()) ? parseMoney(raw.total.trim()) : null;
  if (cents !== null && cents > 0) out.amount = (cents / 100).toFixed(2);
  const category = CATEGORIES.find((c) => c === raw.category);
  if (category) out.category = category;
  return out;
}

/** Fills in only what the person hasn't typed or chosen themselves. */
export function fillIn<K extends string>(reading: Reading, touched: ReadonlySet<K>): Reading {
  return Object.fromEntries(Object.entries(reading).filter(([k]) => !touched.has(k as K)));
}
