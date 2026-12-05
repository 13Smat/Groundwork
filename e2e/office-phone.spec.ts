import { expect, test } from "@playwright/test";

import { skipOnboarding } from "./session";

const PASSWORD = "correct-horse-battery";

test.use({ viewport: { width: 390, height: 844 } });

test("phone nav collapses and the catalog table scrolls in its own frame", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Phone Owner");
  await page.getByLabel("Email").fill(`phone-${crypto.randomUUID()}@example.com`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create workspace" })).toBeVisible();
  await page.getByLabel("Company name").fill("Phone Paving");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await skipOnboarding(page);

  const menu = page.getByRole("button", { name: "Menu", includeHidden: true });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("link", { name: "Catalog", exact: true })).toBeHidden();

  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: "Catalog", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Office" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(page.getByRole("link", { name: "Catalog", exact: true })).toBeHidden();

  await menu.click();
  await page.getByRole("link", { name: "Catalog", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Catalog" })).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "Load starter pack" }).click();
  await expect(page.getByLabel("Name for Container shrub")).toHaveValue("Container shrub");

  const layout = await page.evaluate(() => {
    const scroller = document.querySelector("[data-catalog-scroll]");
    const named = Array.from(document.querySelectorAll("input")).find(
      (input) => input instanceof HTMLInputElement && input.value === "Container shrub",
    );
    return {
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
      scrollWidth: scroller?.scrollWidth ?? 0,
      clientWidth: scroller?.clientWidth ?? 0,
      nameScroll: named?.scrollWidth ?? 0,
      nameClient: named?.clientWidth ?? 0,
    };
  });
  expect(layout.page).toBeLessThanOrEqual(layout.viewport + 1);
  expect(layout.scrollWidth).toBeGreaterThan(layout.clientWidth);
  expect(layout.nameScroll).toBeLessThanOrEqual(layout.nameClient + 1);
});
