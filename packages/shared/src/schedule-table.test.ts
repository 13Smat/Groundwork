import { describe, expect, it } from "vitest";

import {
  AMBIGUOUS_LAYOUT,
  NO_TEXT_LAYER,
  extractScheduleTables,
  matchScheduleNames,
  type TextGlyph,
} from "./schedule-table.js";

function glyph(text: string, x: number, y: number, width = 40, height = 12): TextGlyph {
  return { text, x, y, width, height };
}

const plantHeader: TextGlyph[] = [
  glyph("Qty", 72, 520, 24),
  glyph("Symbol", 140, 520, 48),
  glyph("Botanical Name", 220, 520, 110),
  glyph("Common Name", 360, 520, 90),
  glyph("Size", 490, 520, 30),
];

function plantRow(y: number, cells: [string, string, string, string, string]): TextGlyph[] {
  const [qty, symbol, botanical, common, size] = cells;
  return [
    glyph(qty, 72, y, 16),
    glyph(symbol, 140, y, 20),
    glyph(botanical, 220, y, 90),
    glyph(common, 360, y, 70),
    glyph(size, 490, y, 60),
  ];
}

describe("extractScheduleTables", () => {
  it("returns no text layer when the page has no glyphs", () => {
    expect(extractScheduleTables([])).toEqual({
      outcome: "no_text_layer",
      message: NO_TEXT_LAYER,
      rows: [],
    });
    expect(extractScheduleTables([glyph("   ", 10, 10, 8)])).toMatchObject({
      outcome: "no_text_layer",
      message: NO_TEXT_LAYER,
    });
  });

  it("reads a plant schedule into rows with quantities, names, and boxes", () => {
    const extracted = extractScheduleTables([
      glyph("PLANT SCHEDULE", 72, 560, 120),
      ...plantHeader,
      ...plantRow(496, ["12", "WO", "Quercus alba", "White Oak", "2.5 in cal"]),
      ...plantRow(472, ["8", "RM", "Acer rubrum", "Red Maple", "2 in cal"]),
      ...plantRow(448, ["24", "BL", "Buxus microphylla", "Boxwood", "3 gal"]),
    ]);
    expect(extracted.outcome).toBe("extracted");
    expect(
      extracted.rows.map((row) => [
        row.quantity,
        row.commonName,
        row.botanicalName,
        row.symbol,
        row.sizeLabel,
      ]),
    ).toEqual([
      [12, "White Oak", "Quercus alba", "WO", "2.5 in cal"],
      [8, "Red Maple", "Acer rubrum", "RM", "2 in cal"],
      [24, "Boxwood", "Buxus microphylla", "BL", "3 gal"],
    ]);
    const first = extracted.rows[0];
    expect(first?.bbox).toEqual({ x: 72, y: 496, width: 478, height: 12 });
    expect(first?.proposedName).toBe("White Oak");
    expect(first?.ambiguous).toBe(false);
  });

  it("reads a site schedule that uses item and quantity columns", () => {
    const extracted = extractScheduleTables([
      glyph("Qty", 72, 400, 24),
      glyph("Item", 180, 400, 30),
      glyph("Size", 360, 400, 30),
      glyph("4", 72, 376, 12),
      glyph("Catch basin", 180, 376, 80),
      glyph("24 in", 360, 376, 40),
    ]);
    expect(extracted.outcome).toBe("extracted");
    expect(extracted.rows).toHaveLength(1);
    expect(extracted.rows[0]).toMatchObject({
      quantity: 4,
      proposedName: "Catch basin",
      sizeLabel: "24 in",
      ambiguous: false,
    });
  });

  it("flags a header with two quantity columns instead of guessing", () => {
    const extracted = extractScheduleTables([
      glyph("Qty", 72, 500, 24),
      glyph("Quantity", 180, 500, 60),
      glyph("Name", 320, 500, 40),
      glyph("12", 72, 476, 16),
      glyph("15", 180, 476, 16),
      glyph("Shrub", 320, 476, 40),
    ]);
    expect(extracted.outcome).toBe("needs_review");
    expect(extracted.message).toBe(AMBIGUOUS_LAYOUT);
    expect(extracted.rows).toEqual([]);
  });

  it("flags a fractional quantity for review and keeps the number visible", () => {
    const extracted = extractScheduleTables([
      glyph("Qty", 72, 400, 24),
      glyph("Name", 180, 400, 40),
      glyph("12.5", 72, 376, 28),
      glyph("Shrub", 180, 376, 40),
    ]);
    expect(extracted.outcome).toBe("needs_review");
    expect(extracted.rows[0]).toMatchObject({
      quantity: 12.5,
      proposedName: "Shrub",
      ambiguous: true,
      reviewReason: "The quantity is not a whole count.",
    });
  });

  it("ignores prose that is not a table", () => {
    const extracted = extractScheduleTables([
      glyph("SITE PLAN", 72, 700, 80),
      glyph("SHEET L-101", 72, 680, 90),
      glyph("See landscape notes.", 72, 640, 140),
    ]);
    expect(extracted.outcome).toBe("no_table");
    expect(extracted.rows).toEqual([]);
  });
});

describe("matchScheduleNames", () => {
  const takeoff = [
    { id: "oak", name: "White Oak", measureKind: "count" },
    { id: "lawn", name: "Lawn", measureKind: "area" },
    { id: "old", name: "Retired shrub", measureKind: "count", archived: true },
  ];
  const catalog = [{ id: "maple", name: "Red Maple" }];

  it("matches a count item and a catalog item on the normalized name", () => {
    expect(matchScheduleNames(["White Oak"], takeoff, catalog)).toEqual({
      takeoffItemId: "oak",
      catalogItemId: null,
      confidence: 1,
      ambiguous: false,
      reviewReason: null,
    });
    expect(matchScheduleNames(["red maple"], takeoff, catalog).catalogItemId).toBe("maple");
    expect(matchScheduleNames(["Maple"], takeoff, catalog).takeoffItemId).toBeNull();
  });

  it("does not attach a count to an area item", () => {
    expect(matchScheduleNames(["Lawn"], takeoff, catalog)).toMatchObject({
      takeoffItemId: null,
      ambiguous: true,
      reviewReason: "The name matches a takeoff item that is not a count.",
    });
  });

  it("flags two count items that share the extracted name", () => {
    const match = matchScheduleNames(
      ["White Oak", "Quercus alba"],
      [
        { id: "a", name: "White Oak", measureKind: "count" },
        { id: "b", name: "Quercus alba", measureKind: "count" },
      ],
      [],
    );
    expect(match).toMatchObject({
      takeoffItemId: null,
      ambiguous: true,
      reviewReason: "The name matches more than one takeoff item.",
    });
  });
});
