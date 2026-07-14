import { test, expect } from "@playwright/test";
import path from "path";
import fs from "fs";
import os from "os";

// These tests run with the session established by auth.setup.ts (see the `setup`
// project in playwright.config.ts). The upload wizard is behind the proxy.ts auth
// guard and step 1 makes a real authenticated createVideo() call, so there is no way
// to exercise this flow logged out.

// A real MP4 header — the backend validates magic bytes on chunk 0, so a file of
// arbitrary junk is rejected at upload time.
function createTempVideoFile(): string {
  const tmpPath = path.join(os.tmpdir(), `vod-e2e-${Date.now()}.mp4`);
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, // box size + 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00, // 'isom' + minor version
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, // compatible brands
    0x61, 0x76, 0x63, 0x31, 0x6d, 0x70, 0x34, 0x31,
  ]);
  fs.writeFileSync(tmpPath, Buffer.concat([ftyp, Buffer.alloc(1024)]));
  return tmpPath;
}

test.describe("Upload flow — step 1: video details", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/upload/details");
  });

  test("renders both wizard steps", async ({ page }) => {
    // "Video Details" appears twice (stepper label + heading), so scope to the heading.
    await expect(page.getByRole("heading", { name: /video details/i })).toBeVisible();
    await expect(page.getByText(/select file/i)).toBeVisible();
  });

  // Title is the only required field — course/department/language were dropped.
  test("requires a title and nothing else", async ({ page }) => {
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText(/title is required/i)).toBeVisible();
    await expect(page).toHaveURL(/\/upload\/details/);
  });

  test("creates the video and advances to step 2 when a title is given", async ({ page }) => {
    await page.getByPlaceholder(/introduction to algorithms/i).fill("E2E Lecture");
    await page.getByRole("button", { name: "Next", exact: true }).click();

    await expect(page).toHaveURL(/\/upload\/file/);
    // Step 1 persists the created video's id/title for step 2 to pick up.
    const pending = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("vod_pending_video") ?? "null")
    );
    expect(pending).toMatchObject({ title: "E2E Lecture" });
    expect(pending.id).toBeTruthy();
  });
});

test.describe("Upload flow — step 2: file selection", () => {
  test("redirects back to step 1 when no video is pending", async ({ page }) => {
    await page.goto("/upload/file");
    await expect(page).toHaveURL(/\/upload\/details/);
  });

  test("enables the upload button only once a file is chosen", async ({ page }) => {
    await page.goto("/upload/details");
    await page.getByPlaceholder(/introduction to algorithms/i).fill("E2E Lecture");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/upload\/file/);

    const uploadBtn = page.getByRole("button", { name: /^upload video$/i });
    await expect(uploadBtn).toBeDisabled();

    const tmpFile = createTempVideoFile();
    try {
      await page.locator('input[accept*="video"]').setInputFiles(tmpFile);
      await expect(uploadBtn).toBeEnabled();
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  test("rejects a non-video file", async ({ page }) => {
    await page.goto("/upload/details");
    await page.getByPlaceholder(/introduction to algorithms/i).fill("E2E Lecture");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/upload\/file/);

    const badFile = path.join(os.tmpdir(), `vod-e2e-${Date.now()}.txt`);
    fs.writeFileSync(badFile, "not a video");
    try {
      await page.locator('input[accept*="video"]').setInputFiles(badFile);
      await expect(page.getByText(/is not allowed\. Use MP4, MOV, MKV, or WebM/i)).toBeVisible();
    } finally {
      fs.unlinkSync(badFile);
    }
  });
});

test.describe("Full upload journey", () => {
  test("dashboard → details → file → chunked upload → ready", async ({ page }) => {
    await page.goto("/dashboard");
    // "Upload Video" is both a sidebar nav item and the page's CTA — scope to <main>
    // so this targets the dashboard's own button.
    await page.getByRole("main").getByRole("link", { name: /upload video/i }).click();
    await expect(page).toHaveURL(/\/upload\/details/);

    await page.getByPlaceholder(/introduction to algorithms/i).fill("Thermodynamics Lecture 5");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/upload\/file/);

    const tmpFile = createTempVideoFile();
    try {
      await page.locator('input[accept*="video"]').setInputFiles(tmpFile);
      await page.getByRole("button", { name: /^upload video$/i }).click();

      // Chunks upload, the backend assembles, then the client polls for status:ready.
      await expect(page.getByText(/your video is ready/i)).toBeVisible({ timeout: 30_000 });
    } finally {
      fs.unlinkSync(tmpFile);
    }

    // The wizard clears its state once the video is ready.
    const pending = await page.evaluate(() => sessionStorage.getItem("vod_pending_video"));
    expect(pending).toBeNull();
  });
});
