import { describe, expect, it } from "vitest";

import { vectorsFromOperatorList } from "./sheet-vectors";

const OPS = {
  constructPath: 91,
  moveTo: 13,
  lineTo: 14,
  curveTo: 15,
  rectangle: 19,
  transform: 12,
  save: 10,
  restore: 11,
};

describe("sheet vectors", () => {
  it("reads a stroked line from a constructPath operator", () => {
    const targets = vectorsFromOperatorList(
      [91],
      [
        [
          [13, 14],
          [72, 200, 432, 200],
          [72, 200, 432, 200],
        ],
      ],
      OPS,
    );
    expect(targets.edges).toEqual([{ start: [72, 200], end: [432, 200] }]);
  });
});
