import { expect, test, type Page } from "@playwright/test";

import { skipOnboarding } from "./session";

test.use({ viewport: { width: 390, height: 844 } });

test("phone nav collapses and the catalog table scrolls in its own frame", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `phone-${crypto.randomUUID()}@example.com`;
  await signUp(page, email);
  await page.getByLabel("Company name").fill("Phone Paving");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await skipOnboarding(page);

  const menu = page.getByRole("button", { name: "Menu" });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("link", { name: "Catalog", exact: true })).toBeHidden();

  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const catalog = page.getByRole("link", { name: "Catalog", exact: true });
  await expect(catalog).toBeVisible();
  await expect(page.getByRole("link", { name: "Office" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(catalog).toBeHidden();

  await menu.click();
  await catalog.click();
  await expect(page.getByRole("heading", { name: "Catalog" })).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Load starter pack" }).click();
  const name = page.getByLabel("Name for Container shrub");
  await expect(name).toBeVisible();
  await expect(name).toHaveValue("Container shrub");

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

async function signUp(page: Page, email: string) {
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
  await page.getByLabel("Name").fill("Pat Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Create workspace" })).toBeVisible();
}
