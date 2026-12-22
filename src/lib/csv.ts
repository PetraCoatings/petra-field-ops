/**
 * A spreadsheet file. Quotes when needed; a leading = + - @ tab or CR could
 * make a spreadsheet run a formula, so it's prefixed with '. The first
 * character tells Excel the file is UTF-8 (accents in Spanish).
 */
export function toCsv(lines: string[][]): string {
  const esc = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) || safe !== v ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return "\uFEFF" + lines.map((l) => l.map(esc).join(",")).join("\r\n") + "\r\n";
}
