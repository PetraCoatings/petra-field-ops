import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readReceipt } from "./read-receipt";

vi.mock("server-only", () => ({}));

/** A stand-in for the Anthropic API: records requests, answers with `reply`. */
let server: Server;
let reply: { status: number; body: unknown };
let seen: { path: string; key: unknown; body: { model: string; messages: { content: { type: string }[] }[]; output_config: { format: { type: string } } } }[];

const message = (text: string, stop_reason = "end_turn") => ({
  status: 200,
  body: { id: "msg_1", type: "message", role: "assistant", model: "stand-in", content: text ? [{ type: "text", text }] : [], stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
});
const receipt = { vendor: "Harbor Freight", date: "2026-12-20", total: "38.50", category: "tools", description: "socket set" };

beforeEach(async () => {
  seen = [];
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", key: req.headers["x-api-key"] ?? req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(reply.status, { "content-type": "application/json", "retry-after-ms": "1" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise((r) => server.close(r));
});
const read = (signal?: AbortSignal) => readReceipt(["AAAA", "BBBB"], "2026-12-22", "en", signal);

describe("reading a receipt photo", () => {
  it("sends every photo with the server's key and returns the fields", async () => {
    reply = message(JSON.stringify(receipt));
    expect(await read()).toEqual({ vendor: "Harbor Freight", spentOn: "2026-12-20", amount: "38.50", category: "tools", description: "socket set" });
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toMatch(/^\/v1\/messages/);
    expect(seen[0].key).toMatch(/^(Bearer )?test-key$/);
    expect(seen[0].body.messages[0].content.map((c) => c.type)).toEqual(["image", "image", "text"]);
    expect(seen[0].body.output_config.format.type).toBe("json_schema");
  });
  it("gives up quietly when the answer can't be used", async () => {
    for (const r of [message("", "refusal"), message('{"vendor": "Har', "max_tokens"), message(JSON.stringify(receipt), "schema_enforcement_failed"), message("not json")]) {
      reply = r;
      expect(await read()).toBeNull();
    }
  });
  it("gives up quietly on a bad key, a busy service, or when the form was closed", async () => {
    const error = (status: number, type: string) => ({ status, body: { type: "error", error: { type, message: "no" } } });
    reply = error(401, "authentication_error");
    expect(await read()).toBeNull();
    reply = error(529, "overloaded_error");
    expect(await read()).toBeNull();
    expect(seen).toHaveLength(3); // the busy answer was tried once more
    expect(await read(AbortSignal.abort())).toBeNull();
  });
});
