import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("CSV files", () => {
  it("quotes commas, quotes and line breaks, and marks the file as UTF-8", () => {
    expect(toCsv([["Job", "Note"], ["Acme, Inc.", 'said "ok"\nthen left']])).toBe('\uFEFFJob,Note\r\n"Acme, Inc.","said ""ok""\nthen left"\r\n');
  });
  it("never lets a typed value run as a formula", () => {
    expect(toCsv([["=1+1", "+1", "-1", "@x", "$5"]])).toBe('\uFEFF"\'=1+1","\'+1","\'-1","\'@x",$5\r\n');
  });
});
