// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ScheduleReview, scheduleHighlightRect, type ScheduleDraftRow } from "./schedule-review";

afterEach(() => {
  cleanup();
});

describe("scheduleHighlightRect", () => {
  it("flips PDF user space into the viewer viewport", () => {
    const rect = scheduleHighlightRect({ x: 10, y: 20, width: 30, height: 40 }, (x, y) => [
      x,
      100 - y,
    ]);
    expect(rect).toEqual({ x: 10, y: 40, width: 30, height: 40 });
  });
});

describe("ScheduleReview", () => {
  it("shows a draft row and the no-text-layer message", () => {
    const row: ScheduleDraftRow = {
      id: "row-1",
      sheet_id: "sheet-1",
      row_index: 0,
      status: "draft",
      ambiguous: false,
      review_reason: null,
      quantity: "12.0000",
      symbol: "WO",
      botanical_name: "Quercus alba",
      common_name: "White Oak",
      size_label: "2.5 in cal",
      proposed_name: "White Oak",
      matched_takeoff_item_id: null,
      matched_catalog_item_id: null,
      match_confidence: null,
      bbox: { x: 72, y: 496, width: 400, height: 12 },
      accepted_measurement_id: null,
    };
    const { rerender } = render(
      <ScheduleReview
        sheet={{
          sheet_id: "sheet-1",
          page_index: 0,
          outcome: "extracted",
          message: null,
          rows: [row],
        }}
        selectedId={null}
        busy={false}
        onSelect={() => undefined}
        onExtract={() => undefined}
        onAccept={async () => undefined}
        onDismiss={async () => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "12 White Oak" })).toBeTruthy();
    rerender(
      <ScheduleReview
        sheet={{
          sheet_id: "sheet-1",
          page_index: 0,
          outcome: "no_text_layer",
          message: "no text layer",
          rows: [],
        }}
        selectedId={null}
        busy={false}
        onSelect={() => undefined}
        onExtract={() => undefined}
        onAccept={async () => undefined}
        onDismiss={async () => undefined}
      />,
    );
    expect(screen.getByText("no text layer")).toBeTruthy();
  });

  it("hides dismiss on an accepted row", () => {
    const row: ScheduleDraftRow = {
      id: "row-accepted",
      sheet_id: "sheet-1",
      row_index: 0,
      status: "accepted",
      ambiguous: false,
      review_reason: null,
      quantity: "12.0000",
      symbol: "WO",
      botanical_name: "Quercus alba",
      common_name: "White Oak",
      size_label: "2.5 in cal",
      proposed_name: "White Oak",
      matched_takeoff_item_id: "item-1",
      matched_catalog_item_id: null,
      match_confidence: null,
      bbox: { x: 72, y: 496, width: 400, height: 12 },
      accepted_measurement_id: "measurement-1",
    };
    render(
      <ScheduleReview
        sheet={{
          sheet_id: "sheet-1",
          page_index: 0,
          outcome: "extracted",
          message: null,
          rows: [row],
        }}
        selectedId="row-accepted"
        busy={false}
        onSelect={() => undefined}
        onExtract={() => undefined}
        onAccept={async () => undefined}
        onDismiss={async () => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(screen.getByRole("button", { name: "Accept" })).toHaveProperty("disabled", true);
  });
});
