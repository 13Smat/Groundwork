import { expect, test, type Page } from "@playwright/test";

import { archESetPdf, calibrationSheetPdf } from "./planset-pdf";
import { skipOnboarding } from "./session";

const PASSWORD = "correct-horse-battery";

function email(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

async function signUp(page: Page, name: string): Promise<void> {
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email(name.toLowerCase().replaceAll(" ", "-")));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create workspace" })).toBeVisible();
  await page.getByLabel("Company name").fill(`${name} Co`);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await skipOnboarding(page);
}

async function createJob(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Jobs" }).click();
  await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();
  await page.getByRole("link", { name: "New job" }).click();
  await page.getByLabel("Site address").fill("100 Main St, Morganton, NC 28655");
  await page.getByRole("button", { name: "Look up address" }).click();
  await expect(page.getByText("Site: 100 Main St, Morganton, NC 28655")).toBeVisible();
  await page.getByLabel("Client name").fill("Plan Homes");
  await page.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: "J-1001" })).toBeVisible();
}

test("plan-set measuring stays blocked until scale is confirmed and on NTS", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(request.url());
  });

  await signUp(page, "Plan Owner");
  await createJob(page);
  await page.getByRole("tab", { name: "Takeoffs" }).click();
  await expect(page.getByRole("heading", { name: "Takeoffs" })).toBeVisible();
  await page.getByRole("button", { name: "Plan-set takeoff" }).click();
  await expect(page.getByRole("heading", { name: "Plan set" })).toBeVisible();

  await page.getByLabel("Plan PDF").setInputFiles({
    name: "site-plan.pdf",
    mimeType: "application/pdf",
    buffer: calibrationSheetPdf(),
  });
  await expect(page.getByRole("button", { name: /Sheet C-101/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Sheet C-101" })).toBeVisible();
  await expect(page.getByText(/Unverified/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeDisabled();
  await expect(page.getByText("Confirm the sheet scale before measuring.").first()).toBeVisible();

  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByText(/Confirmed/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeEnabled();

  await page.getByLabel("Not to scale").click();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeDisabled();
  await expect(
    page.getByText("This sheet is marked not to scale. Measuring stays blocked.").first(),
  ).toBeVisible();
  await expect(page.getByText("NTS").first()).toBeVisible();

  const foreign = requests.filter((url) => {
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      return false;
    }
    const parsed = new URL(url);
    return parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost";
  });
  expect(foreign).toEqual([]);
});

test("draws a sheet polygon after scale is confirmed and honors Enter", async ({ page }) => {
  await signUp(page, "Draw Owner");
  await page.getByRole("link", { name: "Catalog" }).click();
  await page.getByRole("button", { name: "Load starter pack" }).click();
  await createJob(page);
  await page.getByRole("tab", { name: "Takeoffs" }).click();
  await page.getByRole("button", { name: "Plan-set takeoff" }).click();
  await page.getByLabel("Plan PDF").setInputFiles({
    name: "site-plan.pdf",
    mimeType: "application/pdf",
    buffer: calibrationSheetPdf(),
  });
  await expect(page.getByRole("heading", { name: "Sheet C-101" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByText("Sheet ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeEnabled();
  await page.getByRole("button", { name: "Polygon" }).click();
  const surface = page.getByLabel("Sheet drawing surface");
  const box = await surface.boundingBox();
  if (!box) {
    throw new Error("The sheet surface was not laid out.");
  }
  await surface.click({ position: { x: 40, y: 40 } });
  await page.keyboard.down("Shift");
  await surface.click({ position: { x: 140, y: 48 } });
  await page.keyboard.up("Shift");
  await surface.click({ position: { x: 140, y: 120 } });
  await surface.click({ position: { x: 40, y: 120 } });
  await page.keyboard.press("Enter");
  await expect(page.getByText(/area \d/)).toBeVisible();
  await page.getByRole("button", { name: "Save measurements" }).click();
  await page.getByRole("button", { name: "Sheet shortcuts" }).click();
  await expect(page.getByText(/Shift locks the next point to 45 degrees/)).toBeVisible();
});

test("records pan and zoom timings on a synthetic 80-page ARCH E set", async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, "Perf Owner");
  await createJob(page);
  await page.getByRole("tab", { name: "Takeoffs" }).click();
  await page.getByRole("button", { name: "Plan-set takeoff" }).click();
  await page.getByLabel("Plan PDF").setInputFiles({
    name: "arch-e.pdf",
    mimeType: "application/pdf",
    buffer: archESetPdf(),
  });
  await expect(page.getByRole("button", { name: "Sheet 1 Scale unset" })).toBeVisible({
    timeout: 180_000,
  });
  await page.getByLabel("Title-block preset").selectOption("1in=20ft");
  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByText("Sheet ready")).toBeVisible({ timeout: 60_000 });
  const surface = page.getByLabel("Sheet drawing surface");
  await expect(surface).toBeVisible();
  const samples: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    const started = Date.now();
    await surface.hover();
    await page.mouse.wheel(0, i % 2 === 0 ? -80 : 80);
    await page.keyboard.down("Space");
    await surface.hover();
    await page.mouse.down();
    await page.mouse.move(40 + i * 4, 40 + i * 3);
    await page.mouse.up();
    await page.keyboard.up("Space");
    samples.push(Date.now() - started);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)] ?? 0;
  const median = samples[Math.floor(samples.length / 2)] ?? 0;
  console.log(
    JSON.stringify({
      pages: 80,
      media: "ARCH E 2592x3456 pt",
      samples_ms: samples,
      median_ms: median,
      p95_ms: p95,
    }),
  );
  expect(p95).toBeLessThan(1500);
});
