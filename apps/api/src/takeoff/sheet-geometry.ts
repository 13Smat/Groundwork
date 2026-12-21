import type { SheetCurve, SheetGeom, SheetPoint } from "@groundwork/shared";

import { ProblemError } from "../errors.js";
import type { MeasureKind } from "./geometry.js";

const MAX_POSITIONS = 1_000;
const MAX_RINGS = 51;
const MAX_CURVES = 200;
const MAX_ABS = 100_000;

function bad(detail: string): ProblemError {
  return new ProblemError({ status: 400, title: "Bad Request", detail });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function point(value: unknown, path: string): SheetPoint {
  if (!Array.isArray(value) || value.length < 2 || value.length > 3) {
    throw bad(`${path} must be a PDF x and y.`);
  }
  const x = value[0];
  const y = value[1];
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    throw bad(`${path} must be finite numbers.`);
  }
  if (Math.abs(x) > MAX_ABS || Math.abs(y) > MAX_ABS) {
    throw bad(`${path} is outside the sheet.`);
  }
  return [x, y];
}

function same(left: SheetPoint, right: SheetPoint): boolean {
  return left[0] === right[0] && left[1] === right[1];
}

function ring(value: unknown, path: string): SheetPoint[] {
  if (!Array.isArray(value) || value.length < 4 || value.length > MAX_POSITIONS) {
    throw bad(`${path} must be a closed ring of 4 to ${MAX_POSITIONS} positions.`);
  }
  const positions = value.map((item, index) => point(item, `${path}/${index}`));
  const first = positions[0];
  const last = positions[positions.length - 1];
  if (!first || !last || !same(first, last)) {
    throw bad(`${path} must repeat its first position.`);
  }
  return positions;
}

export function parseSheetGeom(value: unknown): SheetGeom {
  if (!isRecord(value) || typeof value.type !== "string") {
    throw bad("Sheet geometry must be a GeoJSON geometry.");
  }
  const coordinates = value.coordinates;
  if (value.type === "Point") {
    return { type: "Point", coordinates: point(coordinates, "sheet_geom") };
  }
  if (value.type === "LineString") {
    if (
      !Array.isArray(coordinates) ||
      coordinates.length < 2 ||
      coordinates.length > MAX_POSITIONS
    ) {
      throw bad(`sheet_geom must be 2 to ${MAX_POSITIONS} positions.`);
    }
    return {
      type: "LineString",
      coordinates: coordinates.map((item, index) => point(item, `sheet_geom/${index}`)),
    };
  }
  if (value.type === "Polygon") {
    if (!Array.isArray(coordinates) || coordinates.length < 1 || coordinates.length > MAX_RINGS) {
      throw bad("sheet_geom must be one exterior ring and up to 50 holes.");
    }
    return {
      type: "Polygon",
      coordinates: coordinates.map((item, index) => ring(item, `sheet_geom/${index}`)),
    };
  }
  throw bad("Sheet geometry type must be Point, LineString, or Polygon.");
}

export function parseSheetCurves(value: unknown): SheetCurve[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value) || value.length > MAX_CURVES) {
    throw bad(`sheet_curves must be up to ${MAX_CURVES} curves.`);
  }
  return value.map((item, index) => {
    if (!isRecord(item)) {
      throw bad(`sheet_curves/${index} must be an object.`);
    }
    const ringIndex = item.ring;
    const segment = item.segment;
    const kind = item.kind;
    if (typeof ringIndex !== "number" || !Number.isInteger(ringIndex) || ringIndex < 0) {
      throw bad(`sheet_curves/${index}.ring must be a ring index.`);
    }
    if (typeof segment !== "number" || !Number.isInteger(segment) || segment < 0) {
      throw bad(`sheet_curves/${index}.segment must be a segment index.`);
    }
    if (kind !== "quad" && kind !== "cubic") {
      throw bad(`sheet_curves/${index}.kind must be quad or cubic.`);
    }
    if (!Array.isArray(item.controls)) {
      throw bad(`sheet_curves/${index}.controls must be points.`);
    }
    const controls = item.controls.map((control, controlIndex) =>
      point(control, `sheet_curves/${index}.controls/${controlIndex}`),
    );
    if (kind === "quad" && controls.length !== 1) {
      throw bad(`sheet_curves/${index} needs one control point.`);
    }
    if (kind === "cubic" && controls.length !== 2) {
      throw bad(`sheet_curves/${index} needs two control points.`);
    }
    return { ring: ringIndex, segment, kind, controls };
  });
}

export function sheetGeomMatchesKind(kind: MeasureKind, geom: SheetGeom): boolean {
  if (kind === "area") {
    return geom.type === "Polygon";
  }
  if (kind === "length") {
    return geom.type === "LineString";
  }
  return geom.type === "Point";
}
