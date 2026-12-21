import { OPS } from "./pdfjs.js";

const PATH_OPS = new Set<number>([
  OPS.constructPath,
  OPS.stroke,
  OPS.closeStroke,
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintSolidColorImageMask,
]);

export type PageKind = "vector" | "raster" | "mixed";

/**
 * Spec 12: path-op count vs image XObject coverage.
 * Mixed pages count as raster for snapping (part 2). This slice still stores mixed.
 */
export function classifyPage(fnArray: readonly number[]): PageKind {
  let paths = 0;
  let images = 0;
  for (const op of fnArray) {
    if (PATH_OPS.has(op)) {
      paths += 1;
    }
    if (IMAGE_OPS.has(op)) {
      images += 1;
    }
  }
  if (images > 0 && paths >= 3) {
    return "mixed";
  }
  if (images > 0 && paths < 3) {
    return "raster";
  }
  return "vector";
}

export function snappingTreatsAsRaster(kind: PageKind): boolean {
  return kind === "raster" || kind === "mixed";
}
