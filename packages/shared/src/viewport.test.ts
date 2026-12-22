import { describe, expect, it } from "vitest";

import { chooseScaleRegion, sheetAnchor, type ScaleRegion } from "./viewport.js";

function region(overrides: Partial<ScaleRegion> & Pick<ScaleRegion, "id">): ScaleRegion {
  return {
    minX: 0,
    minY: 0,
    maxX: 100,
    maxY: 100,
    priority: 0,
    nts: false,
    scaleState: "confirmed",
    scaleUnitsPerPt: 1,
    ...overrides,
  };
}

describe("chooseScaleRegion", () => {
  it("uses the smallest confirmed region and then the lower priority", () => {
    const large = region({ id: "large", maxX: 400, maxY: 400, scaleUnitsPerPt: 2 });
    const small = region({
      id: "small",
      minX: 10,
      minY: 10,
      maxX: 80,
      maxY: 90,
      scaleUnitsPerPt: 4,
    });
    const tieLow = region({
      id: "b-tie",
      minX: 0,
      minY: 0,
      maxX: 50,
      maxY: 40,
      priority: 1,
      scaleUnitsPerPt: 8,
    });
    const tieHigh = region({
      id: "a-tie",
      minX: 0,
      minY: 0,
      maxX: 40,
      maxY: 50,
      priority: 0,
      scaleUnitsPerPt: 9,
    });
    expect(chooseScaleRegion({ x: 40, y: 40 }, [large, small])).toEqual({
      status: "region",
      id: "small",
      scaleUnitsPerPt: 4,
    });
    expect(chooseScaleRegion({ x: 10, y: 10 }, [tieLow, tieHigh]).status).toBe("region");
    expect(chooseScaleRegion({ x: 10, y: 10 }, [tieLow, tieHigh])).toMatchObject({ id: "a-tie" });
    expect(chooseScaleRegion({ x: 500, y: 500 }, [large, small])).toEqual({ status: "sheet" });
  });

  it("skips an unconfirmed region and blocks on not-to-scale", () => {
    const pending = region({
      id: "pending",
      maxX: 20,
      maxY: 20,
      scaleState: "unset",
      scaleUnitsPerPt: null,
    });
    const confirmed = region({ id: "outer", maxX: 200, maxY: 200, scaleUnitsPerPt: 3 });
    expect(chooseScaleRegion({ x: 5, y: 5 }, [pending, confirmed])).toMatchObject({ id: "outer" });
    const nts = region({ id: "nts", maxX: 30, maxY: 30, nts: true });
    expect(chooseScaleRegion({ x: 5, y: 5 }, [nts, confirmed])).toMatchObject({
      status: "blocked",
      id: "nts",
    });
  });

  it("anchors a polygon on the exterior ring", () => {
    expect(
      sheetAnchor({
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
      }),
    ).toEqual({ x: 5, y: 5 });
  });
});
