import { expect, test, type Page } from "@playwright/test";

import { calibrationSheetPdf } from "./planset-pdf";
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
  await expect(page.getByText("Confirm the sheet scale before measuring.")).toBeVisible();

  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByText(/Confirmed/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeEnabled();

  await page.getByLabel("Not to scale").click();
  await expect(page.getByRole("button", { name: "Polygon" })).toBeDisabled();
  await expect(
    page.getByText("This sheet is marked not to scale. Measuring stays blocked."),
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
