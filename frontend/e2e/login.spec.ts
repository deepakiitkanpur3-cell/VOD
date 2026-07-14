import { test, expect } from "@playwright/test";

test.describe("Login page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
  });

  test("renders sign-in form elements", async ({ page }) => {
    // Heading is "Welcome back" (the /sign in/ text is only on the button and description)
    await expect(page.getByRole("heading", { name: /welcome back/i })).toBeVisible();
    await expect(page.getByLabel(/email address/i)).toBeVisible();
    await expect(page.getByLabel(/^password/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
  });

  test("shows error alert when submitted with empty fields", async ({ page }) => {
    await page.getByRole("button", { name: /sign in/i }).click();
    // F-01: exclude Next.js route announcer (#__next-route-announcer__) which also has role="alert"
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText(/please enter both/i);
  });

  test("toggles password visibility", async ({ page }) => {
    const passwordInput = page.getByLabel(/^password/i);
    await expect(passwordInput).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: /show password/i }).click();
    await expect(passwordInput).toHaveAttribute("type", "text");
  });

  test("root / redirects to /login", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });
});
