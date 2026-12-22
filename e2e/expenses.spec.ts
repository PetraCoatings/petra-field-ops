import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { api, readRoleUsers, signedInTestsEnabled, type RoleUser } from "./support/role-users";
import { createTestProject, deleteTestProject, employeeId, sessionFetch, updateTestProject } from "./support/test-project";
import { signInAs } from "./support/sign-in";

/**
 * Job expense receipts, each role's main path: the crew lead adds receipts
 * (also with no signal); the office fixes a category, approves and pays back
 * own money, and voids; installers don't see any of it.
 */
test.skip(!signedInTestsEnabled(), "needs a dev Supabase project (E2E_SUPABASE_* variables)");
test.beforeEach(() => test.skip(test.info().project.name !== "phone", "one phone run"));

// A small real image (2×2 PNG) standing in for a camera photo.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM40OAARAwQCgAsDgYB7KiQrwAAAABJRU5ErkJggg==", "base64");
const shot = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });
const user = (role: RoleUser["role"]) => readRoleUsers().find((u) => u.role === role)!;

async function signIn(browser: Browser, u: RoleUser) {
  const c = await browser.newContext({ ...devices["iPhone 13"], baseURL: test.info().project.use.baseURL });
  const page = await c.newPage();
  await signInAs(page, u);
  await expect(page).toHaveURL(/\/$/);
  return { c, page };
}
const card = (page: Page) => page.getByRole("region", { name: "Job expenses" });

async function removeReceiptFiles(projectId: string) {
  const list = await api("/storage/v1/object/list/receipts", { method: "POST", body: JSON.stringify({ prefix: projectId, limit: 100 }) });
  if (!list.ok) return;
  const names = ((await list.json()) as { name: string }[]).map((o) => `${projectId}/${o.name}`);
  if (names.length) await api("/storage/v1/object/receipts", { method: "DELETE", body: JSON.stringify({ prefixes: names }) });
}

async function fill(page: Page, r: { vendor: string; amount: string; category: string; what: string; own?: boolean }) {
  const form = card(page).getByRole("form", { name: "Add receipt" });
  await form.getByLabel("Vendor").fill(r.vendor);
  await form.getByLabel("Amount").fill(r.amount);
  await form.getByLabel("Category").selectOption({ label: r.category });
  await form.getByLabel("What was it?").fill(r.what);
  if (r.own) await form.getByText("My own money").click();
  return form;
}

test("crew lead adds receipts; the office corrects, approves, pays back and voids", async ({ browser }) => {
  test.setTimeout(240_000);
  const [lead, installer, admin] = [user("crew_lead"), user("installer"), user("office_admin")];
  const job = await createTestProject([lead, installer]);
  await updateTestProject(job.id, { crew_lead_id: await employeeId(lead) });
  const a = await signIn(browser, lead);
  const b = await signIn(browser, installer);
  const o = await signIn(browser, admin);
  try {
    // ---- Installers don't see this section, or anyone's receipts
    await b.page.goto(`/jobs/${job.id}`);
    await expect(b.page.getByRole("region", { name: "Photos" })).toBeVisible();
    await expect(card(b.page)).toHaveCount(0);

    // ---- A photo and "What was it?" are required
    const page = a.page;
    await page.goto(`/jobs/${job.id}`);
    await expect(card(page)).toHaveAttribute("data-ready", "true");
    await card(page).getByRole("button", { name: "Add receipt" }).click();
    let form = card(page).getByRole("form", { name: "Add receipt" });
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(form.getByRole("alert")).toContainText("Add a photo of the receipt.");
    await form.getByTestId("receipt-input").setInputFiles([shot("1.png"), shot("2.png")]); // a long receipt
    await expect(form.getByRole("img", { name: "Receipt photo 2" })).toBeVisible();
    form = await fill(page, { vendor: "Harbor Freight", amount: "38.50", category: "Sundries (disposable supplies)", what: "x" });
    await expect(form.getByRole("radio", { name: "Company card" })).toBeChecked();
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(form.getByRole("alert")).toContainText("Say what it was");
    await form.getByLabel("What was it?").fill("socket set");
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(card(page).getByRole("status")).toHaveText("Receipt saved.", { timeout: 20_000 });
    await expect(card(page).getByRole("link", { name: /Harbor Freight/ })).toContainText("$38.50");

    // ---- Paid with their own money
    await card(page).getByRole("button", { name: "Add receipt" }).click();
    await card(page).getByTestId("receipt-input").setInputFiles(shot("3.png"));
    form = await fill(page, { vendor: "Pilot", amount: "61", category: "Fuel", what: "diesel for the truck", own: true });
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(card(page).getByRole("link", { name: /Pilot/ })).toContainText("Waiting for approval", { timeout: 20_000 });
    // No office buttons for the lead, on the page or behind it.
    await card(page).getByRole("link", { name: /Pilot/ }).click();
    await expect(page.getByRole("heading", { name: "Pilot · $61.00" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Receipt photo 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    const pilotUrl = page.url();
    const pilotId = pilotUrl.split("/").pop()!;
    const refused = await (await sessionFetch(lead))("/rest/v1/rpc/set_reimbursement", { method: "POST", body: JSON.stringify({ p_id: pilotId, p_status: "approved" }) });
    expect(refused.status).toBe(403);
    expect(await (await (await sessionFetch(installer))("/rest/v1/expenses?select=id")).json()).toEqual([]);
    await b.page.goto(`/receipts/${pilotId}`);
    await expect(b.page.getByRole("heading", { name: /Pilot/ })).toHaveCount(0);

    // ---- The office fixes the category after reading "What was it?"
    const office = o.page;
    await office.goto(`/manage/projects/${job.id}`);
    const summary = office.getByRole("list", { name: "Receipts" });
    await expect(office.getByRole("region", { name: "By category" })).toContainText("Sundries$38.50");
    await expect(office.getByRole("region", { name: "By how it was paid" })).toContainText("Own money$61.00");
    await summary.getByRole("link", { name: /Harbor Freight/ }).click();
    await expect(office.getByRole("img", { name: "Receipt photo 2" })).toBeVisible();
    await office.getByRole("button", { name: "Edit receipt" }).click();
    await office.getByLabel("Category").selectOption({ label: "Tools" });
    await office.getByRole("button", { name: "Save changes" }).click();
    await expect(office.getByText(/Category changed from Sundries to Tools by E2E office_admin Test/)).toBeVisible({ timeout: 15_000 });

    // ---- Own money: approved, then paid back
    await office.goto("/manage");
    await office.getByRole("link", { name: /Reimbursements waiting for approval/ }).click();
    await office.getByRole("link", { name: /Pilot/ }).filter({ hasText: job.name }).click();
    await office.getByRole("button", { name: "Approve", exact: true }).click();
    await office.getByRole("button", { name: "Mark paid back" }).click({ timeout: 15_000 });
    await office.getByRole("button", { name: "Mark paid back" }).click();
    await expect(office.getByText("Enter how it was paid back.")).toBeVisible({ timeout: 15_000 });
    await office.getByLabel("How was it paid back?").fill("check 1042");
    await office.getByRole("button", { name: "Mark paid back" }).click();
    await expect(office.getByText(/Paid back .* by check 1042/)).toBeVisible({ timeout: 15_000 });
    await page.goto("/reimbursements");
    await expect(page.getByRole("link", { name: /Pilot/ }).filter({ hasText: job.name })).toContainText("Paid back");

    // ---- Voided with a reason: it stays visible as voided, out of the totals
    await office.goto(`/manage/projects/${job.id}`);
    await summary.getByRole("link", { name: /Harbor Freight/ }).click();
    await office.getByRole("button", { name: "Void receipt" }).click();
    await office.getByLabel("Reason (required)").fill("entered twice");
    await office.getByRole("button", { name: "Void receipt" }).click();
    await expect(office.getByText("Voided by E2E office_admin Test: entered twice")).toBeVisible({ timeout: 15_000 });
    await page.goto(`/jobs/${job.id}`);
    await expect(card(page).getByRole("link", { name: /Harbor Freight/ })).toContainText("Voided: entered twice");
  } finally {
    await a.c.close();
    await b.c.close();
    await o.c.close();
    await removeReceiptFiles(job.id);
    await deleteTestProject(job.id);
  }
});

test("no signal: a receipt and its photo are kept on the phone and sent later", async ({ browser }) => {
  test.setTimeout(150_000);
  const pm = user("project_manager"); // on any job, without being on its crew
  const job = await createTestProject([]);
  const { c, page } = await signIn(browser, pm);
  try {
    await page.goto("/calculators");
    await expect(page.getByText("Saved on this phone: the calculators work without signal.")).toBeVisible({ timeout: 45_000 });
    await page.goto(`/jobs/${job.id}`); // opened that morning, with signal
    await expect(card(page)).toHaveAttribute("data-ready", "true");

    await c.setOffline(true);
    await page.reload();
    await card(page).getByRole("button", { name: "Add receipt" }).click();
    await card(page).getByTestId("receipt-input").setInputFiles(shot("1.png"));
    const form = await fill(page, { vendor: "Love's", amount: "84.15", category: "Fuel", what: "diesel for the truck" });
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(card(page).getByRole("status")).toContainText("saved on this phone", { timeout: 20_000 });
    await expect(page.getByRole("link", { name: "1 item(s) waiting to send" })).toBeVisible();
    await page.reload(); // still there after the app is closed and opened again
    await expect(card(page).getByText("Saved on this phone. It will be sent when there's signal.")).toBeVisible();
    await page.goto("/sync");
    await expect(page.getByRole("list", { name: "Items on this phone" })).toContainText("Receipt · Love's · $84.15");
    const stored = async () => (await (await api(`/rest/v1/expenses?select=vendor,amount,expense_photos(position)&project_id=eq.${job.id}`)).json()) as unknown[];
    expect(await stored()).toEqual([]);

    await c.setOffline(false);
    await expect(page.getByRole("link", { name: /waiting to send/ })).toHaveCount(0, { timeout: 45_000 });
    expect(await stored()).toEqual([{ vendor: "Love's", amount: 84.15, expense_photos: [{ position: 1 }] }]);
    await page.goto(`/jobs/${job.id}`);
    await card(page).getByRole("link", { name: /Love's/ }).click();
    await expect(page.getByRole("img", { name: "Receipt photo 1" })).toBeVisible();
  } finally {
    await c.close();
    await removeReceiptFiles(job.id);
    await deleteTestProject(job.id);
  }
});

test("expense report: accounts, category fixes, Reconciled, filters and the download", async ({ browser }) => {
  test.setTimeout(150_000);
  const [lead, pm, admin] = [user("crew_lead"), user("project_manager"), user("office_admin")];
  const job = await createTestProject([]);
  await updateTestProject(job.id, { job_number: "E2E-26-114" });
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago" }).format(new Date());
  const row = { project_id: job.id, spent_on: today, entered_by: await employeeId(lead), device_ts: new Date().toISOString(), note: null, reimbursement: null as string | null };
  const add = await api("/rest/v1/expenses", {
    method: "POST",
    body: JSON.stringify([
      { ...row, id: crypto.randomUUID(), vendor: "Love's", amount: "84.15", category: "fuel", description: "diesel for the truck", paid_with: "company_card" },
      { ...row, id: crypto.randomUUID(), vendor: "Harbor Freight", amount: "38.50", category: "sundries", description: "socket set", paid_with: "company_card" },
      { ...row, id: crypto.randomUUID(), vendor: "Pilot", amount: "61.00", category: "fuel", description: "diesel", paid_with: "own_money", reimbursement: "waiting" },
    ]),
  });
  expect(add.ok, await add.text()).toBe(true);
  const settings = (await (await api("/rest/v1/app_settings?select=expense_accounts")).json()) as { expense_accounts: unknown }[];
  const o = await signIn(browser, admin);
  const p = await signIn(browser, pm);
  try {
    // ---- QuickBooks account names, in Settings
    const page = o.page;
    await page.goto("/manage/settings");
    await page.getByLabel("Fuel", { exact: true }).fill("Job Expenses: Fuel");
    await page.getByLabel("Tools", { exact: true }).fill("Job Expenses: Tools");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible({ timeout: 15_000 });

    // ---- The job's receipts
    await page.goto(`/manage/expenses?project=${job.id}`);
    const table = page.getByRole("table", { name: "Expense report" });
    const line = (vendor: string) => table.getByRole("row").filter({ hasText: vendor });
    await expect(line("Love's")).toContainText("Job Expenses: Fuel");
    await expect(line("Love's")).toContainText("#E2E-26-114");
    await expect(page.getByRole("table", { name: "By job" })).toContainText("$183.65");
    await expect(page.getByRole("table", { name: "By category" })).toContainText("Fuel · Job Expenses: Fuel2 receipts$145.15");

    // ---- Category changed right in the report; the account follows
    await line("Harbor Freight").getByRole("combobox").selectOption({ label: "Tools" });
    await expect(line("Harbor Freight")).toContainText("Job Expenses: Tools", { timeout: 15_000 });

    // ---- Reconciled, with who; then only what's left
    await line("Love's").getByRole("checkbox").click();
    await expect(line("Love's")).toContainText(/E2E office_admin Test, /, { timeout: 15_000 });
    await expect(line("Love's").getByRole("checkbox")).toBeChecked();
    await page.getByLabel("Status").selectOption({ label: "Not reconciled yet" });
    await page.getByRole("button", { name: "Show" }).click();
    await expect(line("Love's")).toHaveCount(0);
    await expect(line("Pilot")).toBeVisible();

    // ---- The download: the owner's column order
    const csv = await (await o.c.request.get(`/manage/expenses/export?project=${job.id}`)).text();
    const lines = csv.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toContain("Date,Job,Job number,Vendor,Amount,Category,QuickBooks account,What was it?,Paid with,Entered by,Note,Receipt photo link");
    expect(lines).toHaveLength(4);
    expect(lines.find((l) => l.includes("Harbor Freight"))).toMatch(new RegExp(`^${today},${job.name},E2E-26-114,Harbor Freight,38.50,Tools,Job Expenses: Tools,socket set,Company card,E2E crew_lead Test,,http.*/receipts/`));

    // ---- A project manager reads it, but changes nothing
    await p.page.goto(`/manage/expenses?project=${job.id}`);
    const theirs = p.page.getByRole("table", { name: "Expense report" });
    await expect(theirs.getByRole("row").filter({ hasText: "Pilot" })).toBeVisible();
    await expect(theirs.getByRole("checkbox")).toHaveCount(0);
    await expect(theirs.getByRole("combobox")).toHaveCount(0);
  } finally {
    await o.c.close();
    await p.c.close();
    await api("/rest/v1/app_settings?id=eq.true", { method: "PATCH", body: JSON.stringify(settings[0]) });
    await deleteTestProject(job.id);
  }
});

test("receipt filled in from its photo: the person's own words stay, nothing is saved until they tap Save", async ({ browser }) => {
  test.setTimeout(90_000);
  const lead = user("crew_lead");
  const job = await createTestProject([lead]);
  await updateTestProject(job.id, { crew_lead_id: await employeeId(lead) });
  const a = await signIn(browser, lead);
  const saved = async () => ((await (await api(`/rest/v1/expenses?select=vendor,amount,category,description&project_id=eq.${job.id}`)).json()) as unknown[]) ?? [];
  try {
    const page = a.page;
    // The reading itself has its own tests (read-receipt.test.ts); here it answers when we say so.
    let answer = () => {};
    const held = new Promise<void>((r) => (answer = r));
    const photosSent: number[] = [];
    await a.c.route("**/api/expenses/read", async (route) => {
      photosSent.push((route.request().postDataJSON() as { photos: string[] }).photos.length);
      await held;
      await route.fulfill({ json: { reading: { vendor: "Harbor Freight", amount: "38.50", category: "tools", description: "socket set" } } });
    });
    await page.goto(`/jobs/${job.id}`);
    await expect(card(page)).toHaveAttribute("data-ready", "true");
    await card(page).getByRole("button", { name: "Add receipt" }).click();
    const form = card(page).getByRole("form", { name: "Add receipt" });
    await form.getByTestId("receipt-input").setInputFiles([shot("1.png"), shot("2.png")]);
    await expect(form.getByRole("status")).toContainText("Reading the receipt");
    await form.getByLabel("What was it?").fill("sockets for the grinder");
    answer();
    await expect(form.getByRole("status")).toContainText("Check every field before you save.");
    await expect(form.getByLabel("Vendor")).toHaveValue("Harbor Freight");
    await expect(form.getByLabel("Amount")).toHaveValue("38.50");
    await expect(form.getByLabel("Category")).toHaveValue("tools");
    await expect(form.getByLabel("What was it?")).toHaveValue("sockets for the grinder");
    expect(photosSent).toEqual([2]);
    expect(await saved()).toEqual([]);

    await form.getByLabel("Amount").fill("38.55"); // the person corrects it
    await form.getByRole("button", { name: "Save receipt" }).click();
    await expect(card(page).getByRole("status")).toHaveText("Receipt saved.", { timeout: 20_000 });
    expect(await saved()).toEqual([{ vendor: "Harbor Freight", amount: 38.55, category: "tools", description: "sockets for the grinder" }]);
  } finally {
    await a.c.close();
    await removeReceiptFiles(job.id);
    await deleteTestProject(job.id);
  }
});
