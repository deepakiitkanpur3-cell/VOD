import { test as setup, expect } from "@playwright/test";
import path from "path";

export const STORAGE_STATE = path.join(__dirname, ".auth/user.json");

const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;

// Logs in exactly once per run and saves the session for every other spec to reuse.
//
// This has to be a shared session, not a per-test login: /api/auth/login is rate
// limited to 3 attempts/hour per IP (auth.ts) and that counter now lives in Redis, so
// it survives restarts. A suite that logged in per test would lock itself out on the
// fourth test and stay locked out for an hour.
setup("authenticate", async ({ page }) => {
  setup.skip(
    !EMAIL || !PASSWORD,
    "Set E2E_EMAIL and E2E_PASSWORD to run the authenticated e2e specs."
  );

  await page.goto("/login");
  await page.getByLabel(/email address/i).fill(EMAIL!);
  await page.getByLabel(/^password/i).fill(PASSWORD!);

  // The math CAPTCHA is a client-side bot deterrent — the challenge is rendered into
  // the DOM and the answer is checked in the browser, so solving it here is just
  // reading the page, not defeating a server-side control.
  const question = await page.getByTestId("captcha-question").textContent();
  await page.getByLabel(/verification/i).fill(String(solve(question ?? "")));

  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  await page.context().storageState({ path: STORAGE_STATE });
});

function solve(question: string): number {
  const m = /(\d+)\s*([+\-×])\s*(\d+)/.exec(question);
  if (!m) throw new Error(`Could not parse captcha challenge: "${question}"`);
  const [, a, op, b] = m;
  const x = Number(a);
  const y = Number(b);
  if (op === "+") return x + y;
  if (op === "-") return x - y;
  return x * y;
}
