import { isPlansetScaleSource, type PlansetScaleSource } from "./state/planset-sheet.js";

/** International foot. Domain rule: store meters, convert at the edge. */
export const INTERNATIONAL_FOOT_M = 0.3048;
export const PDF_POINTS_PER_INCH = 72;
export const METERS_PER_INCH = 0.0254;

export const SCALE_CHECK_WARN_PCT = 2;
export const SCALE_PRESETS = [
  { id: "1in=10ft", label: `1"=10'`, kind: "imperial", feetPerInch: 10 },
  { id: "1in=20ft", label: `1"=20'`, kind: "imperial", feetPerInch: 20 },
  { id: "1in=30ft", label: `1"=30'`, kind: "imperial", feetPerInch: 30 },
  { id: "1in=40ft", label: `1"=40'`, kind: "imperial", feetPerInch: 40 },
  { id: "1in=50ft", label: `1"=50'`, kind: "imperial", feetPerInch: 50 },
  { id: "1:120", label: "1:120", kind: "ratio", ratio: 120 },
  { id: "1:240", label: "1:240", kind: "ratio", ratio: 240 },
  { id: "1:480", label: "1:480", kind: "ratio", ratio: 480 },
] as const;

export type ScalePresetId = (typeof SCALE_PRESETS)[number]["id"];

export type Point = { x: number; y: number };

export function distancePt(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

export function feetToMeters(feet: number): number {
  return feet * INTERNATIONAL_FOOT_M;
}

export function metersToFeet(meters: number): number {
  return meters / INTERNATIONAL_FOOT_M;
}

/** Convert a typed length into meters. */
export function lengthToMeters(length: number, unit: "ft" | "m"): number {
  if (!Number.isFinite(length) || length <= 0) {
    throw new RangeError("Length must be a positive number.");
  }
  return unit === "ft" ? feetToMeters(length) : length;
}

/**
 * Two-point calibration. `scale_units_per_pt` is meters per PDF point.
 * Spec 01 names the column and does not name the unit. ADR 0026.
 */
export function calibrateScale(input: {
  a: Point;
  b: Point;
  length: number;
  unit: "ft" | "m";
}): number {
  const span = distancePt(input.a, input.b);
  if (span < 0.5) {
    throw new RangeError("The two calibration points are too close.");
  }
  return lengthToMeters(input.length, input.unit) / span;
}

export function measureLengthM(a: Point, b: Point, scaleUnitsPerPt: number): number {
  return distancePt(a, b) * scaleUnitsPerPt;
}

export function presetScaleUnitsPerPt(presetId: string): number {
  const preset = SCALE_PRESETS.find((item) => item.id === presetId);
  if (!preset) {
    throw new RangeError("That scale preset is not on the list.");
  }
  if (preset.kind === "imperial") {
    return feetToMeters(preset.feetPerInch) / PDF_POINTS_PER_INCH;
  }
  return (preset.ratio * METERS_PER_INCH) / PDF_POINTS_PER_INCH;
}

export function percentDelta(measured: number, known: number): number {
  if (!Number.isFinite(measured) || !Number.isFinite(known) || known === 0) {
    throw new RangeError("A scale check needs a known length.");
  }
  return (Math.abs(measured - known) / Math.abs(known)) * 100;
}

export function disagreesByMoreThan(
  left: number,
  right: number,
  thresholdPct = SCALE_CHECK_WARN_PCT,
): boolean {
  if (left <= 0 || right <= 0) {
    return false;
  }
  return percentDelta(left, right) > thresholdPct;
}

const IMPERIAL_SCALE =
  /(\d+(?:\.\d+)?)\s*(?:"|”|in(?:ch(?:es)?)?)\s*=\s*(\d+(?:\.\d+)?)\s*(?:'|’|ft|feet)/gi;
const RATIO_SCALE = /\b1\s*:\s*(\d+(?:\.\d+)?)\b/g;
const NTS = /\b(?:NTS|N\.T\.S\.|NOT TO SCALE)\b/i;

export type ParsedScaleText = {
  labels: string[];
  nts: boolean;
  mixed: boolean;
  suggestedUnitsPerPt: number | null;
};

export function parseScaleText(text: string): ParsedScaleText {
  const labels: string[] = [];
  const scales: number[] = [];
  for (const match of text.matchAll(IMPERIAL_SCALE)) {
    const inches = Number(match[1]);
    const feet = Number(match[2]);
    if (inches > 0 && feet > 0) {
      labels.push(`${inches}"=${feet}'`);
      scales.push(feetToMeters(feet / inches) / PDF_POINTS_PER_INCH);
    }
  }
  for (const match of text.matchAll(RATIO_SCALE)) {
    const ratio = Number(match[1]);
    if (ratio > 0) {
      labels.push(`1:${ratio}`);
      scales.push((ratio * METERS_PER_INCH) / PDF_POINTS_PER_INCH);
    }
  }
  const unique = [...new Set(labels)];
  return {
    labels: unique,
    nts: NTS.test(text),
    mixed: unique.length > 1,
    suggestedUnitsPerPt: scales[0] ?? null,
  };
}

export function sheetNameFromText(text: string, pageIndex: number): string {
  const sheet = text.match(/\bSHEET\s+([A-Z]{0,3}-?\d+[A-Z0-9.-]*)\b/i);
  if (sheet?.[1]) {
    return `Sheet ${sheet[1].toUpperCase()}`;
  }
  const titled = text.match(/\b([A-Z]{1,3}-\d{1,3}[A-Z]?)\b/);
  if (titled?.[1] && /SITE|PLAN|LAYOUT|DETAIL|GRADING/i.test(text)) {
    return titled[1].toUpperCase();
  }
  return `Sheet ${pageIndex + 1}`;
}

export type SheetQuantity = {
  kind: "area" | "length" | "count";
  value_m2: number | null;
  value_m: number | null;
  count: number | null;
  /** Already measured with a scale region's scale. A sheet-scale preview leaves it alone. */
  locked?: boolean;
};

export type SheetGeom =
  | { type: "LineString"; coordinates: [number, number][] }
  | { type: "Polygon"; coordinates: [number, number][][] }
  | { type: "Point"; coordinates: [number, number] };

function ringAreaPt2(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i] ?? [0, 0];
    const [x2, y2] = ring[i + 1] ?? [0, 0];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

function lineLengthPt(coords: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) {
      continue;
    }
    sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return sum;
}

/** Sheet units × scale. Area uses scale². Part 2 stores sheet_geom; this is the hook. */
export function quantityFromSheetGeom(geom: SheetGeom, scaleUnitsPerPt: number): SheetQuantity {
  if (scaleUnitsPerPt <= 0) {
    throw new RangeError("Scale must be positive.");
  }
  if (geom.type === "Point") {
    return { kind: "count", value_m2: null, value_m: null, count: 1 };
  }
  if (geom.type === "LineString") {
    return {
      kind: "length",
      value_m2: null,
      value_m: lineLengthPt(geom.coordinates) * scaleUnitsPerPt,
      count: null,
    };
  }
  const outer = geom.coordinates[0] ?? [];
  let area = ringAreaPt2(outer);
  for (const hole of geom.coordinates.slice(1)) {
    area -= ringAreaPt2(hole);
  }
  return {
    kind: "area",
    value_m2: Math.max(0, area) * scaleUnitsPerPt * scaleUnitsPerPt,
    value_m: null,
    count: null,
  };
}

export function rescaleQuantity(
  quantity: SheetQuantity,
  oldScale: number,
  newScale: number,
): SheetQuantity {
  if (quantity.locked) {
    return quantity;
  }
  if (oldScale <= 0 || newScale <= 0) {
    throw new RangeError("Scale must be positive.");
  }
  const linear = newScale / oldScale;
  if (quantity.kind === "count") {
    return quantity;
  }
  if (quantity.kind === "length") {
    return {
      ...quantity,
      value_m: quantity.value_m === null ? null : quantity.value_m * linear,
    };
  }
  return {
    ...quantity,
    value_m2: quantity.value_m2 === null ? null : quantity.value_m2 * linear * linear,
  };
}

export function summarizeQuantities(rows: readonly SheetQuantity[]): {
  area_m2: number;
  length_m: number;
  count: number;
} {
  return rows.reduce(
    (sum, row) => ({
      area_m2: sum.area_m2 + (row.value_m2 ?? 0),
      length_m: sum.length_m + (row.value_m ?? 0),
      count: sum.count + (row.count ?? 0),
    }),
    { area_m2: 0, length_m: 0, count: 0 },
  );
}

export function measuringBlockedReason(input: {
  status: string;
  scaleState: string;
  nts: boolean;
}): string | null {
  if (input.nts) {
    return "This sheet is marked not to scale. Measuring stays blocked.";
  }
  if (input.status !== "ready") {
    return "This sheet is still processing.";
  }
  if (input.scaleState !== "confirmed") {
    return "Confirm the sheet scale before measuring.";
  }
  return null;
}

export function assertScaleSource(value: string): PlansetScaleSource {
  if (!isPlansetScaleSource(value)) {
    throw new RangeError("That scale source is not recognized.");
  }
  return value;
}
