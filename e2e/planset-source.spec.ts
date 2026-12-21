import { expect, test, type Page } from "@playwright/test";

import { namedSheetPdf } from "./planset-pdf";
import { skipOnboarding } from "./session";

const PASSWORD = "correct-horse-battery";

function email(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function uuidV7(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const ms = BigInt(Date.now());
  bytes[0] = Number((ms >> 40n) & 0xffn);
  bytes[1] = Number((ms >> 32n) & 0xffn);
  bytes[2] = Number((ms >> 24n) & 0xffn);
  bytes[3] = Number((ms >> 16n) & 0xffn);
  bytes[4] = Number((ms >> 8n) & 0xffn);
  bytes[5] = Number(ms & 0xffn);
  const sixth = bytes[6] ?? 0;
  const eighth = bytes[8] ?? 0;
  bytes[6] = (sixth & 0x0f) | 0x70;
  bytes[8] = (eighth & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function square(x: number, y: number) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [x, y],
        [x + 80, y],
        [x + 80, y + 60],
        [x, y + 60],
        [x, y],
      ],
    ],
  };
}

async function signUp(page: Page): Promise<void> {
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Source Owner");
  await page.getByLabel("Email").fill(email("source-owner"));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Company name").fill("Source Co");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await skipOnboarding(page);
}

async function call(page: Page, path: string, init?: { method?: string; body?: unknown }) {
  return page.evaluate(
    async ({ path: requestPath, init: request }) => {
      const me = (await fetch("/me", { credentials: "include" }).then((response) =>
        response.json(),
      )) as { active_workspace_id: string };
      const headers = new Headers();
      headers.set("x-workspace-id", me.active_workspace_id);
      if (request?.body !== undefined) {
        headers.set("content-type", "application/json");
      }
      const response = await fetch(requestPath, {
        method: request?.method ?? "GET",
        headers,
        body: request?.body === undefined ? undefined : JSON.stringify(request.body),
        credentials: "include",
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`${response.status} ${requestPath} ${text}`);
      }
      return text ? (JSON.parse(text) as unknown) : null;
    },
    { path, init },
  );
}

test("show source opens the sheet and highlights the line's markups", async ({ page }) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  page.on("request", (request) => {
    requests.push(request.url());
  });

  await signUp(page);
  await page.getByRole("link", { name: "Jobs" }).click();
  await page.getByRole("link", { name: "New job" }).click();
  await page.getByLabel("Site address").fill("100 Main St, Morganton, NC 28655");
  await page.getByRole("button", { name: "Look up address" }).click();
  await expect(page.getByText("Site: 100 Main St, Morganton, NC 28655")).toBeVisible();
  await page.getByLabel("Client name").fill("Source Homes");
  await page.getByRole("button", { name: "Create job" }).click();
  await expect(page.getByRole("heading", { name: "J-1001" })).toBeVisible();
  const jobId = page.url().match(/\/jobs\/([^/]+)/)?.[1];
  if (!jobId) {
    throw new Error("The job page did not include an id.");
  }

  await page.getByRole("tab", { name: "Takeoffs" }).click();
  await page.getByRole("button", { name: "Plan-set takeoff" }).click();
  await expect(page.getByRole("heading", { name: "Plan set" })).toBeVisible();
  const takeoffId = page.url().match(/takeoffs\/([^/?]+)/)?.[1];
  if (!takeoffId) {
    throw new Error("The takeoff page did not include an id.");
  }
  await page.getByLabel("Plan PDF").setInputFiles({
    name: "two-sheet.pdf",
    mimeType: "application/pdf",
    buffer: namedSheetPdf(["SHEET C-101", "SHEET C-102"]),
  });
  await expect(page.getByRole("button", { name: /Sheet C-101/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /Sheet C-102/ })).toBeVisible();
  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByText(/Confirmed/).first()).toBeVisible();
  await page.getByRole("button", { name: /Sheet C-102/ }).click();
  await page.getByRole("button", { name: "Confirm scale" }).click();
  await expect(page.getByRole("heading", { name: "Sheet C-102" })).toBeVisible();

  const item = (await call(page, "/takeoff-items", {
    method: "POST",
    body: { name: "Source bed", measure_kind: "area", default_unit: "ft2" },
  })) as { id: string };
  const listed = (await call(page, `/takeoffs/${takeoffId}/sheets`)) as {
    sheets: { id: string; name: string }[];
  };
  const first = listed.sheets.find((sheet) => sheet.name === "Sheet C-101");
  const second = listed.sheets.find((sheet) => sheet.name === "Sheet C-102");
  if (!first || !second) {
    throw new Error("The two sheets were not ready.");
  }
  const firstMarkup = uuidV7();
  const secondMarkup = uuidV7();
  await call(page, `/takeoffs/${takeoffId}/measurements`, {
    method: "PUT",
    body: {
      features: [
        {
          id: firstMarkup,
          takeoff_item_id: item.id,
          kind: "area",
          sheet_id: first.id,
          sheet_geom: square(72, 72),
        },
        {
          id: secondMarkup,
          takeoff_item_id: item.id,
          kind: "area",
          sheet_id: second.id,
          sheet_geom: square(120, 120),
        },
      ],
    },
  });
  const estimate = (await call(page, `/jobs/${jobId}/estimates`, {
    method: "POST",
    body: { from_takeoff_id: takeoffId },
  })) as { id: string };
  await page.goto(`/jobs/${jobId}/estimates/${estimate.id}`);
  await expect(page.getByRole("heading", { name: /E-1001/ })).toBeVisible();
  await page.getByRole("link", { name: "Show source" }).click();

  await expect(page.getByRole("heading", { name: "Sheet C-101" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cross-sheet totals" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Source sheets" })).toBeVisible();
  await expect(page.getByText("Sheet ready")).toBeVisible();
  await expect(page.locator("[data-highlighted='true']")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Source sheets" })
    .getByRole("button", { name: "Sheet C-102" })
    .click();
  await expect(page.getByRole("heading", { name: "Sheet C-102" })).toBeVisible();
  await expect(page.getByText("Sheet ready")).toBeVisible();
  await expect(page.locator("[data-highlighted='true']")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`sheet=${second.id}`));

  const foreign = requests.filter((url) => {
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      return false;
    }
    const parsed = new URL(url);
    return parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost";
  });
  expect(foreign).toEqual([]);
});
