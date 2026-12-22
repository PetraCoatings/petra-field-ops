/**
 * Money as whole cents. The database stores numeric(…, 2); adding dollars as
 * floating-point numbers would drift by a cent now and then.
 */
export function toCents(v: string | number): number {
  return Math.round(Number(v) * 100);
}

/** "120" or "1234.50", for the database. */
export function centsToDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** An amount typed by a person: "120", "$1,250.50", "40.5". Null when it isn't an amount above zero. */
export function parseMoney(input: string): number | null {
  const s = input.trim().replace(/^\$\s*/, "").replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^\d{1,6}(\.\d{0,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents > 0 ? cents : null;
}

/** "$120" for whole dollars, "$40.50" otherwise; Spanish is formatted the way it's written in the US. */
export function formatMoney(cents: number, locale: string, opts: { cents?: boolean } = {}): string {
  const digits = opts.cents || cents % 100 !== 0 ? 2 : 0;
  return new Intl.NumberFormat(locale.startsWith("es") ? "es-US" : "en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(cents / 100);
}
