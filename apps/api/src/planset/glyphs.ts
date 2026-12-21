import type { TextGlyph } from "@groundwork/shared";

type RawTextItem = {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
};

/** pdf.js text items, in PDF user space. Marked-content items have no string. */
export function glyphsFromTextItems(items: readonly unknown[]): TextGlyph[] {
  const glyphs: TextGlyph[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || !("str" in item)) {
      continue;
    }
    const raw = item as RawTextItem;
    const text = raw.str ?? "";
    if (text.trim() === "") {
      continue;
    }
    const transform = raw.transform ?? [];
    const a = transform[0] ?? 0;
    const b = transform[1] ?? 0;
    const x = transform[4] ?? 0;
    const y = transform[5] ?? 0;
    const width = Number.isFinite(raw.width) ? Math.max(raw.width ?? 0, 0) : 0;
    const font = Math.hypot(a, b);
    const height =
      Number.isFinite(raw.height) && (raw.height ?? 0) > 0
        ? (raw.height ?? font)
        : Math.max(font, 1);
    glyphs.push({
      text,
      x,
      y,
      width,
      height,
      rotated: Math.abs(b) > 0.25 * Math.max(Math.abs(a), 0.01),
    });
  }
  return glyphs;
}
