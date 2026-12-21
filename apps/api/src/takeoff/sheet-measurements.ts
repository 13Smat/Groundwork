import {
  measuringBlockedReason,
  quantityFromSheetMarkup,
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
    const { scale } = await requireMeasurableSheet(trx, input.takeoffId, feature.sheetId);
    const cut = withCutouts(feature.sheetGeom, feature.kind === "area" ? feature.deductions : []);
    const quantity = quantityFromSheetMarkup(cut, scale, feature.curves);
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
    try {
      await sql`
        insert into measurement (
          id, workspace_id, takeoff_id, takeoff_item_id, kind, geom, sheet_id, sheet_geom,
          sheet_curves, value_m2, value_m, count, source, confidence, label, deductions, created_by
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

export async function recomputeSheetMeasurements(
  trx: Trx,
  sheetId: string,
  scaleUnitsPerPt: number,
): Promise<void> {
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
    const curves = asCurves(row.sheet_curves);
    const quantity = quantityFromSheetMarkup(geom, scaleUnitsPerPt, curves);
    await sql`
      update measurement
      set
        value_m2 = ${quantity.value_m2},
        value_m = ${quantity.value_m},
        count = ${row.kind === "count" ? 1 : null}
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
  }>`
    select kind, value_m2::text as value_m2, value_m::text as value_m, count
    from measurement
    where sheet_id = ${sheetId}::uuid
  `.execute(trx);
  return rows.rows.map((row) => ({
    kind: row.kind,
    value_m2: row.value_m2 === null ? null : Number(row.value_m2),
    value_m: row.value_m === null ? null : Number(row.value_m),
    count: row.count,
  }));
}
