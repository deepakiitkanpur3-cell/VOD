import { test, expect } from "@playwright/test";
import path from "path";
import fs from "fs";
import os from "os";

// Creates a real MP4 file that the file input will accept
function createTempVideoFile(): string {
  const tmpPath = path.join(os.tmpdir(), "test-lecture.mp4");
  // Minimal valid-looking byte sequence (not actually playable, but has correct extension and MIME)
  fs.writeFileSync(tmpPath, Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]));
  return tmpPath;
}

test.describe("Upload flow — Step 1: Video Details", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/upload/details");
  });

  test("renders step indicator with Step 1 active", async ({ page }) => {
    await expect(page.getByText("Video Details")).toBeVisible();
    await expect(page.getByText("Select File")).toBeVisible();
  });

  test("shows validation errors on empty submit", async ({ page }) => {
    await page.getByRole("button", { name: /next/i }).click();
    await expect(page.getByText(/title is required/i)).toBeVisible();
    await expect(page.getByText(/course code is required/i)).toBeVisible();
    await expect(page.getByText(/department is required/i)).toBeVisible();
  });

  test("navigates to /upload/file after valid form submission", async ({ page }) => {
    await page.getByPlaceholder(/introduction to algorithms/i).fill("Algo Lecture 1");
    await page.getByPlaceholder(/cs101/i).fill("CS101");
    await page.getByPlaceholder(/computer science/i).fill("Computer Science");
    await page.getByRole("button", { name: /next/i }).click();
    await expect(page).toHaveURL(/\/upload\/file/);
  });
});

test.describe("Upload flow — Step 2: File selection", () => {
  test.beforeEach(async ({ page }) => {
    // Pre-seed sessionStorage so we skip Step 1
    await page.goto("/upload/details");
    await page.evaluate(() => {
      sessionStorage.setItem(
        "vod_upload_details",
        JSON.stringify({
          title: "Algo Lecture 1",
          course: "CS101",
          department: "Computer Science",
          description: "",
          language: "English",
        })
      );
    });
    await page.goto("/upload/file");
  });

  test("shows the video details summary", async ({ page }) => {
    await expect(page.getByText("Algo Lecture 1")).toBeVisible();
    await expect(page.getByText(/cs101/i)).toBeVisible();
  });

  test("OK button is disabled before a file is chosen", async ({ page }) => {
    await expect(page.getByRole("button", { name: /ok/i })).toBeDisabled();
  });

  test("enables OK button after a valid video file is selected", async ({ page }) => {
    const tmpFile = createTempVideoFile();
    const input = page.locator('input[type="file"]');
    await input.setInputFiles(tmpFile);
    await expect(page.getByRole("button", { name: /ok/i })).not.toBeDisabled();
    fs.unlinkSync(tmpFile);
  });

  test("redirects to /upload/details when sessionStorage is empty", async ({ page }) => {
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/upload/file");
    await expect(page).toHaveURL(/\/upload\/details/);
  });
});

test.describe("Full upload journey", () => {
  test("completes login → dashboard → details → file → success", async ({ page }) => {
    // 1. Start at login
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();

    // 2. Navigate to dashboard (bypassing real auth for now)
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: /admin dashboard/i })).toBeVisible();

    // 3. Click Upload Video
    await page.getByRole("link", { name: /upload video/i }).click();
    await expect(page).toHaveURL(/\/upload\/details/);

    // 4. Fill in details and click Next
    await page.getByPlaceholder(/introduction to algorithms/i).fill("Thermodynamics Lecture 5");
    await page.getByPlaceholder(/cs101/i).fill("ME301");
    await page.getByPlaceholder(/computer science/i).fill("Mechanical Engineering");
    await page.getByRole("button", { name: /next/i }).click();
    await expect(page).toHaveURL(/\/upload\/file/);

    // 5. Select a file
    const tmpFile = createTempVideoFile();
    await page.locator('input[type="file"]').setInputFiles(tmpFile);
    await expect(page.getByRole("button", { name: /ok/i })).not.toBeDisabled();

    // 6. Click OK and verify success state
    await page.getByRole("button", { name: /ok/i }).click();
    await expect(page.getByText(/video saved successfully/i)).toBeVisible({ timeout: 10000 });

    fs.unlinkSync(tmpFile);
  });
});
