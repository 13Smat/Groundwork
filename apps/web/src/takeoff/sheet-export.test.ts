import { describe, expect, it } from "vitest";

import { drawSheetExport, jpegPdf, type ExportMarkup } from "./sheet-export";

function recorder() {
  const calls: string[] = [];
  return {
    calls,
    context: {
      font: "",
      textBaseline: "top" as CanvasTextBaseline,
      lineWidth: 0,
      strokeStyle: "",
      fillStyle: "",
      beginPath: () => calls.push("begin"),
      moveTo: (x: number, y: number) => calls.push(`M ${x} ${y}`),
      lineTo: (x: number, y: number) => calls.push(`L ${x} ${y}`),
      closePath: () => calls.push("Z"),
      stroke: () => calls.push("stroke"),
      fill: () => calls.push("fill"),
      arc: () => calls.push("arc"),
      strokeRect: () => calls.push("rect"),
      fillText: (text: string) => calls.push(`text ${text}`),
    },
  };
}

describe("browser sheet export", () => {
  it("strokes the outer ring and the cutout, and labels the region", () => {
    const drawn = recorder();
    const area: ExportMarkup = {
      label: "Bed",
      point: null,
      closed: true,
      rings: [
        [
          [0, 0],
          [40, 0],
          [40, 30],
        ],
        [
          [10, 10],
          [20, 10],
          [20, 20],
        ],
      ],
    };
    drawSheetExport(drawn.context as unknown as CanvasRenderingContext2D, {
      regions: [{ name: "Drive", x: 4, y: 6, width: 80, height: 50 }],
      markups: [area],
    });
    expect(drawn.calls).toContain("rect");
    expect(drawn.calls).toContain("text Drive");
    expect(drawn.calls).toContain("text Bed");
    expect(drawn.calls.filter((call) => call === "Z")).toHaveLength(2);
    expect(drawn.calls).toContain("M 10 10");
    expect(drawn.calls).toContain("stroke");
  });

  it("builds a one-page PDF around a JPEG", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = jpegPdf(jpeg, 20, 10);
    const text = new TextDecoder().decode(pdf);
    expect(text.startsWith("%PDF")).toBe(true);
    expect(text).toContain("/Type /Page");
    expect(text).toContain("/Filter /DCTDecode");
    expect(pdf.includes(0xff)).toBe(true);
    expect(pdf.includes(0xd8)).toBe(true);
  });
});
