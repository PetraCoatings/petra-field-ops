/**
 * Job expense receipts: who may add, see, correct and void them; own-money
 * reimbursements (office admins only); category changes that are remembered;
 * records that can't be deleted or written to directly.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, superuser } from "./harness";
import { E, P, U, seed } from "./fixtures";

type Json = { ok: boolean; error?: string; replayed?: boolean };
type Story = {
  as: (u: string, aal?: "aal1" | "aal2") => Promise<void>;
  q: (sql: string, p?: unknown[]) => Promise<Record<string, unknown>[]>;
  call: (fn: string, args: Record<string, unknown>) => Promise<Json>;
  day: (n: number) => Promise<string>;
};

/** One rolled-back transaction in which the test can switch between people. */
async function story(fn: (x: Story) => Promise<void>) {
  await superuser(async (c: Client) => {
    await c.query("begin");
    const owner = async () => void (await c.query("reset role"));
    const as = async (u: string, aal = "aal2") => {
      await owner();
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: u, role: "authenticated", aal })]);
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
      return (await q(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`, keys.map((k) => args[k])))[0].r as Json;
    };
    const day = async (n: number) => (await c.query("select (((now() at time zone 'America/Chicago')::date + $1::int))::text as d", [n])).rows[0].d as string;
    try {
      await fn({ as, q, call, day });
    } finally {
      await c.query("rollback");
    }
  });
}

beforeAll(async () => {
  await superuser(seed);
});

const photo = () => ({ id: randomUUID(), width: 1200, height: 1600, sizeBytes: 250_000 });
const receipt = (id: string, spentOn: string, extra: Record<string, unknown> = {}) => ({
  p_id: id,
  p_project_id: P.assigned,
  p_spent_on: spentOn,
  p_vendor: " Love's ",
  p_amount: "84.15",
  p_category: "fuel",
  p_description: "diesel for the truck",
  p_paid_with: "company_card",
  p_note: null,
  p_photos: JSON.stringify([photo()]),
  p_device_ts: new Date().toISOString(),
  ...extra,
});
const edit = (id: string, spentOn: string, extra: Record<string, unknown> = {}) => {
  const r: Record<string, unknown> = { ...receipt(id, spentOn), ...extra };
  delete r.p_photos;
  delete r.p_device_ts;
  return r;
};

describe("adding receipts", () => {
  it("crew leads on jobs they lead, PMs and admins on any job, installers never", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-1);
      const mine = randomUUID();
      await as(U.lead);
      expect(await call("add_expense", receipt(mine, d))).toEqual({ ok: true });
      await expect(call("add_expense", receipt(randomUUID(), d, { p_project_id: P.unassigned }))).rejects.toThrow(/Not allowed/);
      await as(U.pm);
      const other = randomUUID();
      expect(await call("add_expense", receipt(other, d, { p_project_id: P.unassigned }))).toEqual({ ok: true });
      await as(U.admin);
      expect(await call("add_expense", receipt(randomUUID(), d, { p_project_id: P.unassigned }))).toEqual({ ok: true });
      await as(U.installer);
      await expect(call("add_expense", receipt(randomUUID(), d))).rejects.toThrow(/Not allowed/);
      for (const t of ["expenses", "expense_photos", "expense_category_changes"]) expect(await q(`select id from public.${t}`)).toEqual([]);

      await as(U.lead); // sees the receipts on the job they lead, not the other job's
      const seen = await q("select id, vendor, amount, reimbursement, entered_by from public.expenses");
      expect(seen).toEqual([{ id: mine, vendor: "Love's", amount: "84.15", reimbursement: null, entered_by: E.lead }]);
      expect(await q("select position from public.expense_photos")).toEqual([{ position: 1 }]);
      await as(U.pm);
      expect(await q("select id from public.expenses")).toHaveLength(3);
    });
    await asAnon(async (q) => {
      await expect(q("select * from public.expenses")).rejects.toThrow(/permission denied/);
      await expect(q("select public.set_expense_category(gen_random_uuid(), 'fuel')")).rejects.toThrow(/permission denied/);
    });
  });

  it("a resend is saved once; nobody else can use its id", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(0);
      const id = randomUUID();
      await as(U.lead);
      const r = receipt(id, d, { p_photos: JSON.stringify([photo(), photo()]) });
      expect(await call("add_expense", r)).toEqual({ ok: true });
      expect(await call("add_expense", r)).toEqual({ ok: true, replayed: true });
      expect(await q("select position from public.expense_photos order by 1")).toEqual([{ position: 1 }, { position: 2 }]);
      await as(U.pm);
      await expect(call("add_expense", receipt(id, d))).rejects.toThrow(/Not allowed/);
    });
  });

  it("needs a photo, a sensible date, an amount, a vendor, a category and what it was", async () => {
    await story(async ({ as, call, day }) => {
      const d = await day(0);
      await as(U.lead);
      const bad: [Record<string, unknown>, string][] = [
        [{ p_photos: "[]" }, "no_photo"],
        [{ p_photos: null }, "no_photo"],
        [{ p_spent_on: await day(1) }, "bad_date"],
        [{ p_spent_on: await day(-800) }, "bad_date"],
        [{ p_amount: "0" }, "bad_amount"],
        [{ p_amount: "1.005" }, "bad_amount"],
        [{ p_vendor: "  " }, "bad_vendor"],
        [{ p_category: "beer" }, "bad_category"],
        [{ p_description: " " }, "bad_description"],
        [{ p_paid_with: "cash" }, "invalid"],
      ];
      for (const [extra, error] of bad) expect(await call("add_expense", receipt(randomUUID(), d, extra)), JSON.stringify(extra)).toEqual({ ok: false, error });
    });
  });
});

describe("office corrections", () => {
  it("only an office admin edits or voids; category changes are remembered and audited", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-1);
      const id = randomUUID();
      await as(U.lead);
      await call("add_expense", receipt(id, d, { p_category: "sundries" }));
      for (const u of [U.lead, U.pm, U.installer]) {
        await as(u);
        await expect(call("set_expense_category", { p_id: id, p_category: "tools" })).rejects.toThrow(/Only the office/);
        await expect(call("update_expense", edit(id, d))).rejects.toThrow(/Only the office/);
        await expect(call("void_expense", { p_id: id, p_reason: "entered twice" })).rejects.toThrow(/Only the office/);
      }
      await as(U.admin, "aal1"); // no two-step code
      await expect(call("set_expense_category", { p_id: id, p_category: "tools" })).rejects.toThrow(/Only the office/);

      await as(U.admin);
      expect(await call("set_expense_category", { p_id: id, p_category: "tools" })).toEqual({ ok: true });
      expect(await call("set_expense_category", { p_id: id, p_category: "tools" })).toEqual({ ok: true }); // no second entry
      expect(await call("update_expense", edit(id, d, { p_category: "auto", p_amount: "90.00", p_project_id: P.unassigned }))).toEqual({ ok: true });
      expect(await call("void_expense", { p_id: id, p_reason: " " })).toEqual({ ok: false, error: "reason_required" });
      expect(await call("void_expense", { p_id: id, p_reason: "entered twice" })).toEqual({ ok: true });
      expect(await call("set_expense_category", { p_id: id, p_category: "fuel" })).toEqual({ ok: false, error: "void" });
      expect(await call("void_expense", { p_id: randomUUID(), p_reason: "entered twice" })).toEqual({ ok: false, error: "missing" });

      await as(U.lead); // whoever entered it still sees it, as voided, though it moved to another job
      expect(await q("select status, void_reason, amount from public.expenses where id = $1", [id])).toEqual([{ status: "void", void_reason: "entered twice", amount: "90.00" }]);
      const changes = await q("select from_category, to_category, changed_by from public.expense_category_changes");
      expect(changes).toHaveLength(2);
      expect(changes).toEqual(
        expect.arrayContaining([
          { from_category: "sundries", to_category: "tools", changed_by: E.admin },
          { from_category: "tools", to_category: "auto", changed_by: E.admin },
        ]),
      );
      await as(U.admin);
      expect(await q("select action from public.audit_log where table_name = 'public.expenses' order by id")).toHaveLength(4);
    });
  });

  it("nobody writes to the tables directly, and jobs or people with receipts can't be deleted", async () => {
    await story(async ({ as, q, call, day }) => {
      const id = randomUUID();
      await as(U.pm);
      await call("add_expense", receipt(id, await day(0)));
      await as(U.admin);
      await expect(q("update public.expenses set amount = 1")).rejects.toThrow(/permission denied/);
      await expect(q("delete from public.expenses")).rejects.toThrow(/permission denied/);
      await expect(q("delete from public.expense_photos")).rejects.toThrow(/permission denied/);
      await expect(q("insert into public.expense_category_changes (expense_id, from_category, to_category) values ($1, 'fuel', 'auto')", [id])).rejects.toThrow(/permission denied/);
      await expect(q("delete from public.projects where id = $1", [P.assigned])).rejects.toThrow(/must be kept/);
      await expect(q("delete from public.employees where id = $1", [E.pm])).rejects.toThrow(/must be kept/);
    });
  });
});

describe("own-money receipts", () => {
  it("waiting, approved, paid back; only an office admin decides", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-2);
      const id = randomUUID();
      await as(U.lead);
      await call("add_expense", receipt(id, d, { p_paid_with: "own_money" }));
      const state = async () => (await q("select reimbursement, decided_by, paid_back_how, paid_back_on::text, paid_back_by from public.expenses where id = $1", [id]))[0];
      expect((await state()).reimbursement).toBe("waiting");
      for (const u of [U.lead, U.pm]) {
        await as(u);
        await expect(call("set_reimbursement", { p_id: id, p_status: "approved" })).rejects.toThrow(/Only the office/);
      }
      await as(U.admin);
      const today = await day(0);
      expect(await call("set_reimbursement", { p_id: id, p_status: "paid", p_how: "check 104", p_paid_on: today })).toEqual({ ok: false, error: "changed" });
      expect(await call("set_reimbursement", { p_id: id, p_status: "approved" })).toEqual({ ok: true });
      expect(await call("set_reimbursement", { p_id: id, p_status: "paid", p_paid_on: today })).toEqual({ ok: false, error: "how_required" });
      expect(await call("set_reimbursement", { p_id: id, p_status: "paid", p_how: "check 104", p_paid_on: await day(1) })).toEqual({ ok: false, error: "bad_date" });
      expect(await call("set_reimbursement", { p_id: id, p_status: "paid", p_how: "check 104", p_paid_on: today })).toEqual({ ok: true });
      expect(await call("update_expense", edit(id, d, { p_paid_with: "own_money", p_amount: "100" }))).toEqual({ ok: false, error: "already_paid" });
      expect(await call("update_expense", edit(id, d, { p_paid_with: "own_money", p_vendor: "Pilot" }))).toEqual({ ok: true });
      await as(U.lead);
      expect(await state()).toEqual({ reimbursement: "paid", decided_by: E.admin, paid_back_how: "check 104", paid_back_on: today, paid_back_by: E.admin });
      expect(await q("select * from public.my_reimbursement_jobs()")).toEqual([{ expense_id: id, project_name: "Acme Warehouse" }]);
    });
  });

  it("declining needs a reason; changing the amount asks for approval again", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-2);
      const [a, b] = [randomUUID(), randomUUID()];
      await as(U.lead);
      for (const id of [a, b]) await call("add_expense", receipt(id, d, { p_paid_with: "own_money" }));
      await as(U.admin);
      expect(await call("set_reimbursement", { p_id: a, p_status: "declined" })).toEqual({ ok: false, error: "reason_required" });
      expect(await call("set_reimbursement", { p_id: a, p_status: "declined", p_reason: "not for the job" })).toEqual({ ok: true });
      expect(await call("set_reimbursement", { p_id: a, p_status: "waiting" })).toEqual({ ok: true }); // a mistake, put back
      await call("set_reimbursement", { p_id: b, p_status: "approved" });
      expect(await call("update_expense", edit(b, d, { p_paid_with: "own_money", p_amount: "900" }))).toEqual({ ok: true });
      expect(await q("select reimbursement, decided_by, decline_reason from public.expenses")).toEqual([
        { reimbursement: "waiting", decided_by: null, decline_reason: null },
        { reimbursement: "waiting", decided_by: null, decline_reason: null },
      ]);
      expect(await call("update_expense", edit(b, d))).toEqual({ ok: true }); // it was the company card after all
      expect(await call("set_reimbursement", { p_id: b, p_status: "approved" })).toEqual({ ok: false, error: "invalid" });
    });
  });
});

describe("the QuickBooks report", () => {
  it("only an office admin ticks a receipt off; a change that matters to QuickBooks unticks it", async () => {
    await story(async ({ as, q, call, day }) => {
      const d = await day(-1);
      const id = randomUUID();
      await as(U.lead);
      await call("add_expense", receipt(id, d));
      for (const u of [U.lead, U.pm]) {
        await as(u);
        await expect(call("set_expense_reconciled", { p_id: id, p_reconciled: true })).rejects.toThrow(/Only the office/);
      }
      await as(U.admin);
      const ticked = async () => (await q("select reconciled_by, reconciled_at is not null as done from public.expenses where id = $1", [id]))[0];
      expect(await call("set_expense_reconciled", { p_id: id, p_reconciled: true })).toEqual({ ok: true });
      expect(await call("set_expense_reconciled", { p_id: id, p_reconciled: true })).toEqual({ ok: true, replayed: true });
      expect(await ticked()).toEqual({ reconciled_by: E.admin, done: true });
      await call("update_expense", edit(id, d, { p_note: "asked Carlos about it" })); // nothing QuickBooks needs
      expect((await ticked()).done).toBe(true);
      await call("set_expense_category", { p_id: id, p_category: "auto" });
      expect(await ticked()).toEqual({ reconciled_by: null, done: false });
      await call("set_expense_reconciled", { p_id: id, p_reconciled: true });
      expect(await call("set_expense_reconciled", { p_id: id, p_reconciled: false })).toEqual({ ok: true });
      expect((await ticked()).done).toBe(false);
      await call("void_expense", { p_id: id, p_reason: "entered twice" });
      expect(await call("set_expense_reconciled", { p_id: id, p_reconciled: true })).toEqual({ ok: false, error: "void" });
    });
  });

  it("only an office admin sets the QuickBooks accounts and turns photo reading off", async () => {
    await story(async ({ as, q }) => {
      await as(U.pm);
      expect(await q("update public.app_settings set expense_accounts = '{\"fuel\": \"x\"}' returning id")).toEqual([]);
      expect(await q("update public.app_settings set read_receipts = false returning id")).toEqual([]);
      await as(U.admin);
      expect(await q("update public.app_settings set read_receipts = false returning read_receipts")).toEqual([{ read_receipts: false }]);
      expect(await q("update public.app_settings set expense_accounts = '{\"fuel\": \"Job Expenses: Fuel\"}' returning expense_accounts")).toEqual([{ expense_accounts: { fuel: "Job Expenses: Fuel" } }]);
      await expect(q("update public.app_settings set expense_accounts = '[]'")).rejects.toThrow(/check constraint/);
    });
  });
});
