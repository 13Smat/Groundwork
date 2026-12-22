import { NO_TEXT_LAYER, createId, presetScaleUnitsPerPt } from "@groundwork/shared";
import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Mailer } from "../src/auth/mail.js";
import { buildApp } from "../src/app.js";
import { readAppDatabaseUrl, readAuthDatabaseUrl, readDatabaseUrl } from "../src/config.js";
import { createDb, createPool } from "../src/db/client.js";
import type { Database } from "../src/db/types.js";
import { migrate } from "../src/db/migrate.js";
import { withWorkspaceContext } from "../src/db/workspace.js";
import {
  ambiguousSchedulePdf,
  plantSchedulePdf,
  rasterSheetPdf,
} from "../src/planset/pdf-fixture.js";
import { performPlansetProcess, readPlanGlyphs } from "../src/planset/process.js";
import { replaceScheduleDrafts } from "../src/planset/schedule.js";

const PASSWORD = "correct-horse-battery";
const BROWSER = { origin: "http://127.0.0.1:5173", host: "127.0.0.1:5173" };

type Session = { cookie: string };

let app: FastifyInstance | undefined;
let admin: pg.Pool | undefined;
let pools: pg.Pool[] = [];
let owner: Session;
let workspaceId: string;

const mailer: Mailer = {
  async send() {
    return undefined;
  },
};

beforeAll(async () => {
  await migrate("up");
  admin = createPool(readDatabaseUrl());
  const appPool = createPool(readAppDatabaseUrl());
  const authPool = createPool(readAuthDatabaseUrl());
  pools = [appPool, authPool];
  app = await buildApp({
    logger: false,
    database: { app: appPool, auth: authPool },
    mailer,
  });
  owner = await signUp("Planset Owner");
  workspaceId = (await createWorkspace(owner.cookie, "Planset Co")).id;
});

afterAll(async () => {
  await app?.close();
  await Promise.all(pools.map((pool) => pool.end()));
  await admin?.end();
});

function requireApp(): FastifyInstance {
  if (!app) {
    throw new Error("The API is not running.");
  }
  return app;
}

function requireAdmin(): pg.Pool {
  if (!admin) {
    throw new Error("Admin pool is not connected.");
  }
  return admin;
}

function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers["set-cookie"];
  const parts = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const cookie = parts.map((part) => String(part).split(";")[0]).join("; ");
  if (!cookie) {
    throw new Error("The response did not set a session cookie.");
  }
  return cookie;
}

async function signUp(name: string): Promise<Session> {
  const email = `${createId()}@example.com`;
  const response = await requireApp().inject({
    method: "POST",
    url: "/auth/sign-up/email",
    headers: { ...BROWSER, "content-type": "application/json" },
    payload: { name, email, password: PASSWORD },
  });
  expect(response.statusCode, response.body).toBe(200);
  return { cookie: cookieFrom(response) };
}

async function createWorkspace(cookie: string, name: string): Promise<{ id: string }> {
  const response = await requireApp().inject({
    method: "POST",
    url: "/workspaces",
    headers: { ...BROWSER, cookie, "content-type": "application/json" },
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json();
}

function headers(cookie = owner.cookie, workspace = workspaceId): Record<string, string> {
  return {
    ...BROWSER,
    cookie,
    "x-workspace-id": workspace,
    "content-type": "application/json",
  };
}

async function createPlansetTakeoff(): Promise<string> {
  const job = await requireApp().inject({
    method: "POST",
    url: "/jobs",
    headers: headers(),
    payload: {
      name: "Plan lot",
      client: { name: "Ada", type: "residential" },
      address: "100 Main St, Morganton, NC 28655",
    },
  });
  expect(job.statusCode, job.body).toBe(201);
  const takeoff = await requireApp().inject({
    method: "POST",
    url: `/jobs/${job.json().id}/takeoffs`,
    headers: headers(),
    payload: { kind: "planset" },
  });
  expect(takeoff.statusCode, takeoff.body).toBe(201);
  return takeoff.json().id as string;
}

async function insertSheets(takeoffId: string, count: number): Promise<string[]> {
  const fileId = createId();
  await requireAdmin().query(
    `insert into file (id, workspace_id, storage_key, mime, status)
     values ($1, $2, $3, 'application/pdf', 'ready')`,
    [fileId, workspaceId, `workspaces/${workspaceId}/${fileId}`],
  );
  await requireAdmin().query(
    `update takeoff
     set planset_file_id = $1, planset_status = 'ready'
     where id = $2`,
    [fileId, takeoffId],
  );
  const ids: string[] = [];
  for (let page = 0; page < count; page += 1) {
    const id = createId();
    ids.push(id);
    await requireAdmin().query(
      `insert into planset_sheet (
         id, workspace_id, takeoff_id, file_id, page_index, name,
         width_pt, height_pt, page_kind, status, title_block_scale, title_block_scales
       ) values ($1, $2, $3, $4, $5, $6, 612, 792, 'vector', 'ready', $7, $8)`,
      [id, workspaceId, takeoffId, fileId, page, `Sheet ${page + 1}`, `1"=20'`, [`1"=20'`]],
    );
  }
  return ids;
}

describe("plan-set sheets", () => {
  it("starts a presigned PDF upload on a planset takeoff", async () => {
    const takeoffId = await createPlansetTakeoff();
    const started = await requireApp().inject({
      method: "POST",
      url: `/takeoffs/${takeoffId}/plansets`,
      headers: headers(),
      payload: { mime: "application/pdf", bytes: 1200 },
    });
    expect(started.statusCode, started.body).toBe(201);
    expect(started.json().upload.method).toBe("PUT");
    expect(started.json().upload.url).toMatch(/^http/);
    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/sheets`,
      headers: headers(),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().status).toBe("uploaded");
  });

  it("calibrates a 360 pt line as 100 ft and checks a second dimension", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const calibrated = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/calibrate`,
      headers: headers(),
      payload: { x1: 72, y1: 200, x2: 432, y2: 200, length: 100, unit: "ft" },
    });
    expect(calibrated.statusCode, calibrated.body).toBe(200);
    expect(calibrated.json().scale_state).toBe("confirmed");
    expect(calibrated.json().measuring_blocked).toBe(false);
    expect(calibrated.json().warnings).toContain("Check a second known dimension.");

    const checked = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/scale-check`,
      headers: headers(),
      payload: { x1: 72, y1: 280, x2: 432, y2: 280, length: 100, unit: "ft" },
    });
    expect(checked.statusCode, checked.body).toBe(200);
    expect(checked.json().warning).toBe(false);
    expect(Math.abs(checked.json().measured - 100) / 100).toBeLessThan(0.005);
    expect(Number(checked.json().scale_check_delta_pct)).toBeLessThan(0.5);

    const missed = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/scale-check`,
      headers: headers(),
      payload: { x1: 72, y1: 280, x2: 432, y2: 280, length: 110, unit: "ft" },
    });
    expect(missed.statusCode, missed.body).toBe(200);
    expect(missed.json().warning).toBe(true);
    expect(Number(missed.json().scale_check_delta_pct)).toBeGreaterThan(2);
    expect(missed.json().check_failed).toBe(true);
  });

  it("warns when calibration disagrees with the title block by more than 2%", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const calibrated = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/calibrate`,
      headers: headers(),
      payload: { x1: 72, y1: 200, x2: 432, y2: 200, length: 50, unit: "ft" },
    });
    expect(calibrated.statusCode, calibrated.body).toBe(200);
    expect(calibrated.json().half_size_warning).toBe(true);
    expect(calibrated.json().scale_source).toBe("calibration");
  });

  it("copies scale to selected sheets and leaves them unconfirmed", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sourceId, otherId, thirdId] = await insertSheets(takeoffId, 3);
    const preset = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sourceId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(preset.statusCode, preset.body).toBe(200);
    expect(preset.json().scale_state).toBe("confirmed");

    const applied = await requireApp().inject({
      method: "POST",
      url: `/takeoffs/${takeoffId}/sheets/apply-scale`,
      headers: headers(),
      payload: { source_sheet_id: sourceId, sheet_ids: [otherId, thirdId] },
    });
    expect(applied.statusCode, applied.body).toBe(200);
    const sheets = applied.json().sheets as Array<{
      id: string;
      scale_state: string;
      scale_source: string;
      scale_units_per_pt: string;
    }>;
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) {
      expect(sheet.scale_state).toBe("suggested");
      expect(sheet.scale_source).toBe("copied");
      expect(Number(sheet.scale_units_per_pt)).toBeCloseTo(presetScaleUnitsPerPt("1in=20ft"), 8);
    }

    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${otherId}`,
      headers: headers(),
      payload: { confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    expect(confirmed.json().scale_state).toBe("confirmed");
  });

  it("blocks measuring on an NTS sheet and asks before changing a confirmed scale", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const blocked = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=10ft" },
    });
    expect(blocked.statusCode, blocked.body).toBe(409);

    const nts = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { nts: true },
    });
    expect(nts.statusCode, nts.body).toBe(200);
    expect(nts.json().measuring_blocked).toBe(true);
    expect(nts.json().measuring_blocked_reason).toMatch(/not to scale/);
  });

  it("keeps scale writes read-only on a final takeoff", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sourceId, otherId] = await insertSheets(takeoffId, 2);
    const calibrated = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sourceId}/calibrate`,
      headers: headers(),
      payload: { x1: 72, y1: 200, x2: 432, y2: 200, length: 100, unit: "ft" },
    });
    expect(calibrated.statusCode, calibrated.body).toBe(200);

    const review = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "in_review" },
    });
    expect(review.statusCode, review.body).toBe(200);
    const final = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "final" },
    });
    expect(final.statusCode, final.body).toBe(200);

    const calibrate = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sourceId}/calibrate`,
      headers: headers(),
      payload: {
        x1: 72,
        y1: 200,
        x2: 432,
        y2: 200,
        length: 100,
        unit: "ft",
        confirm_recalc: true,
      },
    });
    expect(calibrate.statusCode, calibrate.body).toBe(409);
    expect(calibrate.json().detail).toMatch(/read-only/);

    const checked = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sourceId}/scale-check`,
      headers: headers(),
      payload: { x1: 72, y1: 280, x2: 432, y2: 280, length: 100, unit: "ft" },
    });
    expect(checked.statusCode, checked.body).toBe(409);
    expect(checked.json().detail).toMatch(/read-only/);

    const applied = await requireApp().inject({
      method: "POST",
      url: `/takeoffs/${takeoffId}/sheets/apply-scale`,
      headers: headers(),
      payload: { source_sheet_id: sourceId, sheet_ids: [otherId] },
    });
    expect(applied.statusCode, applied.body).toBe(409);
    expect(applied.json().detail).toMatch(/read-only/);

    const source = await requireApp().inject({
      method: "GET",
      url: `/sheets/${sourceId}`,
      headers: headers(),
    });
    expect(source.statusCode, source.body).toBe(200);
    expect(source.json().scale_state).toBe("confirmed");
    expect(source.json().scale_check_delta_pct).toBeNull();
    const other = await requireApp().inject({
      method: "GET",
      url: `/sheets/${otherId}`,
      headers: headers(),
    });
    expect(other.statusCode, other.body).toBe(200);
    expect(other.json().scale_state).toBe("unset");
  });

  it("stores a 5 in by 2 in rectangle as 4,000 ft² and subtracts a cutout", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const item = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Bed", measure_kind: "area", default_unit: "ft2" },
    });
    expect(item.statusCode, item.body).toBe(201);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const rectId = createId();
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: rectId,
            takeoff_item_id: item.json().id,
            kind: "area",
            sheet_id: sheetId,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [360, 0],
                  [360, 144],
                  [0, 144],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const rect = saved.json().features[0];
    expect(Number(rect.properties.display.ft2)).toBeCloseTo(4000, 0);

    const pt = 72 / 20;
    const cutId = createId();
    const cut = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: cutId,
            takeoff_item_id: item.json().id,
            kind: "area",
            sheet_id: sheetId,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [40 * pt, 0],
                  [40 * pt, 25 * pt],
                  [0, 25 * pt],
                  [0, 0],
                ],
                [
                  [10, 10],
                  [10 + 10 * pt, 10],
                  [10 + 10 * pt, 10 + 5 * pt],
                  [10, 10 + 5 * pt],
                  [10, 10],
                ],
              ],
            },
          },
        ],
      },
    });
    expect(cut.statusCode, cut.body).toBe(200);
    const bed = cut.json().features.find((feature: { id: string }) => feature.id === cutId);
    expect(Number(bed.properties.display.ft2)).toBeCloseTo(950, 0);

    const curveId = createId();
    const curved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: curveId,
            takeoff_item_id: item.json().id,
            kind: "area",
            sheet_id: sheetId,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [72, 0],
                  [72, 72],
                  [0, 72],
                  [0, 0],
                ],
              ],
            },
            sheet_curves: [{ ring: 0, segment: 1, kind: "quad", controls: [[108, 36]] }],
          },
        ],
      },
    });
    expect(curved.statusCode, curved.body).toBe(200);
    const curve = curved.json().features.find((feature: { id: string }) => feature.id === curveId);
    expect(curve.geometry.coordinates[0]).toHaveLength(5);
    expect(curve.properties.sheet_curves).toHaveLength(1);
    const straight = 72 * 72 * presetScaleUnitsPerPt("1in=20ft") ** 2;
    expect(Number(curve.properties.value_m2)).toBeGreaterThan(straight);
  });

  it("refuses sheet writes on unconfirmed, NTS, and final takeoffs", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const item = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Edge", measure_kind: "length", default_unit: "ft" },
    });
    expect(item.statusCode, item.body).toBe(201);
    const body = {
      features: [
        {
          id: createId(),
          takeoff_item_id: item.json().id,
          kind: "length",
          sheet_id: sheetId,
          sheet_geom: {
            type: "LineString",
            coordinates: [
              [0, 0],
              [72, 0],
            ],
          },
        },
      ],
    };
    const unconfirmed = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: body,
    });
    expect(unconfirmed.statusCode, unconfirmed.body).toBe(409);

    await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { nts: true },
    });
    const nts = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: { features: [{ ...body.features[0], id: createId() }] },
    });
    expect(nts.statusCode, nts.body).toBe(409);

    await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { nts: false },
    });
    await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "in_review" },
    });
    await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "final" },
    });
    const frozen = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: { features: [{ ...body.features[0], id: createId() }] },
    });
    expect(frozen.statusCode, frozen.body).toBe(409);
  });

  it("refuses a sheet from another workspace", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const other = await signUp("Other Planset");
    const otherWorkspace = (await createWorkspace(other.cookie, "Other Co")).id;
    const hidden = await requireApp().inject({
      method: "GET",
      url: `/sheets/${sheetId}`,
      headers: headers(other.cookie, otherWorkspace),
    });
    expect(hidden.statusCode, hidden.body).toBe(404);
  });

  it("recomputes stored area and length when the scale changes and keeps counts", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const area = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Recalc bed", measure_kind: "area", default_unit: "ft2" },
    });
    const length = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Recalc edge", measure_kind: "length", default_unit: "ft" },
    });
    const count = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Recalc inlet", measure_kind: "count", default_unit: "ea" },
    });
    expect(area.statusCode, area.body).toBe(201);
    expect(length.statusCode, length.body).toBe(201);
    expect(count.statusCode, count.body).toBe(201);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const areaId = createId();
    const lengthId = createId();
    const countId = createId();
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: areaId,
            takeoff_item_id: area.json().id,
            kind: "area",
            sheet_id: sheetId,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [360, 0],
                  [360, 144],
                  [0, 144],
                  [0, 0],
                ],
              ],
            },
          },
          {
            id: lengthId,
            takeoff_item_id: length.json().id,
            kind: "length",
            sheet_id: sheetId,
            sheet_geom: {
              type: "LineString",
              coordinates: [
                [0, 0],
                [72, 0],
              ],
            },
          },
          {
            id: countId,
            takeoff_item_id: count.json().id,
            kind: "count",
            count: 4,
            sheet_id: sheetId,
            sheet_geom: { type: "Point", coordinates: [36, 36] },
          },
        ],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const before = saved.json().features as Array<{
      id: string;
      properties: { value_m2: string | null; value_m: string | null; count: number | null };
    }>;
    const beforeArea = before.find((feature) => feature.id === areaId);
    const beforeLength = before.find((feature) => feature.id === lengthId);
    expect(before.find((feature) => feature.id === countId)?.properties.count).toBe(4);

    const rescaled = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=10ft", confirm: true, confirm_recalc: true },
    });
    expect(rescaled.statusCode, rescaled.body).toBe(200);
    expect(rescaled.json().recalc.after.count).toBe(4);

    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const after = listed.json().features as Array<{
      id: string;
      properties: { value_m2: string | null; value_m: string | null; count: number | null };
    }>;
    const afterArea = after.find((feature) => feature.id === areaId);
    const afterLength = after.find((feature) => feature.id === lengthId);
    const afterCount = after.find((feature) => feature.id === countId);
    expect(Number(afterArea?.properties.value_m2) * 4).toBeCloseTo(
      Number(beforeArea?.properties.value_m2),
      3,
    );
    expect(Number(afterLength?.properties.value_m) * 2).toBeCloseTo(
      Number(beforeLength?.properties.value_m),
      3,
    );
    expect(afterCount?.properties.count).toBe(4);
  });

  it("totals takeoff items across every sheet and hides the summary from another workspace", async () => {
    const takeoffId = await createPlansetTakeoff();
    const sheetIds = await insertSheets(takeoffId, 3);
    for (const sheetId of sheetIds) {
      const confirmed = await requireApp().inject({
        method: "PATCH",
        url: `/sheets/${sheetId}`,
        headers: headers(),
        payload: { preset: "1in=20ft", confirm: true },
      });
      expect(confirmed.statusCode, confirmed.body).toBe(200);
    }
    const area = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Cross area", measure_kind: "area", default_unit: "ft2" },
    });
    const length = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Cross length", measure_kind: "length", default_unit: "ft" },
    });
    const count = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Cross count", measure_kind: "count", default_unit: "ea" },
    });
    expect(area.statusCode, area.body).toBe(201);
    expect(length.statusCode, length.body).toBe(201);
    expect(count.statusCode, count.body).toBe(201);

    const areaIds = [createId(), createId(), createId()];
    const lengthIds = [createId(), createId(), createId()];
    const countIds = [createId(), createId(), createId()];
    const widths = [72, 144, 72];
    const heights = [72, 72, 36];
    const lengthPts = [72, 144, 36];
    const counts = [2, 1, 3];
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: sheetIds.flatMap((sheetId, index) => {
          const width = widths[index] ?? 72;
          const height = heights[index] ?? 72;
          const lengthPt = lengthPts[index] ?? 72;
          return [
            {
              id: areaIds[index],
              takeoff_item_id: area.json().id,
              kind: "area",
              sheet_id: sheetId,
              sheet_geom: {
                type: "Polygon",
                coordinates: [
                  [
                    [0, 0],
                    [width, 0],
                    [width, height],
                    [0, height],
                    [0, 0],
                  ],
                ],
              },
            },
            {
              id: lengthIds[index],
              takeoff_item_id: length.json().id,
              kind: "length",
              sheet_id: sheetId,
              sheet_geom: {
                type: "LineString",
                coordinates: [
                  [0, 0],
                  [lengthPt, 0],
                ],
              },
            },
            {
              id: countIds[index],
              takeoff_item_id: count.json().id,
              kind: "count",
              count: counts[index],
              sheet_id: sheetId,
              sheet_geom: { type: "Point", coordinates: [10, 10] },
            },
          ];
        }),
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);

    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    expect(summary.statusCode, summary.body).toBe(200);
    const items = summary.json().items as Array<{
      name: string;
      count: number | null;
      sheets: Array<{
        name: string;
        page_index: number;
        count: number | null;
        measurement_ids: string[];
        display: { sum_ft2: string | null; sum_ft: string | null };
      }>;
      display: { sum_ft2: string | null; sum_ft: string | null };
    }>;
    const pavement = items.find((item) => item.name === "Cross area");
    const curb = items.find((item) => item.name === "Cross length");
    const inlet = items.find((item) => item.name === "Cross count");
    expect(Number(pavement?.display.sum_ft2)).toBeCloseTo(1400, 0);
    const areaSheets = pavement?.sheets.map((sheet) => Number(sheet.display.sum_ft2)) ?? [];
    expect(areaSheets[0]).toBeCloseTo(400, 0);
    expect(areaSheets[1]).toBeCloseTo(800, 0);
    expect(areaSheets[2]).toBeCloseTo(200, 0);
    expect(pavement?.sheets.map((sheet) => sheet.name)).toEqual(["Sheet 1", "Sheet 2", "Sheet 3"]);
    expect(pavement?.sheets.map((sheet) => sheet.page_index)).toEqual([0, 1, 2]);
    expect(pavement?.sheets.map((sheet) => sheet.measurement_ids)).toEqual([
      [areaIds[0]].sort(),
      [areaIds[1]].sort(),
      [areaIds[2]].sort(),
    ]);
    expect(Number(curb?.display.sum_ft)).toBeCloseTo(70, 0);
    const lengthSheets = curb?.sheets.map((sheet) => Number(sheet.display.sum_ft)) ?? [];
    expect(lengthSheets[0]).toBeCloseTo(20, 0);
    expect(lengthSheets[1]).toBeCloseTo(40, 0);
    expect(lengthSheets[2]).toBeCloseTo(10, 0);
    expect(inlet?.count).toBe(6);
    expect(inlet?.sheets.map((sheet) => sheet.count)).toEqual([2, 1, 3]);
    expect(inlet?.sheets.map((sheet) => sheet.measurement_ids)).toEqual(countIds.map((id) => [id]));

    const other = await signUp("Summary Other");
    const otherWorkspace = (await createWorkspace(other.cookie, "Summary Other Co")).id;
    const hiddenSummary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(other.cookie, otherWorkspace),
    });
    expect(hiddenSummary.statusCode, hiddenSummary.body).toBe(404);
    const hiddenSource = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(other.cookie, otherWorkspace),
    });
    expect(hiddenSource.statusCode, hiddenSource.body).toBe(404);
  });

  it("keeps extracted plant rows out of the takeoff until they are accepted", async () => {
    const job = await requireApp().inject({
      method: "POST",
      url: "/jobs",
      headers: headers(),
      payload: {
        name: "Schedule lot",
        client: { name: "Ada", type: "residential" },
        address: "100 Main St, Morganton, NC 28655",
      },
    });
    expect(job.statusCode, job.body).toBe(201);
    const jobId = job.json().id as string;
    const created = await requireApp().inject({
      method: "POST",
      url: `/jobs/${jobId}/takeoffs`,
      headers: headers(),
      payload: { kind: "planset" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const takeoffId = created.json().id as string;
    const oak = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "White Oak", measure_kind: "count", default_unit: "ea" },
    });
    expect(oak.statusCode, oak.body).toBe(201);
    const maple = await requireApp().inject({
      method: "POST",
      url: "/catalog-items",
      headers: headers(),
      payload: {
        kind: "material",
        name: "Red Maple",
        unit: "ea",
        unit_cost_cents: 1000,
        unit_price_cents: 2500,
      },
    });
    expect(maple.statusCode, maple.body).toBe(201);
    await processPdf(takeoffId, plantSchedulePdf());

    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/schedules`,
      headers: headers(),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const sheet = listed.json().sheets[0];
    expect(sheet.outcome).toBe("extracted");
    expect(sheet.rows).toHaveLength(3);
    const whiteOak = sheet.rows.find(
      (row: { common_name: string | null }) => row.common_name === "White Oak",
    );
    const redMaple = sheet.rows.find(
      (row: { common_name: string | null }) => row.common_name === "Red Maple",
    );
    const boxwood = sheet.rows.find(
      (row: { common_name: string | null }) => row.common_name === "Boxwood",
    );
    expect(whiteOak).toMatchObject({
      quantity: "12.0000",
      botanical_name: "Quercus alba",
      symbol: "WO",
      size_label: "2.5 in cal",
      matched_takeoff_item_id: oak.json().id,
      ambiguous: false,
      status: "draft",
    });
    expect(whiteOak.bbox.x).toBeGreaterThan(60);
    expect(whiteOak.bbox.width).toBeGreaterThan(300);
    expect(redMaple).toMatchObject({
      quantity: "8.0000",
      matched_takeoff_item_id: null,
      matched_catalog_item_id: maple.json().id,
      proposed_name: "Red Maple",
    });
    expect(boxwood.matched_takeoff_item_id).toBeNull();
    expect(boxwood.matched_catalog_item_id).toBeNull();
    expect(await measurementCount(takeoffId)).toBe(0);
    const before = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    expect(before.json().items).toEqual([]);

    const acceptedOak = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${whiteOak.id}/accept`,
      headers: headers(),
      payload: {},
    });
    expect(acceptedOak.statusCode, acceptedOak.body).toBe(200);
    expect(acceptedOak.json().created_item).toBe(false);
    expect(acceptedOak.json().takeoff_item_id).toBe(oak.json().id);
    const acceptedMaple = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${redMaple.id}/accept`,
      headers: headers(),
      payload: { quantity: "8", proposed_name: "Red Maple" },
    });
    expect(acceptedMaple.statusCode, acceptedMaple.body).toBe(200);
    expect(acceptedMaple.json().created_item).toBe(true);
    expect(await measurementCount(takeoffId)).toBe(2);

    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    const items = summary.json().items as { name: string; count: number | null }[];
    expect(items.find((item) => item.name === "White Oak")?.count).toBe(12);
    expect(items.find((item) => item.name === "Red Maple")?.count).toBe(8);
    expect(items.find((item) => item.name === "Boxwood")).toBeUndefined();

    const estimate = await requireApp().inject({
      method: "POST",
      url: `/jobs/${jobId}/estimates`,
      headers: headers(),
      payload: { from_takeoff_id: takeoffId },
    });
    expect(estimate.statusCode, estimate.body).toBe(201);
    const lines = estimate.json().lines as { description: string; qty: string }[];
    expect(Number(lines.find((line) => line.description === "White Oak")?.qty)).toBe(12);
    expect(Number(lines.find((line) => line.description === "Red Maple")?.qty)).toBe(8);
    expect(lines.find((line) => line.description === "Boxwood")).toBeUndefined();

    const again = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${whiteOak.id}/accept`,
      headers: headers(),
      payload: {},
    });
    expect(again.statusCode).toBe(409);
  });

  it("reports no text layer for a raster sheet and flags an ambiguous table", async () => {
    const rasterId = await createPlansetTakeoff();
    await processPdf(rasterId, rasterSheetPdf());
    const raster = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${rasterId}/schedules`,
      headers: headers(),
    });
    expect(raster.statusCode, raster.body).toBe(200);
    expect(raster.json().sheets[0]).toMatchObject({
      outcome: "no_text_layer",
      message: NO_TEXT_LAYER,
      rows: [],
    });
    expect(await measurementCount(rasterId)).toBe(0);

    const ambiguousId = await createPlansetTakeoff();
    await processPdf(ambiguousId, ambiguousSchedulePdf());
    const ambiguous = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${ambiguousId}/schedules`,
      headers: headers(),
    });
    expect(ambiguous.json().sheets[0].outcome).toBe("needs_review");
    expect(ambiguous.json().sheets[0].message).toMatch(/ambiguous|review/);
    expect(ambiguous.json().sheets[0].rows).toEqual([]);
    expect(await measurementCount(ambiguousId)).toBe(0);
  });

  it("returns 409 on a final takeoff and hides drafts from another workspace", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/schedules`,
      headers: headers(),
    });
    const draftId = listed.json().sheets[0].rows[0].id as string;
    const review = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "in_review" },
    });
    expect(review.statusCode, review.body).toBe(200);
    const finalTakeoff = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "final" },
    });
    expect(finalTakeoff.statusCode, finalTakeoff.body).toBe(200);
    const accept = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${draftId}/accept`,
      headers: headers(),
      payload: {},
    });
    expect(accept.statusCode).toBe(409);
    expect(accept.json().detail).toMatch(/read-only/);
    const extract = await requireApp().inject({
      method: "POST",
      url: `/takeoffs/${takeoffId}/schedules/extract`,
      headers: headers(),
      payload: {},
    });
    expect(extract.statusCode).toBe(409);
    expect(extract.json().detail).toMatch(/read-only/);
    expect(await measurementCount(takeoffId)).toBe(0);

    const other = await signUp("Schedule Other");
    const otherWorkspace = (await createWorkspace(other.cookie, "Schedule Other Co")).id;
    const hidden = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/schedules`,
      headers: headers(other.cookie, otherWorkspace),
    });
    expect(hidden.statusCode).toBe(404);
    const hiddenAccept = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${draftId}/accept`,
      headers: headers(other.cookie, otherWorkspace),
      payload: {},
    });
    expect(hiddenAccept.statusCode).toBe(404);
  });

  it("accepts one schedule row when two requests accept it together", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/schedules`,
      headers: headers(),
    });
    const draftId = listed.json().sheets[0].rows[0].id as string;
    const [first, second] = await Promise.all([
      requireApp().inject({
        method: "POST",
        url: `/schedule-drafts/${draftId}/accept`,
        headers: headers(),
        payload: {},
      }),
      requireApp().inject({
        method: "POST",
        url: `/schedule-drafts/${draftId}/accept`,
        headers: headers(),
        payload: {},
      }),
    ]);
    expect([first.statusCode, second.statusCode].sort((left, right) => left - right)).toEqual([
      200, 409,
    ]);
    const conflict = [first, second].find((response) => response.statusCode === 409);
    expect(conflict?.json().detail).toMatch(/already accepted/);
    expect(await measurementCount(takeoffId)).toBe(1);
  });

  it("does not recreate an accepted row after the reviewer edits the name and quantity", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const before = await scheduleRows(takeoffId);
    const boxwood = before.find((row) => row.common_name === "Boxwood");
    expect(boxwood?.status).toBe("draft");
    const accepted = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${boxwood?.id}/accept`,
      headers: headers(),
      payload: { quantity: "5", proposed_name: "Edited Boxwood" },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    await reextractDrafts(takeoffId, plantSchedulePdf());
    const rows = await scheduleRows(takeoffId);
    expect(rows.filter((row) => row.common_name === "Boxwood" && row.status === "draft")).toEqual(
      [],
    );
    expect(rows.filter((row) => row.status === "accepted")).toEqual([
      expect.objectContaining({
        proposed_name: "Edited Boxwood",
        quantity: "5.0000",
        common_name: "Boxwood",
      }),
    ]);
    expect(rows.filter((row) => row.status === "draft")).toHaveLength(2);
    expect(await measurementCount(takeoffId)).toBe(1);
    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    const items = summary.json().items as { name: string; count: number | null }[];
    expect(items.find((item) => item.name === "Edited Boxwood")?.count).toBe(5);
  });

  it("keeps a dismissed schedule row dismissed when the sheet is extracted again", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const before = await scheduleRows(takeoffId);
    const boxwood = before.find((row) => row.common_name === "Boxwood");
    const dismissed = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${boxwood?.id}/dismiss`,
      headers: headers(),
      payload: {},
    });
    expect(dismissed.statusCode, dismissed.body).toBe(200);
    await reextractDrafts(takeoffId, plantSchedulePdf());
    const rows = await scheduleRows(takeoffId);
    expect(rows.find((row) => row.common_name === "Boxwood")).toBeUndefined();
    expect(rows.filter((row) => row.status === "draft")).toHaveLength(2);
    const stored = await requireAdmin().query<{ status: string; n: number }>(
      `select status, count(*)::int as n
       from schedule_draft
       where takeoff_id = $1 and common_name = 'Boxwood'
       group by status`,
      [takeoffId],
    );
    expect(stored.rows).toEqual([{ status: "dismissed", n: 1 }]);
    expect(await measurementCount(takeoffId)).toBe(0);
  });

  it("does not duplicate accepted schedule counts when the plan set is reprocessed", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const before = await scheduleRows(takeoffId);
    const boxwood = before.find((row) => row.common_name === "Boxwood");
    const accepted = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${boxwood?.id}/accept`,
      headers: headers(),
      payload: { quantity: "9", proposed_name: "Reprocess Boxwood" },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    await processPdf(takeoffId, plantSchedulePdf());
    const rows = await scheduleRows(takeoffId);
    expect(rows.filter((row) => row.status === "accepted")).toEqual([
      expect.objectContaining({
        proposed_name: "Reprocess Boxwood",
        quantity: "9.0000",
        common_name: "Boxwood",
      }),
    ]);
    expect(rows.filter((row) => row.common_name === "Boxwood" && row.status === "draft")).toEqual(
      [],
    );
    expect(await measurementCount(takeoffId)).toBe(1);
    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    const items = summary.json().items as { name: string; count: number | null }[];
    expect(items.find((item) => item.name === "Reprocess Boxwood")?.count).toBe(9);
  });

  it("copies accepted schedule rows onto a reopened takeoff and does not count them again", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, plantSchedulePdf());
    const before = await scheduleRows(takeoffId);
    const boxwood = before.find((row) => row.common_name === "Boxwood");
    const accepted = await requireApp().inject({
      method: "POST",
      url: `/schedule-drafts/${boxwood?.id}/accept`,
      headers: headers(),
      payload: { quantity: "4", proposed_name: "Reopened Boxwood" },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const review = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "in_review" },
    });
    expect(review.statusCode, review.body).toBe(200);
    const finalTakeoff = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "final" },
    });
    expect(finalTakeoff.statusCode, finalTakeoff.body).toBe(200);
    const cloned = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "draft" },
    });
    expect(cloned.statusCode, cloned.body).toBe(200);
    const clonedId = cloned.json().id as string;
    expect(clonedId).not.toBe(takeoffId);
    const copied = await scheduleRows(clonedId);
    expect(copied.filter((row) => row.status === "accepted")).toEqual([
      expect.objectContaining({
        proposed_name: "Reopened Boxwood",
        quantity: "4.0000",
        common_name: "Boxwood",
      }),
    ]);
    expect(await measurementCount(clonedId)).toBe(1);
    await reextractDrafts(clonedId, plantSchedulePdf());
    const rows = await scheduleRows(clonedId);
    expect(rows.filter((row) => row.status === "accepted")).toHaveLength(1);
    expect(rows.filter((row) => row.common_name === "Boxwood" && row.status === "draft")).toEqual(
      [],
    );
    expect(await measurementCount(clonedId)).toBe(1);
    expect(await measurementCount(takeoffId)).toBe(1);
    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${clonedId}/summary`,
      headers: headers(),
    });
    const items = summary.json().items as { name: string; count: number | null }[];
    expect(items.find((item) => item.name === "Reopened Boxwood")?.count).toBe(4);
  });
});

async function processPdf(takeoffId: string, pdf: Buffer): Promise<void> {
  const started = await requireApp().inject({
    method: "POST",
    url: `/takeoffs/${takeoffId}/plansets`,
    headers: headers(),
    payload: { mime: "application/pdf", bytes: pdf.byteLength },
  });
  expect(started.statusCode, started.body).toBe(201);
  const member = await requireAdmin().query<{ id: string }>(
    "select id::text as id from member where workspace_id = $1 limit 1",
    [workspaceId],
  );
  const actorMemberId = member.rows[0]?.id;
  if (!actorMemberId) {
    throw new Error("The workspace has no member.");
  }
  const pool = createPool(readAppDatabaseUrl());
  const db: Kysely<Database> = createDb(pool);
  try {
    await performPlansetProcess(
      db,
      {
        workspaceId,
        takeoffId,
        fileId: started.json().file_id as string,
        actorMemberId,
      },
      {
        readPdf: async () => pdf,
        writeThumb: async () => undefined,
      },
    );
  } finally {
    await pool.end();
  }
}

type ScheduleRowView = {
  id: string;
  status: string;
  common_name: string | null;
  proposed_name: string | null;
  quantity: string | null;
};

async function scheduleRows(takeoffId: string): Promise<ScheduleRowView[]> {
  const listed = await requireApp().inject({
    method: "GET",
    url: `/takeoffs/${takeoffId}/schedules`,
    headers: headers(),
  });
  expect(listed.statusCode, listed.body).toBe(200);
  return listed.json().sheets[0].rows as ScheduleRowView[];
}

async function reextractDrafts(takeoffId: string, pdf: Buffer): Promise<void> {
  const pages = await readPlanGlyphs(pdf);
  const sheets = await requireAdmin().query<{ id: string; page_index: number }>(
    "select id::text as id, page_index from planset_sheet where takeoff_id = $1 order by page_index",
    [takeoffId],
  );
  const member = await requireAdmin().query<{ id: string }>(
    "select id::text as id from member where workspace_id = $1 limit 1",
    [workspaceId],
  );
  const actorId = member.rows[0]?.id;
  if (!actorId) {
    throw new Error("The workspace has no member.");
  }
  const pool = createPool(readAppDatabaseUrl());
  const db: Kysely<Database> = createDb(pool);
  try {
    await withWorkspaceContext(db, workspaceId, (trx) =>
      replaceScheduleDrafts(trx, {
        workspaceId,
        takeoffId,
        actorId,
        sheets: sheets.rows.map((sheet) => ({
          id: sheet.id,
          pageIndex: sheet.page_index,
          glyphs: pages.find((page) => page.pageIndex === sheet.page_index)?.glyphs ?? null,
        })),
      }),
    );
  } finally {
    await pool.end();
  }
}

describe("scale regions, depth, and measurement export", () => {
  it("measures inside a scale region with that region's scale and lists every region", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const item = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Region bed", measure_kind: "area", default_unit: "ft2" },
    });
    expect(item.statusCode, item.body).toBe(201);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);

    const small = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
      payload: { name: "Untitled region", min_x: 100, min_y: 20, max_x: 300, max_y: 120 },
    });
    expect(small.statusCode, small.body).toBe(201);
    const large = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
      payload: { name: "Site", min_x: 0, min_y: 0, max_x: 500, max_y: 400 },
    });
    expect(large.statusCode, large.body).toBe(201);
    const smallScale = await requireApp().inject({
      method: "PATCH",
      url: `/viewports/${small.json().id}`,
      headers: headers(),
      payload: { preset: "1in=10ft", confirm: true },
    });
    expect(smallScale.statusCode, smallScale.body).toBe(200);
    const largeScale = await requireApp().inject({
      method: "PATCH",
      url: `/viewports/${large.json().id}`,
      headers: headers(),
      payload: { preset: "1in=40ft", confirm: true },
    });
    expect(largeScale.statusCode, largeScale.body).toBe(200);

    const box = (id: string, x: number, y: number) => ({
      id,
      takeoff_item_id: item.json().id,
      kind: "area",
      sheet_id: sheetId,
      sheet_geom: {
        type: "Polygon",
        coordinates: [
          [
            [x, y],
            [x + 60, y],
            [x + 60, y + 60],
            [x, y + 60],
            [x, y],
          ],
        ],
      },
    });
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: createId(),
            takeoff_item_id: item.json().id,
            kind: "area",
            sheet_id: sheetId,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [360, 0],
                  [360, 144],
                  [0, 144],
                  [0, 0],
                ],
              ],
            },
          },
          box(createId(), 420, 320),
          box(createId(), 530, 510),
        ],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const features = saved.json().features as {
      properties: { display: { ft2: string }; viewport_id: string | null };
    }[];
    const feet = features.map((feature) => Number(feature.properties.display.ft2));
    expect(feet[0]).toBeCloseTo(1000, 0);
    expect(feet[1]).toBeCloseTo(1111, 0);
    expect(feet[2]).toBeCloseTo(278, 0);
    expect(features[0]?.properties.viewport_id).toBe(small.json().id);
    expect(features[1]?.properties.viewport_id).toBe(large.json().id);
    expect(features[2]?.properties.viewport_id).toBeNull();

    const listed = await requireApp().inject({
      method: "GET",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const names = (listed.json().viewports as { name: string }[]).map((region) => region.name);
    expect(names).toEqual(expect.arrayContaining(["Untitled region", "Site"]));
    expect(names).toHaveLength(2);

    const removed = await requireApp().inject({
      method: "DELETE",
      url: `/viewports/${small.json().id}`,
      headers: headers(),
      payload: {},
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const after = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
    });
    const inside = (after.json().features as { properties: { display: { ft2: string } } }[]).find(
      (feature) => Number(feature.properties.display.ft2) > 10000,
    );
    expect(Number(inside?.properties.display.ft2)).toBeCloseTo(16000, 0);
  });

  it("copies scale regions and depth onto a reopened takeoff and exports matching totals", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const area = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Export bed", measure_kind: "area", default_unit: "ft2" },
    });
    const count = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Export trees", measure_kind: "count", default_unit: "ea" },
    });
    expect(area.statusCode, area.body).toBe(201);
    expect(count.statusCode, count.body).toBe(201);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const region = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
      payload: { name: "Detail", min_x: 0, min_y: 0, max_x: 400, max_y: 200 },
    });
    expect(region.statusCode, region.body).toBe(201);
    const scaled = await requireApp().inject({
      method: "PATCH",
      url: `/viewports/${region.json().id}`,
      headers: headers(),
      payload: { preset: "1in=10ft", confirm: true },
    });
    expect(scaled.statusCode, scaled.body).toBe(200);
    const measurementId = createId();
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: measurementId,
            takeoff_item_id: area.json().id,
            kind: "area",
            sheet_id: sheetId,
            depth_override_in: 4,
            sheet_geom: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [360, 0],
                  [360, 144],
                  [0, 144],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().features[0].properties.depth_override_in).toBe("4.0000");
    await requireAdmin().query(
      `insert into measurement (
         id, workspace_id, takeoff_id, takeoff_item_id, kind, count, source
       ) values ($1, $2, $3, $4, 'count', 7, 'manual')`,
      [createId(), workspaceId, takeoffId, count.json().id],
    );

    const summary = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/summary`,
      headers: headers(),
    });
    expect(summary.statusCode, summary.body).toBe(200);
    const csv = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/export?format=csv`,
      headers: headers(),
    });
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    const totals = new Map<string, string>();
    for (const line of csv.body.split("\n").slice(1)) {
      const cells = line.split(",");
      if (cells[0] === "total") {
        totals.set(cells[1] ?? "", cells[7] ?? "");
      }
    }
    for (const item of summary.json().items as {
      takeoff_item_id: string;
      measure_kind: string;
      sum_m2: string | null;
      count: number | null;
    }[]) {
      const expected = item.measure_kind === "count" ? String(item.count) : (item.sum_m2 ?? "0");
      expect(totals.get(item.takeoff_item_id)).toBe(expected);
    }

    const review = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "in_review" },
    });
    expect(review.statusCode, review.body).toBe(200);
    const final = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "final" },
    });
    expect(final.statusCode, final.body).toBe(200);
    const blocked = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
      payload: { name: "Late", min_x: 0, min_y: 0, max_x: 10, max_y: 10 },
    });
    expect(blocked.statusCode, blocked.body).toBe(409);
    const depth = await requireApp().inject({
      method: "PATCH",
      url: `/measurements/${measurementId}`,
      headers: headers(),
      payload: { depth_override_in: 6 },
    });
    expect(depth.statusCode, depth.body).toBe(409);

    const reopened = await requireApp().inject({
      method: "PATCH",
      url: `/takeoffs/${takeoffId}`,
      headers: headers(),
      payload: { status: "draft" },
    });
    expect(reopened.statusCode, reopened.body).toBe(200);
    const nextId = reopened.json().id as string;
    expect(nextId).not.toBe(takeoffId);
    const copied = await requireAdmin().query<{
      viewport_id: string;
      depth_override_in: string;
      old_viewport: string;
    }>(
      `select m.viewport_id::text as viewport_id,
              m.depth_override_in::text as depth_override_in,
              src.viewport_id::text as old_viewport
       from measurement m
       join measurement src on src.id = $2
       where m.takeoff_id = $1 and m.kind = 'area'`,
      [nextId, measurementId],
    );
    expect(copied.rows[0]?.depth_override_in).toBe("4.0000");
    expect(copied.rows[0]?.viewport_id).toBeTruthy();
    expect(copied.rows[0]?.viewport_id).not.toBe(copied.rows[0]?.old_viewport);
  });

  it("returns 422 for a scanned sheet instead of a blank image", async () => {
    const takeoffId = await createPlansetTakeoff();
    await processPdf(takeoffId, rasterSheetPdf());
    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/sheets`,
      headers: headers(),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const sheet = listed.json().sheets[0] as { id: string; page_kind: string };
    expect(sheet.page_kind).toBe("raster");
    const exported = await requireApp().inject({
      method: "GET",
      url: `/sheets/${sheet.id}/export?format=png`,
      headers: headers(),
    });
    expect(exported.statusCode, exported.body).toBe(422);
    expect(exported.headers["content-type"]).toContain("application/problem+json");
    expect(exported.json().detail).toMatch(/office page/);
    expect(exported.body.startsWith("\x89PNG")).toBe(false);
  });

  it("recomputes a count inside a not-to-scale region", async () => {
    const takeoffId = await createPlansetTakeoff();
    const [sheetId] = await insertSheets(takeoffId, 1);
    const item = await requireApp().inject({
      method: "POST",
      url: "/takeoff-items",
      headers: headers(),
      payload: { name: "Trees", measure_kind: "count", default_unit: "ea" },
    });
    expect(item.statusCode, item.body).toBe(201);
    const confirmed = await requireApp().inject({
      method: "PATCH",
      url: `/sheets/${sheetId}`,
      headers: headers(),
      payload: { preset: "1in=20ft", confirm: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const region = await requireApp().inject({
      method: "POST",
      url: `/sheets/${sheetId}/viewports`,
      headers: headers(),
      payload: { name: "Detail", min_x: 0, min_y: 0, max_x: 200, max_y: 200 },
    });
    expect(region.statusCode, region.body).toBe(201);
    const scaled = await requireApp().inject({
      method: "PATCH",
      url: `/viewports/${region.json().id}`,
      headers: headers(),
      payload: { preset: "1in=10ft", confirm: true },
    });
    expect(scaled.statusCode, scaled.body).toBe(200);
    const countId = createId();
    const saved = await requireApp().inject({
      method: "PUT",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
      payload: {
        features: [
          {
            id: countId,
            takeoff_item_id: item.json().id,
            kind: "count",
            sheet_id: sheetId,
            sheet_geom: { type: "Point", coordinates: [40, 40] },
          },
        ],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const blocked = await requireApp().inject({
      method: "PATCH",
      url: `/viewports/${region.json().id}`,
      headers: headers(),
      payload: { nts: true, confirm_recalc: true },
    });
    expect(blocked.statusCode, blocked.body).toBe(200);
    const listed = await requireApp().inject({
      method: "GET",
      url: `/takeoffs/${takeoffId}/measurements`,
      headers: headers(),
    });
    const feature = listed.json().features[0] as {
      properties: { kind: string; viewport_id: string | null; count: number | null };
    };
    expect(feature.properties.kind).toBe("count");
    expect(feature.properties.count).toBe(1);
    expect(feature.properties.viewport_id).toBe(region.json().id);
  });
});

async function measurementCount(takeoffId: string): Promise<number> {
  const result = await requireAdmin().query<{ n: number }>(
    "select count(*)::int as n from measurement where takeoff_id = $1",
    [takeoffId],
  );
  return result.rows[0]?.n ?? 0;
}
