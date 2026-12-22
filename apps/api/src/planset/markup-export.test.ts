import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";

import { buildPlanPdf, rasterSheetPdf } from "./pdf-fixture.js";
import { renderMarkedSheet, UnpaintableSheetError } from "./markup-export.js";

describe("marked sheet export", () => {
  it("draws a scale region on a PNG and embeds that image in a PDF", async () => {
    const pdf = buildPlanPdf([
      {
        kind: "vector",
        text: ["Sheet 1", `1"=20'`],
        lines: [{ x1: 0, y1: 0, x2: 360, y2: 0 }],
      },
    ]);
    const rendered = await renderMarkedSheet({
      pdf,
      pageIndex: 0,
      pageKind: "vector",
      widthPt: 612,
      heightPt: 792,
      regions: [{ name: "Drive", minX: 40, minY: 40, maxX: 200, maxY: 160 }],
      markups: [
        {
          kind: "area",
          label: "Bed",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [40, 40],
                [200, 40],
                [200, 160],
                [40, 160],
                [40, 40],
              ],
            ],
          },
        },
      ],
    });
    expect(rendered.png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const image = await loadImage(rendered.png);
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let green = false;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] === 11 && pixels[index + 1] === 110 && pixels[index + 2] === 79) {
        green = true;
        break;
      }
    }
    expect(green).toBe(true);
    const document = rendered.pdf.toString("latin1");
    expect(document.startsWith("%PDF")).toBe(true);
    expect(document).toContain("/Type /Page");
    expect(document).toContain("/Filter /DCTDecode");
    expect(rendered.pdf.includes(Buffer.from([0xff, 0xd8]))).toBe(true);
  });

  it("refuses a scanned sheet instead of returning a blank page", async () => {
    const input = {
      pdf: rasterSheetPdf(),
      pageIndex: 0,
      pageKind: "raster" as const,
      widthPt: 612,
      heightPt: 792,
      regions: [],
      markups: [],
    };
    await expect(renderMarkedSheet(input)).rejects.toBeInstanceOf(UnpaintableSheetError);
    await expect(
      renderMarkedSheet({ ...input, pageKind: "mixed", pdf: buildPlanPdf([{ kind: "mixed" }]) }),
    ).rejects.toThrow(/office page/);
  });
});
