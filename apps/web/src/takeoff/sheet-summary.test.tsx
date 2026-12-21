// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SheetSummary } from "./sheet-summary";
import type { SummaryItem } from "./types";

afterEach(() => {
  cleanup();
});

const item: SummaryItem = {
  takeoff_item_id: "item-1",
  name: "Pavement",
  measure_kind: "area",
  sum_m2: "130",
  sum_m: null,
  union_m2: null,
  union_m: null,
  count: null,
  overlap_count: 0,
  sheets: [
    {
      sheet_id: "sheet-1",
      name: "Sheet C-101",
      page_index: 0,
      sum_m2: "37",
      sum_m: null,
      count: null,
      measurement_ids: ["m-1"],
      display: { sum_ft2: "400", sum_yd2: "44.4", sum_acres: "0.009", sum_ft: null },
    },
    {
      sheet_id: "sheet-2",
      name: "Sheet C-102",
      page_index: 1,
      sum_m2: "93",
      sum_m: null,
      count: null,
      measurement_ids: ["m-2", "m-3"],
      display: { sum_ft2: "1000", sum_yd2: "111.1", sum_acres: "0.023", sum_ft: null },
    },
  ],
  display: {
    sum_ft2: "1400",
    sum_yd2: "155.6",
    sum_acres: "0.032",
    union_ft2: null,
    union_yd2: null,
    union_acres: null,
    sum_ft: null,
    union_ft: null,
  },
};

describe("cross-sheet summary", () => {
  it("opens a sheet subtotal and toggles item visibility", () => {
    const onLocate = vi.fn();
    const onToggleItem = vi.fn();
    render(
      <SheetSummary
        items={[item]}
        hiddenItemIds={new Set()}
        onToggleItem={onToggleItem}
        onLocate={onLocate}
      />,
    );
    expect(screen.getByRole("cell", { name: "1400 ft²" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open Pavement on Sheet C-102" }));
    expect(onLocate).toHaveBeenCalledWith("sheet-2", ["m-2", "m-3"]);
    fireEvent.click(screen.getByRole("button", { name: "Pavement" }));
    expect(onLocate).toHaveBeenCalledWith("sheet-1", ["m-1"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show Pavement" }));
    expect(onToggleItem).toHaveBeenCalledWith("item-1");
  });
});
