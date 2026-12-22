/**
 * Cash per diem: who may start, change and end trips; one trip a day per
 * person; cash handouts and signatures that can't be changed; office
 * corrections; what each role can see.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, superuser } from "./harness";
import { E, P, U, seed } from "./fixtures";

const PNG = `data:image/png;base64,${"iVBORw0KGgo".repeat(12)}`;
type Json = { ok: boolean; error?: string; replayed?: boolean; conflicts?: { name: string; job: string; startedBy: string }[]; [k: string]: unknown };

/** One rolled-back transaction in which the test can switch between people. */
async function story(fn: (x: { as: (u: string) => Promise<void>; owner: () => Promise<void>; q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>; call: (fnName: string, args: Record<string, unknown>) => Promise<Json>; day: (n: number) => Promise<string> }) => Promise<void>) {
  await superuser(async (c: Client) => {
    await c.query("begin");
    const owner = async () => void (await c.query("reset role"));
    const as = async (u: string) => {
      await owner();
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: u, role: "authenticated", aal: "aal2" })]);
      await c.query("set local role authenticated");
    };
    const q = async (sql: string, p: unknown[] = []) => {
      await c.query("savepoint s");
      try {
        const r = await c.query(sql, p);
        await c.query("release savepoint s");
        return r.rows as Record<string, unknown>[];
      } catch (e) {
        await c.query("rollback to savepoint s");
        throw e;
      }
    };
    const call = async (name: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const rows = await q(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, keys.map((k) => args[k]));
      return rows[0].r as Json;
    };
    // Days relative to today in the company's time zone.
    const day = async (n: number) => (await c.query("select (((now() at time zone 'America/Chicago')::date + $1::int))::text as d", [n])).rows[0].d as string;
    try {
      await fn({ as, owner, q, call, day });
    } finally {
      await c.query("rollback");
    }
  });
}

beforeAll(async () => {
  await superuser(seed);
});

const start = (id: string, project: string, day: string, people: string[], first = false) => ({ p_id: id, p_project_id: project, p_start: day, p_first_day_counts: first, p_employee_ids: people });
const sign = (id: string, handout: string, amount: number, extra: Record<string, unknown> = {}) => ({
  p_id: id,
  p_handout_id: handout,
  p_amount: amount,
  p_wording: `I received $${amount} cash per diem from Carlos on Dec 22 for Acme Warehouse.`,
  p_image: PNG,
  p_signed_at: new Date().toISOString(),
  p_gps_status: "denied",
  ...extra,
});

describe("per diem trips", () => {
  it("only the job's crew lead, a PM or an admin starts one; it keeps the rate it started with", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-3);
      const id = randomUUID();
      await as(U.installer);
      await expect(call("start_per_diem_trip", start(id, P.assigned, d, [E.installer]))).rejects.toThrow(/Not allowed/);
      await as(U.lead);
      await expect(call("start_per_diem_trip", start(id, P.unassigned, d, [E.installer]))).rejects.toThrow(/Not allowed/);
      expect(await call("start_per_diem_trip", start(id, P.assigned, d, [E.lead, E.installer]))).toEqual({ ok: true });
      // The phone sends it again: nothing new.
      expect(await call("start_per_diem_trip", start(id, P.assigned, d, [E.lead, E.installer]))).toMatchObject({ ok: true, replayed: true });
      expect(await call("start_per_diem_trip", start(randomUUID(), P.assigned, d, [E.otherInstaller]))).toMatchObject({ ok: false, error: "already_running" });
      await as(U.admin);
      await q("update public.app_settings set per_diem_daily_rate = 55");
      expect(await q("select daily_rate::float8 as r from public.per_diem_trips where id = $1", [id])).toEqual([{ r: 40 }]);
      const next = randomUUID();
      await call("start_per_diem_trip", start(next, P.unassigned, d, [E.otherInstaller]));
      expect(await q("select daily_rate::float8 as r from public.per_diem_trips where id = $1", [next])).toEqual([{ r: 55 }]);
      await as(U.pm);
      expect((await q("update public.app_settings set per_diem_daily_rate = 1 returning id")).length).toBe(0);
    });
  });

  it("nobody is on two trips on the same day; the answer names the job and who started it", async () => {
    await story(async ({ as, q, call, day, owner }) => {
      const a = randomUUID();
      const b = randomUUID();
      await as(U.lead);
      await call("start_per_diem_trip", start(a, P.assigned, await day(-5), [E.lead, E.installer]));
      await as(U.pm);
      const r = await call("start_per_diem_trip", start(b, P.unassigned, await day(-1), [E.installer, E.otherInstaller]));
      expect(r).toMatchObject({ ok: false, error: "conflict", conflicts: [{ name: "Ivan Test", job: "Acme Warehouse", startedBy: "Carlos Test" }] });
      expect((await q("select id from public.per_diem_trips")).length).toBe(1);
      // He goes home early; from the next day he can be on the other one.
      await call("set_per_diem_member", { p_trip_id: a, p_employee_id: E.installer, p_end: await day(-2) });
      expect(await call("start_per_diem_trip", start(b, P.unassigned, await day(-2), [E.installer]))).toMatchObject({ error: "conflict" });
      expect(await call("start_per_diem_trip", start(b, P.unassigned, await day(-1), [E.installer]))).toEqual({ ok: true });
      // Putting him back on the first trip would overlap now.
      expect(await call("set_per_diem_member", { p_trip_id: a, p_employee_id: E.installer })).toMatchObject({ error: "conflict" });
      // Even writing straight to the table can't do it.
      await owner();
      await expect(q("update public.per_diem_members set end_date = null where trip_id = $1", [a])).rejects.toThrow(/per_diem_one_trip_a_day/);
    });
  });

  it("ends with its own rules: people who left early keep their day, late joiners block an earlier end", async () => {
    await story(async ({ as, q, call, day }) => {
      const t = randomUUID();
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-6), [E.lead, E.installer]));
      await call("set_per_diem_member", { p_trip_id: t, p_employee_id: E.installer, p_end: await day(-4), p_last_day_counts: true });
      await call("set_per_diem_member", { p_trip_id: t, p_employee_id: E.otherInstaller, p_start: await day(-2) });
      expect(await call("end_per_diem_trip", { p_trip_id: t, p_end: await day(-3), p_last_day_counts: false })).toMatchObject({ error: "joined_later", name: "Oscar Test" });
      expect(await call("end_per_diem_trip", { p_trip_id: t, p_end: await day(1), p_last_day_counts: false })).toMatchObject({ error: "bad_date" });
      expect(await call("end_per_diem_trip", { p_trip_id: t, p_end: await day(-7), p_last_day_counts: false })).toMatchObject({ error: "bad_date" });
      const end = { p_trip_id: t, p_end: await day(-1), p_last_day_counts: true };
      expect(await call("end_per_diem_trip", end)).toEqual({ ok: true });
      expect(await call("end_per_diem_trip", end)).toMatchObject({ ok: true, replayed: true });
      expect(await q("select employee_id, end_date::text as e, last_day_counts as l, own_end as o from public.per_diem_members order by employee_id")).toEqual([
        { employee_id: E.lead, e: await day(-1), l: true, o: false },
        { employee_id: E.installer, e: await day(-4), l: true, o: true },
        { employee_id: E.otherInstaller, e: await day(-1), l: true, o: false },
      ]);
    });
  });

  it("after the end only an office admin changes it, with a reason that lands in the audit log", async () => {
    await story(async ({ as, q, call, day }) => {
      const t = randomUUID();
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-6), [E.lead, E.installer]));
      const skip = { p_trip_id: t, p_day: await day(-4), p_employee_ids: [E.lead, E.installer] };
      expect(await call("set_per_diem_day", { ...skip, p_counts: false })).toEqual({ ok: true });
      expect(await call("set_per_diem_day", { ...skip, p_counts: false })).toEqual({ ok: true });
      expect((await q("select id from public.per_diem_skipped_days")).length).toBe(2);
      await call("end_per_diem_trip", { p_trip_id: t, p_end: await day(-1), p_last_day_counts: false });
      expect(await call("set_per_diem_day", { ...skip, p_counts: true })).toMatchObject({ error: "trip_ended" });
      expect(await call("set_per_diem_member", { p_trip_id: t, p_employee_id: E.otherInstaller })).toMatchObject({ error: "trip_ended" });
      const fix = { p_trip_id: t, p_start: await day(-7), p_first_day_counts: true, p_end: await day(-1), p_last_day_counts: false, p_daily_rate: 40 };
      await expect(call("correct_per_diem_trip", { ...fix, p_reason: "wrong date" })).rejects.toThrow(/Only the office/);
      await as(U.pm);
      await expect(call("correct_per_diem_trip", { ...fix, p_reason: "wrong date" })).rejects.toThrow(/Only the office/);
      await expect(call("void_per_diem_trip", { p_trip_id: t, p_reason: "wrong job" })).rejects.toThrow(/Only the office/);
      await as(U.admin);
      expect(await call("set_per_diem_day", { ...skip, p_counts: true })).toMatchObject({ error: "reason_required" });
      expect(await call("set_per_diem_day", { ...skip, p_counts: true, p_reason: "They stayed after all" })).toEqual({ ok: true });
      expect(await call("correct_per_diem_trip", { ...fix, p_reason: " " })).toMatchObject({ error: "reason_required" });
      expect(await call("correct_per_diem_trip", { ...fix, p_reason: "Drove up a day earlier" })).toEqual({ ok: true });
      expect(await q("select distinct start_date::text as s, first_day_counts as f from public.per_diem_members")).toEqual([{ s: await day(-7), f: true }]);
      const log = await q("select new_data ->> 'change_reason' as r from public.audit_log where table_name = 'public.per_diem_trips' and action = 'UPDATE' order by id desc limit 1");
      expect(log).toEqual([{ r: "Drove up a day earlier" }]);
      expect(await call("void_per_diem_trip", { p_trip_id: t, p_reason: "Entered on the wrong job" })).toEqual({ ok: true });
      expect(await q("select status, void_reason from public.per_diem_trips")).toEqual([{ status: "void", void_reason: "Entered on the wrong job" }]);
    });
  });
});

describe("cash and signatures", () => {
  it("handed out in pieces, signed on the giver's phone or their own, for exactly that amount", async () => {
    await story(async ({ as, q, call, day, owner }) => {
      const [t, h1, h2, s1] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-3), [E.lead, E.installer]));
      const give = (id: string, who: string, amount: number) => ({ p_id: id, p_trip_id: t, p_employee_id: who, p_amount: amount, p_device_ts: new Date().toISOString() });
      expect(await call("hand_out_per_diem", give(h1, E.installer, 80))).toEqual({ ok: true });
      expect(await call("hand_out_per_diem", give(h1, E.installer, 80))).toMatchObject({ ok: true, replayed: true });
      expect(await call("hand_out_per_diem", give(h2, E.installer, 40.5))).toEqual({ ok: true });
      expect(await call("hand_out_per_diem", give(randomUUID(), E.otherInstaller, 40))).toMatchObject({ error: "not_on_trip" });
      expect(await call("hand_out_per_diem", give(randomUUID(), E.installer, -5))).toMatchObject({ error: "bad_amount" });
      expect(await call("hand_out_per_diem", { ...give(randomUUID(), E.installer, 40), p_trip_id: randomUUID() })).toMatchObject({ error: "trip_missing" });
      expect(await q("select given_by, handed_on::text as d, sign_status, days from public.per_diem_handouts where id = $1", [h1])).toEqual([{ given_by: E.lead, d: await day(0), sign_status: "waiting", days: 2 }]);
      // $40.50 isn't a whole number of days.
      expect(await q("select days from public.per_diem_handouts where id = $1", [h2])).toEqual([{ days: null }]);

      // On the giver's phone.
      expect(await call("sign_per_diem_handout", sign(s1, h1, 90))).toMatchObject({ error: "wrong_amount" });
      expect(await call("sign_per_diem_handout", sign(s1, h1, 80, { p_wording: "I received $20 cash per diem" }))).toMatchObject({ error: "wrong_amount" });
      await expect(call("sign_per_diem_handout", sign(s1, h1, 80, { p_image: "javascript:alert(1)".padEnd(200, "x") }))).rejects.toThrow(/check/);
      expect(await call("sign_per_diem_handout", sign(s1, h1, 80))).toEqual({ ok: true });
      expect(await call("sign_per_diem_handout", sign(s1, h1, 80))).toMatchObject({ ok: true, replayed: true });
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h1, 80))).toMatchObject({ error: "already_signed" });
      // A PM who neither gave nor received it can't sign it.
      await as(U.pm);
      await expect(call("sign_per_diem_handout", sign(randomUUID(), h2, 40.5))).rejects.toThrow(/Not allowed/);
      // On their own phone.
      await as(U.installer);
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h2, 40.5, { p_gps_status: "captured", p_gps_lat: 32.7, p_gps_lng: -96.8 }))).toEqual({ ok: true });
      expect(await q("select device, signed_by, submitted_by, amount::float8 as a from public.per_diem_signatures order by amount desc")).toEqual([
        { device: "giver_phone", signed_by: E.installer, submitted_by: E.lead, a: 80 },
        { device: "own_phone", signed_by: E.installer, submitted_by: E.installer, a: 40.5 },
      ]);
      // Nobody changes a signature or a handout: not through the app, not with full database rights.
      for (const u of [U.installer, U.lead, U.admin]) {
        await as(u);
        for (const sql of ["update public.per_diem_signatures set wording = 'x'", "delete from public.per_diem_signatures", "update public.per_diem_handouts set amount = 1", "delete from public.per_diem_handouts", "insert into public.per_diem_skipped_days (trip_id, employee_id, day) values (gen_random_uuid(), gen_random_uuid(), current_date)"]) {
          await expect(q(sql)).rejects.toThrow(/permission denied/);
        }
      }
      await owner();
      await expect(q("update public.per_diem_signatures set amount = 1")).rejects.toThrow(/can't be changed/);
      await expect(q("update public.per_diem_handouts set amount = 1")).rejects.toThrow(/can't be changed/);
    });
  });

  it("a crew lead hands out and signs for their own", async () => {
    await story(async ({ as, q, call, day }) => {
      const [t, h] = [randomUUID(), randomUUID()];
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-1), [E.lead]));
      await call("hand_out_per_diem", { p_id: h, p_trip_id: t, p_employee_id: E.lead, p_amount: 40, p_device_ts: new Date().toISOString() });
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h, 40))).toEqual({ ok: true });
      expect(await q("select device from public.per_diem_signatures")).toEqual([{ device: "own_phone" }]);
    });
  });

  it("'This isn't right' tells every office admin; a correction voids and needs a new signature", async () => {
    await story(async ({ as, q, call, day }) => {
      const [t, h, h2] = [randomUUID(), randomUUID(), randomUUID()];
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-3), [E.installer]));
      await call("hand_out_per_diem", { p_id: h, p_trip_id: t, p_employee_id: E.installer, p_amount: 120, p_device_ts: new Date().toISOString() });
      await as(U.otherInstaller);
      await expect(call("dispute_per_diem_handout", { p_handout_id: h, p_note: "not mine" })).rejects.toThrow(/Not allowed/);
      await as(U.installer);
      expect(await call("dispute_per_diem_handout", { p_handout_id: h, p_note: "" })).toMatchObject({ error: "reason_required" });
      expect(await call("dispute_per_diem_handout", { p_handout_id: h, p_note: "I only got $80" })).toEqual({ ok: true });
      await as(U.lead);
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h, 120))).toMatchObject({ error: "disputed" });
      await expect(call("void_per_diem_handout", { p_handout_id: h, p_reason: "wrong amount" })).rejects.toThrow(/Only the office/);
      await as(U.admin);
      expect(await q("select type, data ->> 'note' as note from public.notifications")).toEqual([{ type: "per_diem_disputed", note: "I only got $80" }]);
      expect(await call("void_per_diem_trip", { p_trip_id: t, p_reason: "testing" })).toMatchObject({ error: "has_cash" });
      expect(await call("void_per_diem_handout", { p_handout_id: h, p_reason: "He got $80", p_new_id: h2, p_new_amount: 80 })).toEqual({ ok: true });
      expect(await q("select status, sign_status, amount::float8 as a, given_by from public.per_diem_handouts order by amount desc")).toEqual([
        { status: "void", sign_status: "disputed", a: 120, given_by: E.lead },
        { status: "active", sign_status: "waiting", a: 80, given_by: E.lead },
      ]);
      await as(U.installer);
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h, 120))).toMatchObject({ error: "handout_void" });
      expect(await call("sign_per_diem_handout", sign(randomUUID(), h2, 80))).toEqual({ ok: true });
    });
  });
});

describe("who sees what", () => {
  it("installers see only their own days, cash and signatures; people not on the trip see nothing", async () => {
    await story(async ({ as, q, call, day }) => {
      const [t, h1, h2] = [randomUUID(), randomUUID(), randomUUID()];
      await as(U.pm);
      await call("start_per_diem_trip", start(t, P.unassigned, await day(-3), [E.installer, E.pm]));
      for (const [id, who] of [[h1, E.installer], [h2, E.pm]]) await call("hand_out_per_diem", { p_id: id, p_trip_id: t, p_employee_id: who, p_amount: 40, p_device_ts: new Date().toISOString() });
      await call("sign_per_diem_handout", sign(randomUUID(), h2, 40));
      await as(U.installer);
      expect((await q("select employee_id from public.per_diem_members")).map((r) => r.employee_id)).toEqual([E.installer]);
      expect((await q("select id from public.per_diem_handouts")).map((r) => r.id)).toEqual([h1]);
      expect(await q("select id from public.per_diem_signatures")).toEqual([]);
      // Not assigned to the job, but knows which job the cash is for.
      expect(await q("select project_name, can_open from public.my_per_diem_jobs()")).toEqual([{ project_name: "Other Job", can_open: false }]);
      for (const u of [U.otherInstaller, U.lead]) {
        await as(u);
        for (const table of ["trips", "members", "handouts", "signatures", "skipped_days"]) expect(await q(`select 1 from public.per_diem_${table}`)).toEqual([]);
        await expect(call("hand_out_per_diem", { p_id: randomUUID(), p_trip_id: t, p_employee_id: E.installer, p_amount: 40, p_device_ts: new Date().toISOString() })).rejects.toThrow(/Not allowed/);
        await expect(call("end_per_diem_trip", { p_trip_id: t, p_end: await day(0), p_last_day_counts: false })).rejects.toThrow(/Not allowed/);
      }
      await as(U.admin);
      expect((await q("select id from public.per_diem_handouts")).length).toBe(2);
      await expect(q("delete from public.projects where id = $1", [P.unassigned])).rejects.toThrow(/per diem records/);
      await expect(q("delete from public.employees where id = $1", [E.installer])).rejects.toThrow(/per diem records/);
    });
  });

  it("signed-out callers get nothing", async () => {
    await asAnon(async (q) => {
      await expect(q("select * from public.per_diem_trips")).rejects.toThrow(/permission denied/);
      await expect(q("select * from public.my_per_diem_jobs()")).rejects.toThrow(/permission denied/);
      await expect(q("select public.void_per_diem_trip(gen_random_uuid(), 'because')")).rejects.toThrow(/permission denied/);
    });
  });

  it("the test cleanup still removes test jobs with signed per diem", async () => {
    await story(async ({ as, q, call, day, owner }) => {
      const [t, h] = [randomUUID(), randomUUID()];
      await as(U.lead);
      await call("start_per_diem_trip", start(t, P.assigned, await day(-1), [E.lead]));
      await call("hand_out_per_diem", { p_id: h, p_trip_id: t, p_employee_id: E.lead, p_amount: 40, p_device_ts: new Date().toISOString() });
      await call("sign_per_diem_handout", sign(randomUUID(), h, 40));
      await owner();
      await q("update public.projects set is_test = true where id = $1", [P.assigned]);
      // The test accounts go first (their links go blank), then the jobs.
      await q("update public.per_diem_handouts set given_by = null");
      await q("select public.purge_e2e_test_data()");
      expect(await q("select id from public.per_diem_signatures")).toEqual([]);
    });
  });
});
