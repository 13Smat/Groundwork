import { describe, expect, it } from "vitest";

import {
  calibrateScale,
  disagreesByMoreThan,
  feetToMeters,
  measureLengthM,
  measuringBlockedReason,
  parseScaleText,
  percentDelta,
  presetScaleUnitsPerPt,
  quantityFromSheetGeom,
  rescaleQuantity,
  sheetNameFromText,
  summarizeQuantities,
} from "./planset-scale.js";

describe("plan-set scale", () => {
  it("calibrates a 360 pt line as 100 ft and measures a second 360 pt line within 0.5%", () => {
    const scale = calibrateScale({
      a: { x: 72, y: 200 },
      b: { x: 432, y: 200 },
      length: 100,
      unit: "ft",
    });
    const second = measureLengthM({ x: 72, y: 280 }, { x: 432, y: 280 }, scale);
    const feet = second / 0.3048;
    expect(Math.abs(feet - 100) / 100).toBeLessThan(0.005);
    expect(feet).toBeCloseTo(100, 5);
  });

  it("stores the second-dimension variance and flags a miss above 2%", () => {
    const scale = presetScaleUnitsPerPt("1in=20ft");
    const measured = measureLengthM({ x: 0, y: 0 }, { x: 360, y: 0 }, scale);
    const known = feetToMeters(100);
    expect(percentDelta(measured, known)).toBeLessThan(0.01);
    const wrong = feetToMeters(110);
    expect(percentDelta(measured, wrong)).toBeGreaterThan(2);
    expect(disagreesByMoreThan(scale, presetScaleUnitsPerPt("1in=10ft"))).toBe(true);
  });

  it("reads imperial and ratio scales and flags mixed title-block text", () => {
    const mixed = parseScaleText(`SITE PLAN  1"=20'   DETAIL  1"=10'`);
    expect(mixed.mixed).toBe(true);
    expect(mixed.labels).toEqual([`1"=20'`, `1"=10'`]);
    const ratio = parseScaleText("SCALE 1:240");
    expect(ratio.suggestedUnitsPerPt).toBeCloseTo(presetScaleUnitsPerPt("1:240"), 10);
    expect(parseScaleText("NOT TO SCALE").nts).toBe(true);
  });

  it("names a sheet from the title block or falls back to Sheet N", () => {
    expect(sheetNameFromText("SITE PLAN SHEET C-101", 0)).toBe("Sheet C-101");
    expect(sheetNameFromText("no title", 2)).toBe("Sheet 3");
  });

  it("recomputes sheet quantities when scale changes", () => {
    const scale = presetScaleUnitsPerPt("1in=20ft");
    const rect = quantityFromSheetGeom(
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
      scale,
    );
    // 5 in x 2 in at 1"=20' is 100 ft x 40 ft = 4,000 ft².
    expect((rect.value_m2 ?? 0) / (0.3048 * 0.3048)).toBeCloseTo(4000, 4);
    const next = rescaleQuantity(rect, scale, scale * 2);
    expect((next.value_m2 ?? 0) / (rect.value_m2 ?? 1)).toBeCloseTo(4, 8);
    const before = summarizeQuantities([rect]);
    const after = summarizeQuantities([next]);
    expect(after.area_m2).toBeGreaterThan(before.area_m2);
  });

  it("blocks measuring until scale is confirmed and on NTS sheets", () => {
    expect(
      measuringBlockedReason({ status: "ready", scaleState: "suggested", nts: false }),
    ).toMatch(/Confirm/);
    expect(measuringBlockedReason({ status: "ready", scaleState: "confirmed", nts: true })).toMatch(
      /not to scale/,
    );
    expect(measuringBlockedReason({ status: "ready", scaleState: "confirmed", nts: false })).toBe(
      null,
    );
  });
});
