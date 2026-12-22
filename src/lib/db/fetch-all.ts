/**
 * Reads every row of a query. Supabase returns at most 1,000 rows per
 * request without saying so, which would quietly drop money from a report.
 * `page(from, to)` must return the query with .range(from, to) and a fixed order.
 */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(`Could not load records: ${error.message}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < size) return out;
  }
}
