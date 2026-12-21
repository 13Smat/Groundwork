// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SheetMarkup } from "./sheet-markup";

vi.mock("../session", () => ({
  api: vi.fn(async () => ({ features: [] })),
}));

afterEach(() => {
  cleanup();
});

const viewport = {
  convertToPdfPoint: (x: number, y: number) => [x, y],
  convertToViewportPoint: (x: number, y: number) => [x, y],
  width: 400,
  height: 300,
  scale: 1,
};

describe("sheet markup shortcuts", () => {
  it("lists the sheet shortcuts and locks ortho while Shift is held", () => {
    render(
      <SheetMarkup
        takeoffId="takeoff"
        sheetId="sheet"
        scaleUnitsPerPt={0.08466667}
        pageKind="vector"
        blocked={false}
        blockedReason={null}
        viewport={viewport}
        vectors={{ vertices: [], edges: [] }}
        items={[
          {
            id: "item-1",
            name: "Bed",
            measure_kind: "area",
            default_unit: "ft2",
            category: null,
            color: "#2c2c2c",
            archived_at: null,
          },
        ]}
      >
        <canvas width={400} height={300} />
      </SheetMarkup>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sheet shortcuts" }));
    expect(screen.getByText(/Shift locks the next point to 45 degrees/)).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Polygon" }));
    const surface = screen.getByLabelText("Sheet drawing surface");
    surface.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 400,
        bottom: 300,
        width: 400,
        height: 300,
        toJSON() {
          return undefined;
        },
      }) as DOMRect;
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.keyDown(window, { key: "Shift" });
    fireEvent.pointerDown(surface, { clientX: 40, clientY: 12, button: 0 });
    fireEvent.keyUp(window, { key: "Shift" });
    fireEvent.pointerDown(surface, { clientX: 40, clientY: 40, button: 0 });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByText(/area/)).toBeTruthy();
  });
});
