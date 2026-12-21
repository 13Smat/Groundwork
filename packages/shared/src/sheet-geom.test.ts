import { describe, expect, it } from "vitest";

import { feetToMeters, presetScaleUnitsPerPt } from "./planset-scale.js";
import type { SheetGeom } from "./planset-scale.js";
import {
  applySheetCutouts,
  flattenSheetGeom,
  moveSheetVertex,
  orthoPoint,
  pointInSheetGeom,
  quantityFromSheetMarkup,
  snapSheetPoint,
  translateSheetGeom,
  type SheetCurve,
} from "./sheet-geom.js";

const SCALE = presetScaleUnitsPerPt("1in=20ft");

function ft2(value_m2: number | null): number {
  return (value_m2 ?? 0) / (0.3048 * 0.3048);
}

describe("sheet markup quantities", () => {
  it("measures a 5 in by 2 in rectangle on a 1 inch = 20 ft sheet as 4,000 ft²", () => {
    const rect = quantityFromSheetMarkup(
      {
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
      SCALE,
    );
    expect(ft2(rect.value_m2)).toBeCloseTo(4000, 4);
  });

  it("subtracts a 50 ft² cutout from a 1,000 ft² bed", () => {
    // 1 ft = 3.6 pt at 1"=20'. 1,000 ft² is a 36 ft by 27.777... ft bed.
    const bedFt = { w: 40, h: 25 };
    const holeFt = { w: 10, h: 5 };
    const pt = 72 / 20;
    const shell: SheetGeom = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [bedFt.w * pt, 0],
          [bedFt.w * pt, bedFt.h * pt],
          [0, bedFt.h * pt],
          [0, 0],
        ],
      ],
    };
    const hole: SheetGeom = {
      type: "Polygon",
      coordinates: [
        [
          [10, 10],
          [10 + holeFt.w * pt, 10],
          [10 + holeFt.w * pt, 10 + holeFt.h * pt],
          [10, 10 + holeFt.h * pt],
          [10, 10],
        ],
      ],
    };
    const cut = applySheetCutouts(shell, [hole]);
    const quantity = quantityFromSheetMarkup(cut, SCALE);
    expect(ft2(quantity.value_m2)).toBeCloseTo(950, 4);
  });

  it("matches a flattened curved bed within 0.5%", () => {
    const geom: SheetGeom = {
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
    };
    const curves: SheetCurve[] = [{ ring: 0, segment: 1, kind: "quad", controls: [[108, 36]] }];
    const flattened = flattenSheetGeom(geom, curves);
    const fromMarkup = quantityFromSheetMarkup(geom, SCALE, curves);
    const fromFlat = quantityFromSheetMarkup(flattened, SCALE);
    expect(fromMarkup.value_m2).toBeCloseTo(fromFlat.value_m2 ?? 0, 8);
    const straight = quantityFromSheetMarkup(geom, SCALE);
    expect(ft2(fromMarkup.value_m2)).toBeGreaterThan(ft2(straight.value_m2));
    const length = quantityFromSheetMarkup(
      {
        type: "LineString",
        coordinates: [
          [0, 0],
          [72, 0],
        ],
      },
      SCALE,
      [{ ring: 0, segment: 0, kind: "quad", controls: [[36, 36]] }],
    );
    const chord = 72 * SCALE;
    expect(length.value_m ?? 0).toBeGreaterThan(chord);
    const again = quantityFromSheetMarkup(
      flattenSheetGeom(
        {
          type: "LineString",
          coordinates: [
            [0, 0],
            [72, 0],
          ],
        },
        [{ ring: 0, segment: 0, kind: "quad", controls: [[36, 36]] }],
      ),
      SCALE,
    );
    expect(
      Math.abs((length.value_m ?? 0) - (again.value_m ?? 0)) / (again.value_m ?? 1),
    ).toBeLessThan(0.005);
  });

  it("locks a drag to 45 degrees and snaps to a nearby vertex", () => {
    expect(orthoPoint([0, 0], [10, 1], true)[1]).toBeCloseTo(0, 6);
    const snapped = snapSheetPoint([10.2, 0.1], { vertices: [[10, 0]], edges: [] }, 1);
    expect(snapped).toEqual([10, 0]);
    expect(feetToMeters(20) / 72).toBeCloseTo(SCALE, 10);
  });

  it("moves a vertex and a whole polygon", () => {
    const square: SheetGeom = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
      ],
    };
    const moved = moveSheetVertex(square, 0, 1, [12, 0]);
    expect(moved.type === "Polygon" && moved.coordinates[0]?.[1]).toEqual([12, 0]);
    const shifted = translateSheetGeom(moved, 2, 3);
    expect(shifted.type === "Polygon" && shifted.coordinates[0]?.[0]).toEqual([2, 3]);
    expect(pointInSheetGeom([5, 5], shifted)).toBe(true);
  });
});
