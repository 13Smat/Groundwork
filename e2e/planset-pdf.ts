function pdfFromPages(pages: { width: number; height: number; stream: string }[]): Buffer {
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
    const contentId = add(
      `<< /Length ${Buffer.byteLength(page.stream, "binary")} >>\nstream\n${page.stream}\nendstream`,
    );
    pageIds.push(
      add(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
      ),
    );
  }
  objects[catalogId - 1] = "<< /Type /Catalog /Pages 2 0 R >>";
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
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "binary");
}

/** Synthetic one-page plan PDF. Generated in the test. Not a customer drawing. */
export function calibrationSheetPdf(): Buffer {
  const stream = [
    "0 0 0 RG 1 w",
    "72 200 m 432 200 l S",
    "72 280 m 432 280 l S",
    "72 72 468 648 re S",
    "BT /F1 12 Tf 72 740 Td",
    "(SITE PLAN) Tj",
    "0 -16 Td",
    "(SHEET C-101) Tj",
    "0 -16 Td",
    `(SCALE 1"=20') Tj`,
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream, "binary")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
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
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "binary");
}

/** Synthetic multi-page plan. Each label is drawn as text, for example `SHEET C-101`. Not a customer drawing. */
export function namedSheetPdf(labels: readonly string[]): Buffer {
  return pdfFromPages(
    labels.map((label) => ({
      width: 612,
      height: 792,
      stream: [
        "0 0 0 RG 1 w",
        "72 200 m 432 200 l S",
        "72 72 468 648 re S",
        "BT /F1 12 Tf 72 740 Td",
        `(${label}) Tj`,
        "0 -16 Td",
        `(SCALE 1"=20') Tj`,
        "ET",
      ].join("\n"),
    })),
  );
}

/** 80 ARCH E pages (36 in x 48 in). Synthetic. Not a customer drawing. */
export function archESetPdf(pageCount = 80): Buffer {
  const pages = [];
  for (let i = 0; i < pageCount; i += 1) {
    pages.push({
      width: 2592,
      height: 3456,
      stream: [
        "0 0 0 RG 1 w",
        "72 200 m 432 200 l S",
        "72 72 2448 3312 re S",
        "BT /F1 24 Tf 72 3380 Td",
        `(ARCH E SHEET ${i + 1}) Tj`,
        "ET",
      ].join("\n"),
    });
  }
  return pdfFromPages(pages);
}

function pdfEscape(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

/** Synthetic plant schedule. Generated in the test. Not a customer drawing. */
export function plantSchedulePdf(): Buffer {
  const cells: Array<[number, number, string]> = [
    [72, 700, "SHEET L-101"],
    [72, 676, "SCALE 1\"=20'"],
    [72, 560, "PLANT SCHEDULE"],
    [72, 520, "Qty"],
    [140, 520, "Symbol"],
    [220, 520, "Botanical Name"],
    [360, 520, "Common Name"],
    [490, 520, "Size"],
    [72, 496, "12"],
    [140, 496, "WO"],
    [220, 496, "Quercus alba"],
    [360, 496, "White Oak"],
    [490, 496, "2.5 in cal"],
    [72, 472, "8"],
    [140, 472, "RM"],
    [220, 472, "Acer rubrum"],
    [360, 472, "Red Maple"],
    [490, 472, "2 in cal"],
    [72, 448, "24"],
    [140, 448, "BL"],
    [220, 448, "Buxus microphylla"],
    [360, 448, "Boxwood"],
    [490, 448, "3 gal"],
  ];
  const stream = [
    "0 0 0 RG 1 w",
    "72 72 468 648 re S",
    "BT /F1 12 Tf",
    ...cells.map(([x, y, text]) => `1 0 0 1 ${x} ${y} Tm (${pdfEscape(text)}) Tj`),
    "ET",
  ].join("\n");
  return pdfFromPages([{ width: 612, height: 792, stream }]);
}
