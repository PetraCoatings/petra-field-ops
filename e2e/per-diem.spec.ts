import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { api, readRoleUsers, signedInTestsEnabled, type RoleUser } from "./support/role-users";
import { createTestProject, deleteTestProject, employeeId, sessionFetch, updateTestProject } from "./support/test-project";
import { signInAs } from "./support/sign-in";

/**
 * Cash per diem, each role's main path: the crew lead starts a trip, hands out
 * cash and has it signed for (also with no signal); the installer signs or
 * says it isn't right on their own phone; the office corrects it and reports.
 * One phone run: a person can only be on one trip a day, so these can't overlap.
 */
test.skip(!signedInTestsEnabled(), "needs a dev Supabase project (E2E_SUPABASE_* variables)");
test.describe.configure({ mode: "serial" });
test.beforeEach(() => test.skip(test.info().project.name !== "phone", "one phone run"));

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago" }).format(new Date());
const daysAgo = (n: number) => new Date(Date.parse(`${today()}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const user = (role: RoleUser["role"]) => readRoleUsers().find((u) => u.role === role)!;

async function signIn(browser: Browser, u: RoleUser) {
  const c = await browser.newContext({ ...devices["iPhone 13"], baseURL: test.info().project.use.baseURL });
  const page = await c.newPage();
  await signInAs(page, u);
  await expect(page).toHaveURL(/\/$/);
  return { c, page };
}
const card = (page: Page) => page.getByRole("region", { name: /^Per diem/ });

async function drawSignature(page: Page) {
  const box = (await page.getByRole("img", { name: "Sign here with your finger" }).boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 80, { steps: 4 });
  await page.mouse.move(box.x + 200, box.y + 30, { steps: 4 });
  await page.mouse.up();
}

test("crew lead, installer and office admin: from start to a signed, corrected record", async ({ browser }) => {
  test.setTimeout(240_000);
  const [lead, installer, admin] = [user("crew_lead"), user("installer"), user("office_admin")];
  const [leadId, installerId] = [await employeeId(lead), await employeeId(installer)];
  const job = await createTestProject([lead, installer]);
  await updateTestProject(job.id, { crew_lead_id: leadId });
  const a = await signIn(browser, lead);
  const b = await signIn(browser, installer);
  const o = await signIn(browser, admin);
  try {
    // ---- An installer has nothing to start
    await b.page.goto(`/jobs/${job.id}`);
    await expect(b.page.getByRole("heading", { name: job.name })).toBeVisible();
    await expect(b.page.getByRole("button", { name: "Start per diem" })).toHaveCount(0);

    // ---- The lead starts a trip 4 days ago; the drive-up day doesn't count
    await a.page.goto(`/jobs/${job.id}`);
    await card(a.page).getByRole("button", { name: "Start per diem" }).click();
    const form = card(a.page).getByRole("group", { name: "Start per diem" });
    await expect(form.getByRole("checkbox", { name: "E2E installer Test" })).toBeChecked();
    await expect(form.getByRole("checkbox", { name: /The first day counts/ })).not.toBeChecked();
    await form.getByLabel("First day", { exact: true }).fill(daysAgo(4));
    await form.getByRole("button", { name: "Start per diem" }).click();
    await expect(card(a.page).getByText(/Per diem running since/)).toBeVisible({ timeout: 15_000 });
    const person = card(a.page).getByRole("listitem").filter({ has: a.page.getByRole("heading", { name: "E2E installer Test" }) });
    await expect(person).toContainText("4 days");
    await expect(person).toContainText("$160");

    // ---- One day unchecked: they drove home midweek
    await person.getByRole("button", { name: "Days for E2E installer Test" }).click();
    const day = new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${daysAgo(2)}T12:00:00Z`));
    await person.getByRole("checkbox", { name: day }).click();
    await expect(person).toContainText("3 days");
    await person.getByRole("button", { name: "Close" }).click();

    // ---- A block of 2 days, signed on the lead's phone
    await person.getByRole("button", { name: "Cash for E2E installer Test" }).click();
    await expect(person.getByLabel("Amount")).toHaveValue("120"); // what's left
    await person.getByRole("button", { name: "2 days", exact: true }).click();
    await expect(person.getByLabel("Amount")).toHaveValue("80");
    await person.getByRole("button", { name: /^Save, then/ }).click();
    const sign = a.page.getByRole("dialog", { name: "Cash received" });
    await expect(sign).toContainText(`I received $80 cash per diem (2 days) from E2E crew_lead Test on`, { timeout: 15_000 });
    await expect(sign.getByRole("button", { name: "I received it" })).toBeDisabled();
    await drawSignature(a.page);
    await sign.getByRole("button", { name: "I received it" }).click();
    await expect(sign).toContainText("Hand the phone back to E2E crew_lead Test.", { timeout: 20_000 });
    await sign.getByRole("button", { name: "Done" }).click();
    await expect(person.getByText("Signed", { exact: true })).toBeVisible();
    await expect(person.getByRole("img", { name: "Signature of E2E installer Test" })).toBeVisible();

    // ---- The rest, to be signed later
    await person.getByRole("button", { name: "Cash for E2E installer Test" }).click();
    await expect(person.getByLabel("Amount")).toHaveValue("40");
    await person.getByRole("button", { name: /^Save, then/ }).click();
    await sign.getByRole("button", { name: "Sign later" }).click({ timeout: 15_000 });
    await expect(card(a.page).getByText("1 waiting for signature")).toBeVisible();

    // ---- The installer sees it on their own phone and says it isn't right
    await b.page.goto("/");
    await expect(b.page.getByText(/Per diem running since/)).toBeVisible();
    await b.page.getByRole("link", { name: "Sign for cash you received (1)" }).click();
    await b.page.getByRole("button", { name: "Sign for $40" }).click();
    const own = b.page.getByRole("dialog", { name: "Cash received" });
    await own.getByRole("button", { name: "This isn't right" }).click();
    await expect(own.getByRole("button", { name: "Send to the office" })).toBeDisabled();
    await own.getByLabel("What's wrong?").fill("I only got $20.");
    await own.getByRole("button", { name: "Send to the office" }).click();
    await expect(own).toContainText("The office will see this.", { timeout: 15_000 });
    await own.getByRole("button", { name: "Done" }).click();

    // ---- The office sees it right away, and voids it with the right amount
    await o.page.goto("/notifications");
    await o.page.getByRole("button", { name: /says cash per diem isn't right \(\$40\)/ }).filter({ hasText: job.name }).click();
    await expect(o.page).toHaveURL(new RegExp(`/jobs/${job.id}#per-diem$`));
    const entry = card(o.page).getByRole("listitem").filter({ hasText: "I only got $20." }).last();
    await entry.getByRole("button", { name: "Correct or void" }).click();
    await entry.getByLabel(/Right amount/).fill("20");
    await entry.getByRole("button", { name: "Void this entry" }).click();
    await expect(entry.getByText("Write a short reason.")).toBeVisible({ timeout: 15_000 });
    await entry.getByLabel("Reason (required)").fill("Lead miscounted");
    await entry.getByRole("button", { name: "Void this entry" }).click();
    await expect(card(o.page).getByText("Voided: Lead miscounted")).toBeVisible({ timeout: 15_000 });

    // ---- The new amount has to be signed again, on the installer's own phone
    await b.page.goto("/per-diem");
    await b.page.getByRole("button", { name: "Sign for $20" }).click();
    await drawSignature(b.page);
    await own.getByRole("button", { name: "I received it" }).click();
    await expect(own).toContainText("Thank you.", { timeout: 20_000 });
    await own.getByRole("button", { name: "Done" }).click();
    const saved = (await (await api(`/rest/v1/per_diem_signatures?select=amount,device,wording,signed_by,per_diem_handouts!inner(per_diem_trips!inner(project_id))&per_diem_handouts.per_diem_trips.project_id=eq.${job.id}&order=amount`)).json()) as { amount: number; device: string; wording: string; signed_by: string }[];
    expect(saved.map((s) => [Number(s.amount), s.device, s.signed_by])).toEqual([[20, "own_phone", installerId], [80, "giver_phone", installerId]]);
    expect(saved[1].wording).toContain(`for ${job.name}.`);

    // ---- The lead ends the trip; the last day counts
    await a.page.reload();
    await card(a.page).getByRole("button", { name: "End per diem" }).click();
    const end = card(a.page).getByRole("group", { name: "End per diem" });
    await end.getByRole("checkbox", { name: /The last day counts/ }).check();
    await end.getByRole("button", { name: "Save" }).click();
    await expect(card(a.page).getByRole("heading", { name: "Earlier trips" })).toBeVisible({ timeout: 15_000 });

    // ---- The report: by giver doesn't count the voided cash; signatures are next to the lines; CSV
    await o.page.goto(`/manage/per-diem?view=givers&project=${job.id}&from=${daysAgo(5)}`);
    const giver = o.page.getByRole("table", { name: "E2E crew_lead Test" });
    await expect(giver.getByRole("row").filter({ hasText: "Voided: Lead miscounted" })).toBeVisible();
    await expect(o.page.getByRole("heading", { name: /E2E crew_lead Test.*\$100\.00/ })).toBeVisible();
    await expect(giver.getByRole("img", { name: "Signature of E2E installer Test" })).toHaveCount(2);
    await o.page.goto(`/manage/per-diem?view=jobs&project=${job.id}&from=${daysAgo(5)}`);
    const row = o.page.getByRole("table", { name: `${job.name}: Per diem` }).getByRole("row").filter({ hasText: "E2E installer Test" });
    await expect(row).toContainText("$120.00$100.00$20.00");
    const csv = await o.page.request.get(`/manage/per-diem/export?view=givers&project=${job.id}&from=${daysAgo(5)}`);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toMatch(/E2E installer Test,E2E Job \w+,,\d{4}-\d\d-\d\d,80\.00,2,E2E crew_lead Test,Signed/);

    // ---- Nobody else may read it
    const asInstaller = await sessionFetch(installer);
    expect(((await (await asInstaller(`/rest/v1/per_diem_members?select=employee_id&employee_id=eq.${leadId}`)).json()) as unknown[]).length).toBe(0);
    expect((await b.page.request.get("/manage/per-diem/export?view=givers")).status()).toBe(403);
  } finally {
    await Promise.all([a.c.close(), b.c.close(), o.c.close()]);
    await deleteTestProject(job.id);
  }
});

test("no signal: a trip, cash and its signature are kept on the phone and sent later", async ({ browser }) => {
  test.setTimeout(150_000);
  const lead = user("crew_lead");
  const job = await createTestProject([lead]);
  await updateTestProject(job.id, { crew_lead_id: await employeeId(lead) });
  const { c, page } = await signIn(browser, lead);
  try {
    await page.goto("/calculators");
    await expect(page.getByText("Saved on this phone: the calculators work without signal.")).toBeVisible({ timeout: 45_000 });
    await page.goto(`/jobs/${job.id}`); // opened that morning, with signal
    await expect(card(page).getByRole("button", { name: "Start per diem" })).toBeVisible();

    await c.setOffline(true);
    await page.reload();
    await card(page).getByRole("button", { name: "Start per diem" }).click();
    const form = card(page).getByRole("group", { name: "Start per diem" });
    await form.getByRole("checkbox", { name: /The first day counts/ }).check();
    await form.getByRole("button", { name: "Start per diem" }).click();
    await expect(card(page).getByText(/Per diem running since/)).toBeVisible({ timeout: 15_000 });
    // Their own per diem: handed out to themselves, and signed like anyone else's.
    await card(page).getByRole("button", { name: "Cash for E2E crew_lead Test" }).click();
    await card(page).getByRole("button", { name: "3 days", exact: true }).click(); // ahead, as a block
    await card(page).getByRole("button", { name: /^Save, then/ }).click();
    const sign = page.getByRole("dialog"); // (its name changes with the language)
    await expect(sign).toContainText("I received $120 cash per diem (3 days)", { timeout: 15_000 });
    await sign.getByRole("button", { name: "Español" }).click();
    await expect(sign).toContainText("Recibí $120 en efectivo de viáticos (3 días)");
    const box = (await page.getByRole("img", { name: "Firme aquí con el dedo" }).boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 70, { steps: 5 });
    await page.mouse.up();
    await sign.getByRole("button", { name: "Lo recibí" }).click();
    await expect(sign).toContainText("Gracias.", { timeout: 20_000 });
    await sign.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByRole("link", { name: "3 item(s) waiting to send" })).toBeVisible();
    await expect(card(page).getByText("Signed", { exact: true })).toBeVisible();
    const stored = async () => (await (await api(`/rest/v1/per_diem_trips?select=id,per_diem_handouts(amount,days,sign_status)&project_id=eq.${job.id}`)).json()) as { per_diem_handouts: unknown[] }[];
    expect(await stored()).toEqual([]);

    await c.setOffline(false);
    await expect(page.getByRole("link", { name: /waiting to send/ })).toHaveCount(0, { timeout: 45_000 });
    expect((await stored()).map((t) => t.per_diem_handouts)).toEqual([[{ amount: 120, days: 3, sign_status: "signed" }]]);
    await page.reload();
    await expect(card(page).getByRole("img", { name: "Signature of E2E crew_lead Test" })).toBeVisible();
  } finally {
    await c.close();
    await deleteTestProject(job.id);
  }
});

test("project manager: any job, a person already on another trip, and the 14-day reminder", async ({ browser }) => {
  test.setTimeout(120_000);
  const [pm, installer] = [user("project_manager"), user("installer")];
  const first = await createTestProject([installer]);
  const second = await createTestProject([installer]);
  const { c, page } = await signIn(browser, pm);
  try {
    const start = async (id: string, from: string) => {
      await page.goto(`/jobs/${id}`);
      await card(page).getByRole("button", { name: "Start per diem" }).click();
      const form = card(page).getByRole("group", { name: "Start per diem" });
      await form.getByLabel("First day", { exact: true }).fill(from);
      await form.getByRole("button", { name: "Start per diem" }).click();
    };
    await start(first.id, daysAgo(15));
    await expect(card(page).getByText(/Did someone forget to end it\?/)).toBeVisible({ timeout: 15_000 });
    await start(second.id, today());
    await expect(card(page).getByRole("alert")).toContainText(`E2E installer Test: ${first.name}, since`, { timeout: 15_000 });
    await expect(card(page).getByRole("alert")).toContainText("started by E2E project_manager Test");
    await page.goto("/");
    await expect(page.getByRole("link", { name: new RegExp(`${first.name}.*Did someone forget`) })).toBeVisible();
    await page.goto("/manage/per-diem?view=open");
    await expect(page.getByRole("table", { name: "People with cash still owed" }).getByRole("row").filter({ hasText: first.name })).toContainText("$600.00");
    // PMs change trips, but only the office corrects or voids them.
    await page.goto(`/jobs/${first.id}`);
    await expect(card(page).getByText("Office corrections")).toHaveCount(0);
  } finally {
    await c.close();
    await deleteTestProject(first.id);
    await deleteTestProject(second.id);
  }
});
