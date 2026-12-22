import type { SheetGeom } from "./planset-scale.js";
import type { SheetPoint } from "./sheet-geom.js";
import type { PlansetScaleState } from "./state/planset-sheet.js";

/**
 * A rectangular scale region on a plan sheet. Coordinates are PDF user space.
 * ADR 0030. The smallest containing region wins. Equal area uses priority
 * (lower first), then id.
 */
export type ScaleRegion = {
  id: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  priority: number;
  nts: boolean;
  scaleState: PlansetScaleState;
  scaleUnitsPerPt: number | null;
};

export type ScaleChoice =
  | { status: "sheet" }
  | { status: "region"; id: string; scaleUnitsPerPt: number }
  | { status: "blocked"; id: string; reason: string };

export function scaleRegionArea(region: ScaleRegion): number {
  return Math.abs(region.maxX - region.minX) * Math.abs(region.maxY - region.minY);
}

export function pointInScaleRegion(point: { x: number; y: number }, region: ScaleRegion): boolean {
  const minX = Math.min(region.minX, region.maxX);
  const maxX = Math.max(region.minX, region.maxX);
  const minY = Math.min(region.minY, region.maxY);
  const maxY = Math.max(region.minY, region.maxY);
  return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
}

function ringVertices(ring: readonly SheetPoint[]): SheetPoint[] {
  if (ring.length > 1) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first && last && first[0] === last[0] && first[1] === last[1]) {
      return ring.slice(0, -1);
    }
  }
  return [...ring];
}

/** Anchor used to pick a scale region. The exterior ring, the line, or the point. */
export function sheetAnchor(geom: SheetGeom): { x: number; y: number } {
  const points =
    geom.type === "Point"
      ? [geom.coordinates]
      : geom.type === "LineString"
        ? geom.coordinates
        : ringVertices(geom.coordinates[0] ?? []);
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return { x: x / points.length, y: y / points.length };
}

function byArea(left: ScaleRegion, right: ScaleRegion): number {
  const area = scaleRegionArea(left) - scaleRegionArea(right);
  if (area !== 0) {
    return area;
  }
  if (left.priority !== right.priority) {
    return left.priority - right.priority;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/**
 * Walk containing regions from smallest to largest.
 * Not-to-scale blocks. An unconfirmed region is not a scale yet.
 * A confirmed region supplies its scale. Otherwise the sheet scale stands.
 */
export function chooseScaleRegion(
  anchor: { x: number; y: number },
  regions: readonly ScaleRegion[],
): ScaleChoice {
  const containing = regions.filter((region) => pointInScaleRegion(anchor, region)).sort(byArea);
  for (const region of containing) {
    if (region.nts) {
      return {
        status: "blocked",
        id: region.id,
        reason: "This scale region is marked not to scale.",
      };
    }
    if (
      region.scaleState === "confirmed" &&
      region.scaleUnitsPerPt !== null &&
      region.scaleUnitsPerPt > 0
    ) {
      return { status: "region", id: region.id, scaleUnitsPerPt: region.scaleUnitsPerPt };
    }
  }
  return { status: "sheet" };
}

/** The region a pointer is inside, for the highlight while measuring. */
export function activeScaleRegion(
  anchor: { x: number; y: number },
  regions: readonly ScaleRegion[],
): ScaleRegion | null {
  const containing = regions.filter((region) => pointInScaleRegion(anchor, region)).sort(byArea);
  const choice = chooseScaleRegion(anchor, regions);
  if (choice.status === "sheet") {
    return containing[0] ?? null;
  }
  return containing.find((region) => region.id === choice.id) ?? null;
}
