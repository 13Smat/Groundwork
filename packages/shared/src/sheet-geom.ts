import { quantityFromSheetGeom, type SheetGeom, type SheetQuantity } from "./planset-scale.js";

export type SheetPoint = [number, number];

export type SheetCurve = {
  ring: number;
  segment: number;
  kind: "quad" | "cubic";
  controls: SheetPoint[];
};

/** Samples per curved segment. Quantities use this flattened copy. */
export const CURVE_STEPS = 16;

function quad(p0: SheetPoint, p1: SheetPoint, p2: SheetPoint, t: number): SheetPoint {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

function cubic(
  p0: SheetPoint,
  p1: SheetPoint,
  p2: SheetPoint,
  p3: SheetPoint,
  t: number,
): SheetPoint {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
}

function curveOn(
  curves: readonly SheetCurve[],
  ring: number,
  segment: number,
): SheetCurve | undefined {
  return curves.find((curve) => curve.ring === ring && curve.segment === segment);
}

function flattenSegment(
  start: SheetPoint,
  end: SheetPoint,
  curve: SheetCurve | undefined,
): SheetPoint[] {
  if (!curve) {
    return [end];
  }
  const points: SheetPoint[] = [];
  for (let step = 1; step <= CURVE_STEPS; step += 1) {
    const t = step / CURVE_STEPS;
    if (curve.kind === "quad") {
      const control = curve.controls[0];
      if (!control) {
        return [end];
      }
      points.push(quad(start, control, end, t));
    } else {
      const first = curve.controls[0];
      const second = curve.controls[1];
      if (!first || !second) {
        return [end];
      }
      points.push(cubic(start, first, second, end, t));
    }
  }
  return points;
}

function flattenPath(
  coords: readonly SheetPoint[],
  ring: number,
  curves: readonly SheetCurve[],
  closed: boolean,
): SheetPoint[] {
  if (coords.length === 0) {
    return [];
  }
  const last = closed ? coords.length - 1 : coords.length - 1;
  const out: SheetPoint[] = [coords[0] ?? [0, 0]];
  const segmentCount = closed ? last : coords.length - 1;
  for (let segment = 0; segment < segmentCount; segment += 1) {
    const start = coords[segment];
    const end = coords[segment + 1];
    if (!start || !end) {
      continue;
    }
    out.push(...flattenSegment(start, end, curveOn(curves, ring, segment)));
  }
  return out;
}

/** Replace curved segments with a polyline. Straight segments stay as drawn. */
export function flattenSheetGeom(geom: SheetGeom, curves: readonly SheetCurve[] = []): SheetGeom {
  if (geom.type === "Point" || curves.length === 0) {
    return geom;
  }
  if (geom.type === "LineString") {
    return { type: "LineString", coordinates: flattenPath(geom.coordinates, 0, curves, false) };
  }
  return {
    type: "Polygon",
    coordinates: geom.coordinates.map((ring, index) => flattenPath(ring, index, curves, true)),
  };
}

export function quantityFromSheetMarkup(
  geom: SheetGeom,
  scaleUnitsPerPt: number,
  curves: readonly SheetCurve[] = [],
): SheetQuantity {
  return quantityFromSheetGeom(flattenSheetGeom(geom, curves), scaleUnitsPerPt);
}

export function applySheetCutouts(shell: SheetGeom, holes: readonly SheetGeom[]): SheetGeom {
  if (shell.type !== "Polygon") {
    throw new RangeError("Cutouts apply to an area polygon.");
  }
  const rings = [...shell.coordinates];
  for (const hole of holes) {
    if (hole.type !== "Polygon") {
      throw new RangeError("A cutout must be a polygon.");
    }
    const ring = hole.coordinates[0];
    if (!ring) {
      throw new RangeError("A cutout needs a ring.");
    }
    rings.push(ring);
  }
  return { type: "Polygon", coordinates: rings };
}

export function orthoPoint(previous: SheetPoint, next: SheetPoint, enabled: boolean): SheetPoint {
  if (!enabled) {
    return next;
  }
  const dx = next[0] - previous[0];
  const dy = next[1] - previous[1];
  const angle = Math.atan2(dy, dx);
  const step = Math.PI / 4;
  const snapped = Math.round(angle / step) * step;
  const length = Math.hypot(dx, dy);
  return [previous[0] + Math.cos(snapped) * length, previous[1] + Math.sin(snapped) * length];
}

export function distanceToSegment(point: SheetPoint, start: SheetPoint, end: SheetPoint): number {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) {
    return Math.hypot(point[0] - start[0], point[1] - start[1]);
  }
  const t = Math.max(
    0,
    Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length2),
  );
  return Math.hypot(point[0] - (start[0] + t * dx), point[1] - (start[1] + t * dy));
}

export type SnapTarget = {
  vertices: SheetPoint[];
  edges: { start: SheetPoint; end: SheetPoint }[];
};

export function snapSheetPoint(
  point: SheetPoint,
  targets: SnapTarget,
  tolerancePt: number,
): SheetPoint {
  let best = point;
  let bestDist = tolerancePt;
  for (const vertex of targets.vertices) {
    const dist = Math.hypot(point[0] - vertex[0], point[1] - vertex[1]);
    if (dist <= bestDist) {
      best = vertex;
      bestDist = dist;
    }
  }
  if (best !== point) {
    return best;
  }
  for (const edge of targets.edges) {
    const dist = distanceToSegment(point, edge.start, edge.end);
    if (dist > bestDist) {
      continue;
    }
    const dx = edge.end[0] - edge.start[0];
    const dy = edge.end[1] - edge.start[1];
    const length2 = dx * dx + dy * dy;
    const t =
      length2 === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              1,
              ((point[0] - edge.start[0]) * dx + (point[1] - edge.start[1]) * dy) / length2,
            ),
          );
    best = [edge.start[0] + t * dx, edge.start[1] + t * dy];
    bestDist = dist;
  }
  return best;
}

export function pointInSheetRing(point: SheetPoint, ring: readonly SheetPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) {
      continue;
    }
    const crosses =
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1] || Number.EPSILON) + a[0];
    if (crosses) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInSheetGeom(point: SheetPoint, geom: SheetGeom): boolean {
  if (geom.type === "Point") {
    return Math.hypot(point[0] - geom.coordinates[0], point[1] - geom.coordinates[1]) < 1;
  }
  if (geom.type === "LineString") {
    for (let i = 0; i < geom.coordinates.length - 1; i += 1) {
      const start = geom.coordinates[i];
      const end = geom.coordinates[i + 1];
      if (start && end && distanceToSegment(point, start, end) < 4) {
        return true;
      }
    }
    return false;
  }
  const outer = geom.coordinates[0];
  if (!outer || !pointInSheetRing(point, outer)) {
    return false;
  }
  return !geom.coordinates.slice(1).some((hole) => pointInSheetRing(point, hole));
}

export function moveSheetVertex(
  geom: SheetGeom,
  ring: number,
  index: number,
  next: SheetPoint,
): SheetGeom {
  if (geom.type === "Point") {
    return { type: "Point", coordinates: next };
  }
  if (geom.type === "LineString") {
    const coordinates = geom.coordinates.map((point, i) => (i === index ? next : point));
    return { type: "LineString", coordinates };
  }
  const coordinates = geom.coordinates.map((path, ringIndex) => {
    if (ringIndex !== ring) {
      return path;
    }
    const closed =
      path.length > 1 &&
      path[0] &&
      path[path.length - 1] &&
      path[0][0] === path[path.length - 1]![0] &&
      path[0][1] === path[path.length - 1]![1];
    return path.map((point, i) => {
      if (i === index) {
        return next;
      }
      if (closed && index === 0 && i === path.length - 1) {
        return next;
      }
      if (closed && index === path.length - 1 && i === 0) {
        return next;
      }
      return point;
    });
  });
  return { type: "Polygon", coordinates };
}

export function translateSheetGeom(geom: SheetGeom, dx: number, dy: number): SheetGeom {
  const shift = (point: SheetPoint): SheetPoint => [point[0] + dx, point[1] + dy];
  if (geom.type === "Point") {
    return { type: "Point", coordinates: shift(geom.coordinates) };
  }
  if (geom.type === "LineString") {
    return { type: "LineString", coordinates: geom.coordinates.map(shift) };
  }
  return { type: "Polygon", coordinates: geom.coordinates.map((ring) => ring.map(shift)) };
}

export function sheetGeomTargets(geom: SheetGeom): SnapTarget {
  const vertices: SheetPoint[] = [];
  const edges: { start: SheetPoint; end: SheetPoint }[] = [];
  const addPath = (coords: readonly SheetPoint[], closed: boolean) => {
    for (const point of coords) {
      vertices.push(point);
    }
    const last = closed ? coords.length - 1 : coords.length - 1;
    const count = closed ? last : coords.length - 1;
    for (let i = 0; i < count; i += 1) {
      const start = coords[i];
      const end = coords[i + 1];
      if (start && end) {
        edges.push({ start, end });
      }
    }
  };
  if (geom.type === "Point") {
    vertices.push(geom.coordinates);
  } else if (geom.type === "LineString") {
    addPath(geom.coordinates, false);
  } else {
    for (const ring of geom.coordinates) {
      addPath(ring, true);
    }
  }
  return { vertices, edges };
}
