import {
  chooseScaleRegion,
  measuringBlockedReason,
  quantityFromSheetMarkup,
  sheetAnchor,
  type ScaleRegion,
  type SheetCurve,
  type SheetGeom,
} from "@groundwork/shared";
import { sql, type Transaction } from "kysely";

import type { Database } from "../db/types.js";
import { ProblemError } from "../errors.js";
import type { MeasureKind, MeasureSource } from "./geometry.js";

type Trx = Transaction<Database>;

export type SheetMeasurementInput = {
  id: string;
  takeoffItemId: string;
  kind: MeasureKind;
  sheetId: string;
  sheetGeom: SheetGeom;
  curves: SheetCurve[];
  deductions: SheetGeom[];
  source: MeasureSource;
  label: string | null;
  count: number | null;
  confidence: number | null;
  depthOverrideIn?: string | null;
};

export type StoredSheetFeature = {
  id: string;
  takeoff_item_id: string;
  kind: MeasureKind;
  value_m2: string | null;
  value_m: string | null;
  count: number | null;
  source: MeasureSource;
  confidence: number | null;
  label: string | null;
  deductions: unknown;
  geometry: SheetGeom;
  sheet_id: string;
  sheet_curves: SheetCurve[];
  viewport_id: string | null;
  depth_override_in: string | null;
};

function notFound(detail: string): ProblemError {
  return new ProblemError({ status: 404, title: "Not Found", detail });
}

function conflict(detail: string): ProblemError {
  return new ProblemError({ status: 409, title: "Conflict", detail });
}

function badRequest(detail: string): ProblemError {
  return new ProblemError({ status: 400, title: "Bad Request", detail });
}

function asCurves(value: unknown): SheetCurve[] {
  return Array.isArray(value) ? (value as SheetCurve[]) : [];
}

function asGeom(value: unknown): SheetGeom {
  return value as SheetGeom;
}

export async function listSheetFeatures(
  trx: Trx,
  takeoffId: string,
): Promise<StoredSheetFeature[]> {
  const result = await sql<{
    id: string;
    takeoff_item_id: string;
    kind: MeasureKind;
    value_m2: string | null;
    value_m: string | null;
    count: number | null;
    source: MeasureSource;
    confidence: number | null;
    label: string | null;
    deductions: unknown;
    sheet_id: string;
    sheet_curves: unknown;
    viewport_id: string | null;
    depth_override_in: string | null;
    geojson: string;
  }>`
    select
      id::text as id,
      takeoff_item_id::text as takeoff_item_id,
      kind,
      value_m2::text as value_m2,
      value_m::text as value_m,
      count,
      source,
      confidence,
      label,
      deductions,
      sheet_id::text as sheet_id,
      sheet_curves,
      viewport_id::text as viewport_id,
      depth_override_in::text as depth_override_in,
      ST_AsGeoJSON(sheet_geom) as geojson
    from measurement
    where takeoff_id = ${takeoffId}::uuid
      and sheet_geom is not null
    order by created_at, id
  `.execute(trx);
  return result.rows.map((row) => ({
    id: row.id,
    takeoff_item_id: row.takeoff_item_id,
    kind: row.kind,
    value_m2: row.value_m2,
    value_m: row.value_m,
    count: row.count,
    source: row.source,
    confidence: row.confidence,
    label: row.label,
    deductions: row.deductions,
    geometry: asGeom(JSON.parse(row.geojson) as unknown),
    sheet_id: row.sheet_id,
    sheet_curves: asCurves(row.sheet_curves),
    viewport_id: row.viewport_id,
    depth_override_in: row.depth_override_in,
  }));
}

async function requireMeasurableSheet(
  trx: Trx,
  takeoffId: string,
  sheetId: string,
): Promise<{ scale: number }> {
  const sheet = await sql<{
    takeoff_id: string;
    status: string;
    scale_state: string;
    nts: boolean;
    scale_units_per_pt: string | null;
  }>`
    select
      takeoff_id::text as takeoff_id,
      status,
      scale_state,
      nts,
      scale_units_per_pt::text as scale_units_per_pt
    from planset_sheet
    where id = ${sheetId}::uuid
  `.execute(trx);
  const row = sheet.rows[0];
  if (!row || row.takeoff_id !== takeoffId) {
    throw notFound("That sheet was not found.");
  }
  const blocked = measuringBlockedReason({
    status: row.status,
    scaleState: row.scale_state,
    nts: row.nts,
  });
  if (blocked) {
    throw conflict(blocked);
  }
  if (!row.scale_units_per_pt) {
    throw conflict("Confirm the sheet scale before measuring.");
  }
  return { scale: Number(row.scale_units_per_pt) };
}

async function loadScaleRegions(trx: Trx, sheetId: string): Promise<ScaleRegion[]> {
  const rows = await sql<{
    id: string;
    min_x: string;
    min_y: string;
    max_x: string;
    max_y: string;
    priority: number;
    nts: boolean;
    scale_state: ScaleRegion["scaleState"];
    scale_units_per_pt: string | null;
  }>`
    select
      id::text as id,
      min_x::text as min_x,
      min_y::text as min_y,
      max_x::text as max_x,
      max_y::text as max_y,
      priority,
      nts,
      scale_state,
      scale_units_per_pt::text as scale_units_per_pt
    from sheet_viewport
    where sheet_id = ${sheetId}::uuid
  `.execute(trx);
  return rows.rows.map((row) => ({
    id: row.id,
    minX: Number(row.min_x),
    minY: Number(row.min_y),
    maxX: Number(row.max_x),
    maxY: Number(row.max_y),
    priority: row.priority,
    nts: row.nts,
    scaleState: row.scale_state,
    scaleUnitsPerPt: row.scale_units_per_pt === null ? null : Number(row.scale_units_per_pt),
  }));
}

function scaleFor(
  geom: SheetGeom,
  sheetScale: number,
  regions: readonly ScaleRegion[],
): { scale: number; viewportId: string | null } {
  const choice = chooseScaleRegion(sheetAnchor(geom), regions);
  if (choice.status === "blocked") {
    throw conflict(choice.reason);
  }
  if (choice.status === "region") {
    return { scale: choice.scaleUnitsPerPt, viewportId: choice.id };
  }
  return { scale: sheetScale, viewportId: null };
}

function withCutouts(geom: SheetGeom, deductions: SheetGeom[]): SheetGeom {
  if (geom.type !== "Polygon" || deductions.length === 0) {
    return geom;
  }
  const rings = [...geom.coordinates];
  for (const hole of deductions) {
    if (hole.type === "Polygon" && hole.coordinates[0]) {
      rings.push(hole.coordinates[0]);
    }
  }
  return { type: "Polygon", coordinates: rings };
}

export async function upsertSheetFeatures(
  trx: Trx,
  input: {
    workspaceId: string;
    memberId: string;
    takeoffId: string;
    takeoffStatus: string;
    features: SheetMeasurementInput[];
  },
): Promise<void> {
  if (input.takeoffStatus === "final") {
    throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
  }
  if (input.features.length === 0) {
    return;
  }
  const ids = input.features.map((feature) => feature.id);
  if (new Set(ids).size !== ids.length) {
    throw badRequest("Each measurement id in the request must be unique.");
  }
  const owned = await sql<{ id: string; takeoff_id: string }>`
    select id::text as id, takeoff_id::text as takeoff_id
    from measurement
    where id in (
      select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
    )
  `.execute(trx);
  if (owned.rows.some((row) => row.takeoff_id !== input.takeoffId)) {
    throw conflict("That measurement does not belong to this takeoff.");
  }
  for (const feature of input.features) {
    const { scale: sheetScale } = await requireMeasurableSheet(
      trx,
      input.takeoffId,
      feature.sheetId,
    );
    const regions = await loadScaleRegions(trx, feature.sheetId);
    const cut = withCutouts(feature.sheetGeom, feature.kind === "area" ? feature.deductions : []);
    const chosen = scaleFor(cut, sheetScale, regions);
    const quantity = quantityFromSheetMarkup(cut, chosen.scale, feature.curves);
    if (feature.kind === "area" && (quantity.value_m2 ?? 0) <= 0) {
      throw badRequest("A measurement is empty after correction.");
    }
    if (feature.kind === "length" && (quantity.value_m ?? 0) <= 0) {
      throw badRequest("A measurement is empty after correction.");
    }
    const deductions =
      cut.type === "Polygon"
        ? cut.coordinates.slice(1).map((ring) => ({ type: "Polygon", coordinates: [ring] }))
        : [];
    const count = feature.kind === "count" ? (feature.count ?? 1) : null;
    const depth = feature.depthOverrideIn === undefined ? null : feature.depthOverrideIn;
    const setDepth = feature.depthOverrideIn !== undefined;
    try {
      await sql`
        insert into measurement (
          id, workspace_id, takeoff_id, takeoff_item_id, kind, geom, sheet_id, sheet_geom,
          sheet_curves, viewport_id, depth_override_in, value_m2, value_m, count, source,
          confidence, label, deductions, created_by
        ) values (
          ${feature.id}::uuid,
          ${input.workspaceId}::uuid,
          ${input.takeoffId}::uuid,
          ${feature.takeoffItemId}::uuid,
          ${feature.kind},
          null,
          ${feature.sheetId}::uuid,
          ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(cut)}), 0),
          ${JSON.stringify(feature.curves)}::jsonb,
          ${chosen.viewportId}::uuid,
          ${setDepth ? depth : null},
          ${quantity.value_m2},
          ${quantity.value_m},
          ${count},
          ${feature.source},
          ${feature.confidence},
          ${feature.label},
          ${JSON.stringify(deductions)}::jsonb,
          ${input.memberId}
        )
        on conflict (id) do update set
          takeoff_item_id = excluded.takeoff_item_id,
          kind = excluded.kind,
          geom = null,
          sheet_id = excluded.sheet_id,
          sheet_geom = excluded.sheet_geom,
          sheet_curves = excluded.sheet_curves,
          viewport_id = excluded.viewport_id,
          depth_override_in = case
            when ${setDepth} then excluded.depth_override_in
            else measurement.depth_override_in
          end,
          value_m2 = excluded.value_m2,
          value_m = excluded.value_m,
          count = excluded.count,
          source = excluded.source,
          confidence = excluded.confidence,
          label = excluded.label,
          deductions = excluded.deductions
      `.execute(trx);
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      if (text.includes("NTS sheet") || text.includes("confirmed sheet scale")) {
        throw conflict(
          text.includes("NTS")
            ? "This sheet is marked not to scale. Measuring stays blocked."
            : "Confirm the sheet scale before measuring.",
        );
      }
      if (text.includes("read-only") || text.includes("final takeoff")) {
        throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
      }
      throw error;
    }
  }
}

export async function setDepthOverride(
  trx: Trx,
  input: { measurementId: string; depthOverrideIn: string | null },
): Promise<{ id: string; depth_override_in: string | null }> {
  const existing = await sql<{ id: string; status: string }>`
    select m.id::text as id, t.status
    from measurement m
    join takeoff t on t.id = m.takeoff_id
    where m.id = ${input.measurementId}::uuid
  `.execute(trx);
  const row = existing.rows[0];
  if (!row) {
    throw notFound("That measurement was not found.");
  }
  if (row.status === "final") {
    throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
  }
  try {
    await sql`
      update measurement
      set depth_override_in = ${input.depthOverrideIn}
      where id = ${input.measurementId}::uuid
    `.execute(trx);
  } catch (error) {
    const text = error instanceof Error ? error.message : "";
    if (text.includes("measurement_depth_override_check") || text.includes("check constraint")) {
      throw badRequest("Depth override must be greater than 0 and at most 1000 inches.");
    }
    if (text.includes("read-only") || text.includes("final takeoff")) {
      throw conflict("A final takeoff is read-only. Reopen it to draft a new version.");
    }
    throw error;
  }
  return { id: input.measurementId, depth_override_in: input.depthOverrideIn };
}

export async function recomputeSheetMeasurements(
  trx: Trx,
  sheetId: string,
  scaleUnitsPerPt: number,
): Promise<void> {
  const regions = await loadScaleRegions(trx, sheetId);
  const rows = await sql<{
    id: string;
    kind: MeasureKind;
    geojson: string;
    sheet_curves: unknown;
  }>`
    select id::text as id, kind, ST_AsGeoJSON(sheet_geom) as geojson, sheet_curves
    from measurement
    where sheet_id = ${sheetId}::uuid
      and sheet_geom is not null
  `.execute(trx);
  for (const row of rows.rows) {
    const geom = asGeom(JSON.parse(row.geojson) as unknown);
    if (row.kind === "count") {
      const choice = chooseScaleRegion(sheetAnchor(geom), regions);
      const viewportId = choice.status === "sheet" ? null : choice.id;
      await sql`
        update measurement
        set viewport_id = ${viewportId}::uuid
        where id = ${row.id}::uuid
      `.execute(trx);
      continue;
    }
    const chosen = scaleFor(geom, scaleUnitsPerPt, regions);
    const curves = asCurves(row.sheet_curves);
    const quantity = quantityFromSheetMarkup(geom, chosen.scale, curves);
    await sql`
      update measurement
      set
        viewport_id = ${chosen.viewportId}::uuid,
        value_m2 = ${quantity.value_m2},
        value_m = ${quantity.value_m},
        count = null
      where id = ${row.id}::uuid
    `.execute(trx);
  }
}

export async function sheetQuantities(
  trx: Trx,
  sheetId: string,
): Promise<
  { kind: MeasureKind; value_m2: number | null; value_m: number | null; count: number | null }[]
> {
  const rows = await sql<{
    kind: MeasureKind;
    value_m2: string | null;
    value_m: string | null;
    count: number | null;
    viewport_id: string | null;
  }>`
    select
      kind,
      value_m2::text as value_m2,
      value_m::text as value_m,
      count,
      viewport_id::text as viewport_id
    from measurement
    where sheet_id = ${sheetId}::uuid
  `.execute(trx);
  return rows.rows.map((row) => ({
    kind: row.kind,
    value_m2: row.value_m2 === null ? null : Number(row.value_m2),
    value_m: row.value_m === null ? null : Number(row.value_m),
    count: row.count,
    locked: row.viewport_id !== null,
  }));
}
