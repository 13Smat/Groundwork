// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../session";
import { SheetMarkup } from "./sheet-markup";

vi.mock("../session", () => ({
  api: vi.fn(async () => ({ features: [] })),
  apiBlob: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.mocked(api).mockResolvedValue({ features: [] });
});

const savedArea = {
  id: "m-1",
  geometry: {
    type: "Polygon" as const,
    coordinates: [
      [
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 30],
        [0, 0],
      ],
    ],
  },
  properties: {
    takeoff_item_id: "item-1",
    kind: "area" as const,
    sheet_id: "sheet",
    sheet_curves: [],
  },
};

function renderMarkup(
  props: Partial<{
    highlightIds: readonly string[];
    hiddenItemIds: ReadonlySet<string>;
  }> = {},
) {
  return render(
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
      highlightIds={props.highlightIds}
      hiddenItemIds={props.hiddenItemIds}
      focusToken={props.highlightIds?.join(",") ?? ""}
    >
      <canvas width={400} height={300} />
    </SheetMarkup>,
  );
}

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
    expect(document.querySelector("path")?.getAttribute("fill-rule")).toBe("evenodd");
  });

  it("ignores Space while a control is focused and still pans from the sheet", () => {
    renderMarkup();
    const select = screen.getByRole("combobox");
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    document.body.append(input, textarea);
    expect(fireEvent.keyDown(select, { code: "Space", key: " " })).toBe(true);
    expect(
      fireEvent.keyDown(screen.getByRole("button", { name: "Polygon" }), {
        code: "Space",
        key: " ",
      }),
    ).toBe(true);
    expect(fireEvent.keyDown(input, { code: "Space", key: " " })).toBe(true);
    expect(fireEvent.keyDown(textarea, { code: "Space", key: " " })).toBe(true);
    input.remove();
    textarea.remove();
    const surface = screen.getByLabelText("Sheet drawing surface");
    const clip = surface.parentElement;
    expect(clip?.getAttribute("data-sheet-pan")).toBe("0,0");
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(surface, { clientX: 40, clientY: 50 });
    expect(clip?.getAttribute("data-sheet-pan")).toBe("0,0");

    fireEvent.keyDown(window, { code: "Space", key: " " });
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(surface, { clientX: 40, clientY: 50 });
    expect(clip?.getAttribute("data-sheet-pan")).toBe("30,40");
  });

  it("highlights the requested markup and hides an item that is toggled off", async () => {
    vi.mocked(api).mockResolvedValue({
      features: [savedArea],
    });
    const { unmount } = renderMarkup({ highlightIds: ["m-1"] });
    const highlighted = await screen.findByText(/area/);
    expect(highlighted).toBeTruthy();
    expect(document.querySelector("path")?.getAttribute("data-highlighted")).toBe("true");
    expect(document.querySelector("path")?.getAttribute("fill-rule")).toBe("evenodd");
    unmount();

    renderMarkup({ hiddenItemIds: new Set(["item-1"]) });
    await screen.findByText(/area/);
    expect(document.querySelector("path")).toBeNull();
  });

  it("lists every scale region and shows a depth override", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (String(path).includes("/viewports")) {
        return {
          viewports: [
            {
              id: "v-untitled",
              name: "Untitled region",
              min_x: "0",
              min_y: "0",
              max_x: "10",
              max_y: "10",
              priority: 0,
              scale_state: "unset",
              scale_units_per_pt: null,
              nts: false,
            },
            {
              id: "v-drive",
              name: "Drive",
              min_x: "20",
              min_y: "20",
              max_x: "80",
              max_y: "80",
              priority: 0,
              scale_state: "confirmed",
              scale_units_per_pt: "1",
              nts: false,
            },
          ],
        };
      }
      return {
        features: [
          {
            ...savedArea,
            properties: { ...savedArea.properties, depth_override_in: "4.0000" },
          },
        ],
      };
    });
    renderMarkup();
    expect(await screen.findByText(/Untitled region/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Scale regions" })).toBeTruthy();
    expect(screen.getByText(/^Drive/)).toBeTruthy();
    expect(await screen.findByText(/depth 4 in/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Scale region" })).toBeTruthy();
  });

  it("shows the API error when a scale region rename fails", async () => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        throw new Error("That scale region was not found.");
      }
      if (String(path).includes("/viewports")) {
        return {
          viewports: [
            {
              id: "v-untitled",
              name: "Untitled region",
              min_x: "0",
              min_y: "0",
              max_x: "10",
              max_y: "10",
              priority: 0,
              scale_state: "unset",
              scale_units_per_pt: null,
              nts: false,
            },
          ],
        };
      }
      return { features: [] };
    });
    renderMarkup();
    expect(await screen.findByText(/Untitled region/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "That scale region was not found.",
    );
  });
});
