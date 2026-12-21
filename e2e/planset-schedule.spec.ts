import { expect, test, type Page } from "@playwright/test";

import { plantSchedulePdf } from "./planset-pdf";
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

test("a plant schedule stays a draft until the estimator accepts it", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(request.url());
  });

  await signUp(page, "Schedule Owner");
  await createJob(page);
  await page.getByRole("tab", { name: "Takeoffs" }).click();
  await expect(page.getByRole("heading", { name: "Takeoffs" })).toBeVisible();
  await page.getByRole("button", { name: "Plan-set takeoff" }).click();
  await expect(page.getByRole("heading", { name: "Plan set" })).toBeVisible();

  await page.getByLabel("Plan PDF").setInputFiles({
    name: "plant-schedule.pdf",
    mimeType: "application/pdf",
    buffer: plantSchedulePdf(),
  });
  await expect(page.getByRole("button", { name: /Sheet L-101/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Sheet ready")).toBeVisible({ timeout: 30_000 });
  const extracted = page.waitForResponse(
    (response) => response.url().includes("/schedules/extract") && response.ok(),
  );
  await page.getByRole("button", { name: "Extract schedules" }).click();
  await extracted;
  await expect(page.getByRole("button", { name: "12 White Oak" })).toBeVisible();
  await expect(page.getByRole("button", { name: "8 Red Maple" })).toBeVisible();
  await expect(page.getByRole("button", { name: "24 Boxwood" })).toBeVisible();
  await expect(page.getByText("Save measurements to see totals across every sheet.")).toBeVisible();

  await page.getByRole("button", { name: "12 White Oak" }).click();
  await expect(page.getByText("Source row highlighted on the sheet.")).toBeVisible();
  await expect(page.locator("[data-schedule-highlight='true']")).toBeVisible();

  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("rowheader", { name: "White Oak" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "12" })).toBeVisible();
  await expect(page.getByText("Save measurements to see totals across every sheet.")).toHaveCount(
    0,
  );

  const foreign = requests.filter((url) => {
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      return false;
    }
    const parsed = new URL(url);
    return parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost";
  });
  expect(foreign).toEqual([]);
});
