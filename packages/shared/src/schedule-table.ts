/**
 * Text-layer schedule tables. Positions come from pdf.js getTextContent.
 * This module does not read pixels, call OCR, or send the page anywhere.
 */

export const NO_TEXT_LAYER = "no text layer";
export const AMBIGUOUS_LAYOUT = "The schedule layout is ambiguous and needs review.";
export const ROW_NEEDS_REVIEW = "A schedule row needs review.";

export type TextGlyph = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotated?: boolean;
};

export type ScheduleBBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ScheduleRow = {
  rowIndex: number;
  quantity: number | null;
  symbol: string | null;
  botanicalName: string | null;
  commonName: string | null;
  sizeLabel: string | null;
  proposedName: string | null;
  ambiguous: boolean;
  reviewReason: string | null;
  bbox: ScheduleBBox;
};

export type ScheduleOutcome = "extracted" | "no_text_layer" | "no_table" | "needs_review";

export type ScheduleExtraction = {
  outcome: ScheduleOutcome;
  message: string | null;
  rows: ScheduleRow[];
};

export type ScheduleNameMatch = {
  takeoffItemId: string | null;
  catalogItemId: string | null;
  confidence: number | null;
  ambiguous: boolean;
  reviewReason: string | null;
};

type Role = "qty" | "symbol" | "botanical" | "common" | "name" | "size";

const HEADER_ALIASES: Record<Role, readonly string[]> = {
  qty: ["quantity", "qty", "quant", "count", "#", "no"],
  symbol: ["symbol", "sym", "key", "code", "mark"],
  botanical: [
    "botanical name",
    "botanical",
    "latin name",
    "latin",
    "scientific name",
    "scientific",
  ],
  common: ["common name", "common"],
  name: ["plant name", "description", "material", "species", "item", "plant", "name"],
  size: ["caliper", "container", "height", "size", "cal", "ht", "spec"],
};

const NAME_ROLES: readonly Role[] = ["botanical", "common", "name"];

type Column = {
  role: Role;
  left: number;
  right: number;
  center: number;
};

type HeaderParse = { kind: "none" } | { kind: "ambiguous" } | { kind: "header"; columns: Column[] };

export function normalizeItemName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ +/g, " ");
}

export function extractScheduleTables(glyphs: readonly TextGlyph[]): ScheduleExtraction {
  const visible = glyphs.filter((glyph) => glyph.text.trim() !== "");
  if (visible.length === 0) {
    return { outcome: "no_text_layer", message: NO_TEXT_LAYER, rows: [] };
  }
  const lines = clusterLines(visible);
  let layoutAmbiguous = false;
  const tables: { index: number; columns: Column[] }[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const header = parseHeader(lines[index] ?? []);
    if (header.kind === "ambiguous") {
      layoutAmbiguous = true;
    }
    if (header.kind === "header") {
      tables.push({ index, columns: header.columns });
    }
  }
  if (layoutAmbiguous) {
    return { outcome: "needs_review", message: AMBIGUOUS_LAYOUT, rows: [] };
  }
  if (tables.length === 0) {
    return { outcome: "no_table", message: null, rows: [] };
  }
  const rows: ScheduleRow[] = [];
  for (let tableIndex = 0; tableIndex < tables.length; tableIndex += 1) {
    const table = tables[tableIndex];
    if (!table) {
      continue;
    }
    const end = tables[tableIndex + 1]?.index ?? lines.length;
    rows.push(...rowsForTable(lines, table.index, end, table.columns, rows.length));
  }
  if (rows.length === 0) {
    return { outcome: "no_table", message: null, rows: [] };
  }
  if (rows.some((row) => row.ambiguous)) {
    return { outcome: "needs_review", message: ROW_NEEDS_REVIEW, rows };
  }
  return { outcome: "extracted", message: null, rows };
}

export function matchScheduleNames(
  labels: readonly string[],
  takeoffItems: readonly { id: string; name: string; measureKind: string; archived?: boolean }[],
  catalogItems: readonly { id: string; name: string; archived?: boolean }[],
): ScheduleNameMatch {
  const wanted = labels.map((label) => normalizeItemName(label)).filter((label) => label !== "");
  const activeTakeoff = takeoffItems.filter((item) => !item.archived);
  const countHits = uniqueHits(
    wanted,
    activeTakeoff.filter((item) => item.measureKind === "count"),
  );
  const otherHits = uniqueHits(
    wanted,
    activeTakeoff.filter((item) => item.measureKind !== "count"),
  );
  const catalogHits = uniqueHits(
    wanted,
    catalogItems.filter((item) => !item.archived),
  );
  const catalogItemId = catalogHits.length === 1 ? (catalogHits[0] ?? null) : null;
  if (countHits.length > 1 || (countHits.length === 1 && otherHits.length > 0)) {
    return {
      takeoffItemId: null,
      catalogItemId,
      confidence: null,
      ambiguous: true,
      reviewReason: "The name matches more than one takeoff item.",
    };
  }
  if (countHits.length === 1) {
    return {
      takeoffItemId: countHits[0] ?? null,
      catalogItemId,
      confidence: 1,
      ambiguous: false,
      reviewReason: null,
    };
  }
  if (otherHits.length > 0) {
    return {
      takeoffItemId: null,
      catalogItemId,
      confidence: null,
      ambiguous: true,
      reviewReason: "The name matches a takeoff item that is not a count.",
    };
  }
  return {
    takeoffItemId: null,
    catalogItemId,
    confidence: null,
    ambiguous: false,
    reviewReason: null,
  };
}

function uniqueHits(
  wanted: readonly string[],
  items: readonly { id: string; name: string }[],
): string[] {
  const names = new Set(wanted);
  const hits = new Set<string>();
  for (const item of items) {
    if (names.has(normalizeItemName(item.name))) {
      hits.add(item.id);
    }
  }
  return [...hits];
}

function headerKey(text: string): string {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "#") {
    return "#";
  }
  return trimmed
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ +/g, " ");
}

function headerRole(text: string): Role | null {
  const key = headerKey(text);
  if (key === "") {
    return null;
  }
  for (const role of Object.keys(HEADER_ALIASES) as Role[]) {
    if (HEADER_ALIASES[role].includes(key)) {
      return role;
    }
  }
  return null;
}

function clusterLines(glyphs: readonly TextGlyph[]): TextGlyph[][] {
  const sorted = glyphs.slice().sort((left, right) => right.y - left.y || left.x - right.x);
  const lines: { y: number; glyphs: TextGlyph[] }[] = [];
  for (const glyph of sorted) {
    let best = -1;
    let bestDelta = Infinity;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!line) {
        continue;
      }
      const delta = Math.abs(line.y - glyph.y);
      const height = Math.max(line.glyphs[0]?.height ?? 0, glyph.height);
      const limit = Math.max(2, height * 0.45);
      if (delta <= limit && delta < bestDelta) {
        best = index;
        bestDelta = delta;
      }
    }
    if (best >= 0) {
      lines[best]?.glyphs.push(glyph);
    } else {
      lines.push({ y: glyph.y, glyphs: [glyph] });
    }
  }
  return lines
    .map((line) => mergeLineGlyphs(line.glyphs.slice().sort((left, right) => left.x - right.x)))
    .filter((line) => line.length > 0)
    .sort((left, right) => (right[0]?.y ?? 0) - (left[0]?.y ?? 0));
}

function mergeLineGlyphs(glyphs: readonly TextGlyph[]): TextGlyph[] {
  const merged: TextGlyph[] = [];
  for (const glyph of glyphs) {
    const text = glyph.text.trim();
    if (text === "") {
      continue;
    }
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...glyph, text });
      continue;
    }
    const gap = glyph.x - (prev.x + prev.width);
    const close = gap >= -1 && gap < 14;
    const joined = `${prev.text} ${text}`.replace(/ +/g, " ").trim();
    const joinsHeader = headerRole(joined) !== null;
    const bothHeaders = headerRole(prev.text) !== null && headerRole(text) !== null;
    if (close && (joinsHeader || !bothHeaders)) {
      const top = Math.max(prev.y + prev.height, glyph.y + glyph.height);
      const y = Math.min(prev.y, glyph.y);
      merged[merged.length - 1] = {
        text: joined,
        x: prev.x,
        y,
        width: glyph.x + glyph.width - prev.x,
        height: top - y,
        rotated: prev.rotated === true || glyph.rotated === true,
      };
    } else {
      merged.push({ ...glyph, text });
    }
  }
  return merged;
}

function parseHeader(glyphs: readonly TextGlyph[]): HeaderParse {
  const assigned: { role: Role; glyph: TextGlyph }[] = [];
  const seen = new Map<Role, number>();
  for (const glyph of glyphs) {
    const role = headerRole(glyph.text);
    if (!role) {
      continue;
    }
    assigned.push({ role, glyph });
    seen.set(role, (seen.get(role) ?? 0) + 1);
  }
  if (assigned.length === 0) {
    return { kind: "none" };
  }
  if (
    [...seen.values()].some((count) => count > 1) ||
    assigned.some((item) => item.glyph.rotated)
  ) {
    return { kind: "ambiguous" };
  }
  const roles = new Set(assigned.map((item) => item.role));
  const named = NAME_ROLES.some((role) => roles.has(role));
  if (!roles.has("qty") || !named) {
    return { kind: "none" };
  }
  const sorted = assigned.slice().sort((left, right) => left.glyph.x - right.glyph.x);
  for (let index = 1; index < sorted.length; index += 1) {
    const prev = sorted[index - 1]?.glyph;
    const next = sorted[index]?.glyph;
    if (!prev || !next) {
      continue;
    }
    if (prev.x + prev.width > next.x + 1) {
      return { kind: "ambiguous" };
    }
  }
  return {
    kind: "header",
    columns: sorted.map((item) => {
      const width = Math.max(item.glyph.width, 4);
      return {
        role: item.role,
        left: item.glyph.x,
        right: item.glyph.x + width,
        center: item.glyph.x + width / 2,
      };
    }),
  };
}

function rowsForTable(
  lines: readonly TextGlyph[][],
  start: number,
  end: number,
  columns: readonly Column[],
  rowIndex: number,
): ScheduleRow[] {
  const header = lines[start];
  if (!header?.[0]) {
    return [];
  }
  const rows: ScheduleRow[] = [];
  let previousY = header[0].y;
  const first = lines[start + 1];
  const firstGap = first?.[0] && start + 1 < end ? header[0].y - first[0].y : 24;
  const maxGap = Math.max(36, firstGap * 2.5);
  for (let index = start + 1; index < end; index += 1) {
    const line = lines[index];
    const anchor = line?.[0];
    if (!line || !anchor) {
      continue;
    }
    const gap = previousY - anchor.y;
    if (gap > maxGap) {
      break;
    }
    previousY = anchor.y;
    const row = readRow(line, columns, rowIndex + rows.length);
    if (row) {
      rows.push(row);
    }
  }
  return rows;
}

function columnRanges(columns: readonly Column[]): { left: number; right: number }[] {
  return columns.map((column, index) => {
    const prev = columns[index - 1];
    const next = columns[index + 1];
    return {
      left: prev ? (prev.center + column.center) / 2 : column.left - 48,
      right: next ? (column.center + next.center) / 2 : column.right + 120,
    };
  });
}

function assignGlyph(
  glyph: TextGlyph,
  columns: readonly Column[],
): { index: number; ambiguous: boolean } | null {
  const center = glyph.x + Math.max(glyph.width, 0) / 2;
  const ranges = columnRanges(columns);
  let best = -1;
  let bestEdge = Infinity;
  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    if (!range || center < range.left || center > range.right) {
      continue;
    }
    const edge = Math.min(center - range.left, range.right - center);
    if (edge < bestEdge) {
      best = index;
      bestEdge = edge;
    }
  }
  if (best < 0) {
    return null;
  }
  const range = ranges[best];
  const width = range ? range.right - range.left : 0;
  return { index: best, ambiguous: width > 0 && bestEdge < Math.min(6, width * 0.08) };
}

function readRow(
  glyphs: readonly TextGlyph[],
  columns: readonly Column[],
  rowIndex: number,
): ScheduleRow | null {
  const buckets = new Map<Role, string>();
  const ambiguousRoles = new Set<Role>();
  let hits = 0;
  for (const glyph of glyphs) {
    const assigned = assignGlyph(glyph, columns);
    if (!assigned) {
      continue;
    }
    const role = columns[assigned.index]?.role;
    if (!role) {
      continue;
    }
    hits += 1;
    if (assigned.ambiguous || glyph.rotated) {
      ambiguousRoles.add(role);
    }
    const text = glyph.text.trim();
    const previous = buckets.get(role);
    buckets.set(role, previous ? `${previous} ${text}` : text);
  }
  if (hits === 0) {
    return null;
  }
  const parsed = parseQuantity(buckets.get("qty") ?? "");
  const quantityAmbiguous = ambiguousRoles.has("qty");
  const botanicalName = buckets.get("botanical") ?? null;
  const commonName = buckets.get("common") ?? null;
  const itemName = buckets.get("name") ?? null;
  const proposedName = commonName || botanicalName || itemName || null;
  let reviewReason: string | null = null;
  if (ambiguousRoles.size > 0) {
    reviewReason = "This quantity is not in a single column.";
  } else if (!parsed || quantityAmbiguous) {
    reviewReason = "This row has no quantity.";
  } else if (!parsed.whole) {
    reviewReason = "The quantity is not a whole count.";
  } else if (!proposedName) {
    reviewReason = "This row has no name.";
  }
  return {
    rowIndex,
    quantity: parsed && !quantityAmbiguous ? parsed.value : null,
    symbol: buckets.get("symbol") ?? null,
    botanicalName,
    commonName,
    sizeLabel: buckets.get("size") ?? null,
    proposedName,
    ambiguous: reviewReason !== null,
    reviewReason,
    bbox: bboxFor(glyphs),
  };
}

function parseQuantity(text: string): { value: number; whole: boolean } | null {
  const match = /^(\d+(?:\.\d+)?)(?:\s*(?:ea|each))?$/i.exec(text.replace(/,/g, "").trim());
  if (!match?.[1]) {
    return null;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return { value, whole: Math.abs(value - Math.round(value)) < 1e-6 };
}

function bboxFor(glyphs: readonly TextGlyph[]): ScheduleBBox {
  const minX = Math.min(...glyphs.map((glyph) => glyph.x));
  const minY = Math.min(...glyphs.map((glyph) => glyph.y));
  const maxX = Math.max(...glyphs.map((glyph) => glyph.x + glyph.width));
  const maxY = Math.max(...glyphs.map((glyph) => glyph.y + glyph.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
