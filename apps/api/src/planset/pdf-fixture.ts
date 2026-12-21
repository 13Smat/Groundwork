/**
 * Synthetic plan PDFs for tests. These are generated in code. They are not
 * customer drawings.
 */

export type FixturePage = {
  kind: "vector" | "raster" | "mixed";
  width?: number;
  height?: number;
  rotate?: 0 | 90 | 180 | 270;
  userUnit?: number;
  text?: string[];
  /** Absolute text positions in PDF user space. Origin is the bottom left. */
  cells?: { x: number; y: number; text: string; size?: number }[];
  lines?: { x1: number; y1: number; x2: number; y2: number }[];
};

function pdfEscape(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function contentStream(page: FixturePage): string {
  const width = page.width ?? 612;
  const height = page.height ?? 792;
  const parts: string[] = [];
  if (page.kind === "raster" || page.kind === "mixed") {
    parts.push(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`);
  }
  if (page.kind === "vector" || page.kind === "mixed") {
    parts.push("0 0 0 RG 1 w");
    const lines = page.lines ?? [
      { x1: 72, y1: 200, x2: 432, y2: 200 },
      { x1: 72, y1: 280, x2: 432, y2: 280 },
    ];
    for (const line of lines) {
      parts.push(`${line.x1} ${line.y1} m ${line.x2} ${line.y2} l S`);
    }
    parts.push("72 72 468 648 re S");
  }
  const text = page.text ?? [];
  const cells = page.cells ?? [];
  if (text.length > 0 || cells.length > 0) {
    parts.push("BT");
    if (text.length > 0) {
      parts.push("/F1 12 Tf 72 740 Td");
      text.forEach((line, index) => {
        if (index > 0) {
          parts.push("0 -16 Td");
        }
        parts.push(`(${pdfEscape(line)}) Tj`);
      });
    }
    let size = -1;
    for (const cell of cells) {
      const font = cell.size ?? 12;
      if (font !== size) {
        parts.push(`/F1 ${font} Tf`);
        size = font;
      }
      parts.push(`1 0 0 1 ${cell.x} ${cell.y} Tm (${pdfEscape(cell.text)}) Tj`);
    }
    parts.push("ET");
  }
  return parts.join("\n");
}

/** Build a PDF 1.4 file with one object graph and a classic xref table. */
export function buildPlanPdf(pages: readonly FixturePage[]): Buffer {
  if (pages.length === 0) {
    throw new Error("A fixture PDF needs at least one page.");
  }
  const objects: string[] = [];
  const add = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = add("CATALOG");
  const pagesId = add("PAGES");
  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds: number[] = [];

  for (const page of pages) {
    const stream = contentStream(page);
    const contentId = add(
      `<< /Length ${Buffer.byteLength(stream, "binary")} >>\nstream\n${stream}\nendstream`,
    );
    const width = page.width ?? 612;
    const height = page.height ?? 792;
    const rotate = page.rotate ?? 0;
    const userUnit = page.userUnit ?? 1;
    const imageId = page.kind === "raster" || page.kind === "mixed" ? objects.length + 2 : null;
    const xobject = imageId ? `/XObject << /Im0 ${imageId} 0 R >>` : "";
    const pageId = add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate} /UserUnit ${userUnit} /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> ${xobject} >> >>`,
    );
    pageIds.push(pageId);
    if (imageId) {
      const pixels = Buffer.from([220, 40, 40, 40, 180, 40, 40, 40, 200, 200, 200, 40]);
      add(
        `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n${pixels.toString("binary")}\nendstream`,
      );
    }
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let body = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, "binary"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "binary");
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "binary");
}

export function calibrationSheetPdf(): Buffer {
  return buildPlanPdf([
    {
      kind: "vector",
      text: ["SITE PLAN", "SHEET C-101", `SCALE 1"=20'`, "100'-0\"", "100'-0\""],
      lines: [
        { x1: 72, y1: 200, x2: 432, y2: 200 },
        { x1: 72, y1: 280, x2: 432, y2: 280 },
      ],
    },
  ]);
}

export function detectorFixturePdf(): Buffer {
  const pages: FixturePage[] = [];
  for (let i = 0; i < 10; i += 1) {
    pages.push({
      kind: "vector",
      text: [`VECTOR PAGE ${i + 1}`, `SHEET V-${i + 1}`],
    });
  }
  for (let i = 0; i < 10; i += 1) {
    pages.push({
      kind: "raster",
      text: [`RASTER PAGE ${i + 1}`],
    });
  }
  return buildPlanPdf(pages);
}

export function rotatedSheetPdf(): Buffer {
  return buildPlanPdf([
    {
      kind: "vector",
      rotate: 90,
      userUnit: 2,
      text: ["SITE PLAN", "SHEET R-1"],
    },
  ]);
}

export function mixedScalePdf(): Buffer {
  return buildPlanPdf([
    {
      kind: "vector",
      text: ["SITE PLAN", `SCALE 1"=20'`, `DETAIL 1"=10'`],
    },
    {
      kind: "vector",
      text: ["ENLARGED PLAN", "NOT TO SCALE"],
    },
  ]);
}

/** Synthetic plant schedule. Generated in code. Not a customer drawing. */
export function plantSchedulePdf(): Buffer {
  const row = (y: number, cells: readonly string[]) => [
    { x: 72, y, text: cells[0] ?? "" },
    { x: 140, y, text: cells[1] ?? "" },
    { x: 220, y, text: cells[2] ?? "" },
    { x: 360, y, text: cells[3] ?? "" },
    { x: 490, y, text: cells[4] ?? "" },
  ];
  return buildPlanPdf([
    {
      kind: "vector",
      lines: [],
      cells: [
        { x: 72, y: 700, text: "SHEET L-101" },
        { x: 72, y: 676, text: `SCALE 1"=20'` },
        { x: 72, y: 560, text: "PLANT SCHEDULE" },
        { x: 72, y: 520, text: "Qty" },
        { x: 140, y: 520, text: "Symbol" },
        { x: 220, y: 520, text: "Botanical Name" },
        { x: 360, y: 520, text: "Common Name" },
        { x: 490, y: 520, text: "Size" },
        ...row(496, ["12", "WO", "Quercus alba", "White Oak", "2.5 in cal"]),
        ...row(472, ["8", "RM", "Acer rubrum", "Red Maple", "2 in cal"]),
        ...row(448, ["24", "BL", "Buxus microphylla", "Boxwood", "3 gal"]),
      ],
    },
  ]);
}

/** Synthetic scanned page with an image and no text operators. Not a customer drawing. */
export function rasterSheetPdf(): Buffer {
  return buildPlanPdf([{ kind: "raster" }]);
}

/** Two quantity columns. The extractor must flag this instead of picking one. */
export function ambiguousSchedulePdf(): Buffer {
  return buildPlanPdf([
    {
      kind: "vector",
      lines: [],
      cells: [
        { x: 72, y: 500, text: "Qty" },
        { x: 180, y: 500, text: "Quantity" },
        { x: 320, y: 500, text: "Name" },
        { x: 72, y: 476, text: "12" },
        { x: 180, y: 476, text: "15" },
        { x: 320, y: 476, text: "Shrub" },
      ],
    },
  ]);
}

/** Password-protected PDFs carry an Encrypt dictionary. pdf.js refuses them without a password. */
export function passwordProtectedPdf(): Buffer {
  const plain = calibrationSheetPdf().toString("binary");
  const encrypt =
    "trailer\n<< /Size 8 /Root 1 0 R /Encrypt << /Filter /Standard /V 1 /R 2 /O (xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx) /U (yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy) /P -4 >> >>\n";
  return Buffer.from(plain.replace(/trailer\n<<[^>]+>>\n/, encrypt), "binary");
}
