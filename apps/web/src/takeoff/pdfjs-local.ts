import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/** pdf.js worker, fonts, and cmaps stay on this origin. ADR 0026. */
export async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

export function localPdfDocumentParams(data: Uint8Array) {
  return {
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    useSystemFonts: false,
  };
}
