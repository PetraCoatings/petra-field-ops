import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { RoleUser } from "./role-users";
import { claimTotp, oneSignInAtATime } from "./totp";

// Supabase accepts only about 30 authenticator-code checks per few minutes
// from one address (a guard against guessing codes). The test admin signs in
// many times per run, so each test worker enters the code once and then reuses
// that two-step session's cookies, like a browser that stays signed in.
const twoStepCookies = new Map<string, Awaited<ReturnType<BrowserContext["cookies"]>>>();

/** Signs in through the sign-in page; office admins also enter their authenticator code. */
export async function signInAs(page: Page, u: Pick<RoleUser, "email" | "password" | "totpSecret">, opts: { fresh?: boolean } = {}): Promise<void> {
  const saved = u.totpSecret && !opts.fresh ? twoStepCookies.get(u.email) : undefined;
  if (saved) {
    await page.context().addCookies(saved);
    await page.goto("/");
    if (new URL(page.url()).pathname === "/") return;
    twoStepCookies.delete(u.email); // signed out since: sign in again
    await page.context().clearCookies();
  }
  const secret = u.totpSecret;
  if (!secret) return passwordOnly(page, u);
  // Other tests sign in as this admin too: take turns (see oneSignInAtATime).
  await oneSignInAtATime(secret, async () => {
    await passwordOnly(page, u);
    await expect(page).toHaveURL(/\/two-step$/);
    // Each code is claimed so no other test uses it (see claimTotp).
    await page.getByLabel("6-digit code").fill(await claimTotp(secret));
    await page.getByRole("button", { name: "Confirm" }).click();
    const error = page.locator('p[role="alert"]');
    const outcome = await Promise.race([
      page.waitForURL((url) => !url.pathname.startsWith("/two-step"), { timeout: 20_000 }).then(() => "ok"),
      error.first().waitFor({ timeout: 20_000 }).then(async () => (await error.first().textContent())?.trim() || "an error with no message"),
    ]);
    // Say why, so a failure points at its cause (wrong code, too many tries…).
    if (outcome !== "ok") throw new Error(`authenticator code not accepted: ${outcome}`);
  });
  const host = new URL(page.url()).hostname;
  twoStepCookies.set(u.email, (await page.context().cookies()).filter((c) => c.domain.replace(/^\./, "") === host && c.name.startsWith("sb-")));
}

async function passwordOnly(page: Page, u: Pick<RoleUser, "email" | "password">): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(u.email);
  await page.getByLabel("Password", { exact: true }).fill(u.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Signing in can take a few seconds when many tests run at once.
  const error = page.locator('form [role="alert"]');
  const outcome = await Promise.race([
    page.waitForURL((url) => url.pathname !== "/login", { timeout: 20_000 }).then(() => "ok", () => "no answer after 20 seconds"),
    error.first().waitFor({ timeout: 25_000 }).then(async () => (await error.first().textContent())?.trim() || "an error with no message", () => "no answer"),
  ]);
  // Say why, so a failure points at its cause (too many sign-ins, no connection…).
  if (outcome !== "ok") throw new Error(`could not sign in: ${outcome}`);
}
