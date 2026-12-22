import { expect, it } from "vitest";
import { fetchAll } from "./fetch-all";

it("keeps reading past one page, and never hides a failure", async () => {
  const all = Array.from({ length: 25 }, (_, i) => i);
  expect(await fetchAll<number>(async (a, b) => ({ data: all.slice(a, b + 1), error: null }), 10)).toEqual(all);
  expect(await fetchAll<number>(async (a, b) => ({ data: all.slice(0, 20).slice(a, b + 1), error: null }), 10)).toHaveLength(20);
  await expect(fetchAll(async () => ({ data: null, error: { message: "down" } }))).rejects.toThrow(/down/);
});
