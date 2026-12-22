export type ExportPoint = readonly [number, number];

export type ExportRegion = {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ExportMarkup = {
  label: string;
  point: ExportPoint | null;
  rings: readonly (readonly ExportPoint[])[];
  closed: boolean;
};

export type SheetExportScene = {
  regions: readonly ExportRegion[];
  markups: readonly ExportMarkup[];
};

const REGION = "rgb(11, 110, 79)";
const MARKUP = "#9a3412";

/** Draw scale regions, outlines, cutout rings, and labels in viewport pixels. */
export function drawSheetExport(context: CanvasRenderingContext2D, scene: SheetExportScene): void {
  context.font = "14px sans-serif";
  context.textBaseline = "top";
  context.lineWidth = 4;
  context.strokeStyle = REGION;
  context.fillStyle = REGION;
  for (const region of scene.regions) {
    context.strokeRect(region.x, region.y, region.width, region.height);
    context.fillText(region.name, region.x + 6, region.y + 6);
  }
  context.lineWidth = 2;
  context.strokeStyle = MARKUP;
  context.fillStyle = MARKUP;
  for (const markup of scene.markups) {
    if (markup.point) {
      context.beginPath();
      context.arc(markup.point[0], markup.point[1], 5, 0, Math.PI * 2);
      context.fill();
      context.fillText(markup.label, markup.point[0] + 8, markup.point[1]);
      continue;
    }
    context.beginPath();
    for (const ring of markup.rings) {
      ring.forEach((point, index) => {
        if (index === 0) {
          context.moveTo(point[0], point[1]);
        } else {
          context.lineTo(point[0], point[1]);
        }
      });
      if (markup.closed) {
        context.closePath();
      }
    }
    context.stroke();
    const start = markup.rings[0]?.[0];
    if (start) {
      context.fillText(markup.label, start[0] + 4, start[1] + 4);
    }
  }
}

export function paintMarkedSheet(
  source: CanvasImageSource & { width: number; height: number },
  scene: SheetExportScene,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not draw the sheet.");
  }
  context.drawImage(source, 0, 0);
  drawSheetExport(context, scene);
  return canvas;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** One-page PDF that embeds a JPEG. Built locally. No external PDF service. */
export function jpegPdf(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const encoder = new TextEncoder();
  const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ\n`;
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let cursor = 0;
  const push = (chunk: Uint8Array | string): void => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    cursor += bytes.length;
  };
  const object = (body: string): void => {
    offsets.push(cursor);
    push(body);
  };
  push("%PDF-1.4\n");
  object("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  object("2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n");
  object(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>\nendobj\n`,
  );
  object(
    `4 0 obj\n<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`,
  );
  offsets.push(cursor);
  push(
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  );
  push(jpeg);
  push("\nendstream\nendobj\n");
  const xref = cursor;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (const offset of offsets) {
    push(`${offset.toString().padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return concat(parts);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function canvasJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not encode the sheet."));
          return;
        }
        blob
          .arrayBuffer()
          .then((buffer) => resolve(new Uint8Array(buffer)))
          .catch(reject);
      },
      "image/jpeg",
      0.92,
    );
  });
}
