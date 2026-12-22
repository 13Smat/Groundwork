import "./canvas-env.js";

import { createCanvas, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";

import { ensurePdfWorker, getDocument, nodeDocumentParams } from "./pdfjs.js";

const MAX_SIDE = 1600;
const REGION = { r: 11, g: 110, b: 79 };

/** pdf.js image paints crash the Node canvas. ADR 0026 and ADR 0030. */
export class UnpaintableSheetError extends Error {
  constructor(pageKind: string) {
    super(
      `A ${pageKind} sheet cannot be painted on the server. Export it from the office page, which draws the sheet in the browser.`,
    );
    this.name = "UnpaintableSheetError";
  }
}

export type MarkupRegion = {
  name: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type MarkupGeometry =
  | { type: "LineString"; coordinates: [number, number][] }
  | { type: "Polygon"; coordinates: [number, number][][] }
  | { type: "Point"; coordinates: [number, number] };

export type SheetMarkup = {
  kind: string;
  label: string | null;
  geometry: MarkupGeometry;
};

export type MarkedSheetInput = {
  pdf: Buffer;
  pageIndex: number;
  pageKind: "vector" | "raster" | "mixed";
  widthPt: number;
  heightPt: number;
  regions: readonly MarkupRegion[];
  markups: readonly SheetMarkup[];
};

type Point = { x: number; y: number };

function pageScale(widthPt: number, heightPt: number): number {
  const longest = Math.max(widthPt, heightPt, 1);
  return Math.min(1, MAX_SIDE / longest);
}

async function paintPage(
  input: MarkedSheetInput,
  width: number,
  height: number,
  scale: number,
): Promise<{ canvas: Canvas; toCanvas: (x: number, y: number) => Point }> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  if (input.pageKind !== "vector") {
    throw new UnpaintableSheetError(input.pageKind);
  }
  const flip = (x: number, y: number): Point => ({
    x: x * scale,
    y: height - y * scale,
  });
  try {
    ensurePdfWorker();
    const doc = await getDocument(nodeDocumentParams(new Uint8Array(input.pdf))).promise;
    try {
      const page = await doc.getPage(input.pageIndex + 1);
      const viewport = page.getViewport({ scale: (page.userUnit || 1) * scale });
      await page.render({ canvasContext: context as never, viewport }).promise;
      return {
        canvas,
        toCanvas: (x, y) => {
          const [px, py] = viewport.convertToViewportPoint(x, y);
          return { x: px, y: py };
        },
      };
    } finally {
      await doc.destroy();
    }
  } catch {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    return { canvas, toCanvas: flip };
  }
}

function band(context: SKRSContext2D, x: number, y: number, w: number, h: number): void {
  context.fillStyle = `rgb(${REGION.r}, ${REGION.g}, ${REGION.b})`;
  const left = Math.round(x);
  const top = Math.round(y);
  const right = Math.round(x + w);
  const bottom = Math.round(y + h);
  const thick = 4;
  context.fillRect(left, top, Math.max(right - left, thick), thick);
  context.fillRect(left, bottom - thick, Math.max(right - left, thick), thick);
  context.fillRect(left, top, thick, Math.max(bottom - top, thick));
  context.fillRect(right - thick, top, thick, Math.max(bottom - top, thick));
}

function drawOverlays(
  context: SKRSContext2D,
  input: MarkedSheetInput,
  toCanvas: (x: number, y: number) => Point,
): void {
  context.font = "14px sans-serif";
  context.textBaseline = "top";
  for (const region of input.regions) {
    const a = toCanvas(region.minX, region.maxY);
    const b = toCanvas(region.maxX, region.minY);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    band(context, x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    context.fillStyle = `rgb(${REGION.r}, ${REGION.g}, ${REGION.b})`;
    context.fillText(region.name, Math.round(x) + 6, Math.round(y) + 6);
  }
  context.strokeStyle = "#9a3412";
  context.fillStyle = "#9a3412";
  context.lineWidth = 2;
  for (const markup of input.markups) {
    const geom = markup.geometry;
    if (geom.type === "Point") {
      const point = toCanvas(geom.coordinates[0], geom.coordinates[1]);
      context.beginPath();
      context.arc(point.x, point.y, 5, 0, Math.PI * 2);
      context.fill();
      if (markup.label) {
        context.fillText(markup.label, point.x + 8, point.y);
      }
      continue;
    }
    const ring = geom.type === "Polygon" ? (geom.coordinates[0] ?? []) : geom.coordinates;
    if (ring.length === 0) {
      continue;
    }
    context.beginPath();
    ring.forEach((pair, index) => {
      const point = toCanvas(pair[0], pair[1]);
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    });
    if (geom.type === "Polygon") {
      context.closePath();
    }
    context.stroke();
    const start = toCanvas(ring[0]?.[0] ?? 0, ring[0]?.[1] ?? 0);
    if (markup.label) {
      context.fillText(markup.label, start.x + 4, start.y + 4);
    }
  }
}

export function jpegPdf(
  jpeg: Buffer,
  widthPt: number,
  heightPt: number,
  pixelWidth: number,
  pixelHeight: number,
): Buffer {
  const content = `q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/Im0 Do\nQ\n`;
  const contentBytes = Buffer.from(content, "utf8");
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let cursor = 0;
  const push = (chunk: Buffer | string): void => {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    parts.push(bytes);
    cursor += bytes.length;
  };
  const object = (body: Buffer | string): void => {
    offsets.push(cursor);
    push(body);
  };
  push("%PDF-1.4\n");
  object("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  object("2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n");
  object(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>\nendobj\n`,
  );
  object(`4 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n${content}endstream\nendobj\n`);
  offsets.push(cursor);
  push(
    Buffer.from(
      `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      "utf8",
    ),
  );
  push(jpeg);
  push("\nendstream\nendobj\n");
  const xref = cursor;
  push(`xref\n0 6\n0000000000 65535 f \n`);
  for (const offset of offsets) {
    push(`${offset.toString().padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

export async function renderMarkedSheet(
  input: MarkedSheetInput,
): Promise<{ png: Buffer; pdf: Buffer }> {
  const scale = pageScale(input.widthPt, input.heightPt);
  const width = Math.max(1, Math.ceil(input.widthPt * scale));
  const height = Math.max(1, Math.ceil(input.heightPt * scale));
  const painted = await paintPage(input, width, height, scale);
  drawOverlays(painted.canvas.getContext("2d"), input, painted.toCanvas);
  const png = painted.canvas.toBuffer("image/png");
  const jpeg = painted.canvas.toBuffer("image/jpeg");
  return {
    png,
    pdf: jpegPdf(jpeg, input.widthPt, input.heightPt, width, height),
  };
}
