import { sql, type Transaction } from "kysely";

import type { Database } from "../db/types.js";
import type { SummaryItem } from "./data.js";

type Trx = Transaction<Database>;

type CsvRow = {
  section: string;
  takeoff_item_id: string;
  takeoff_item: string;
  kind: string;
  measurement_id: string;
  sheet: string;
  page: string;
  quantity: string;
  unit: string;
  depth_override_in: string;
  scale_region: string;
  label: string;
};

const COLUMNS: (keyof CsvRow)[] = [
  "section",
  "takeoff_item_id",
  "takeoff_item",
  "kind",
  "measurement_id",
  "sheet",
  "page",
  "quantity",
  "unit",
  "depth_override_in",
  "scale_region",
  "label",
];

const NUMERIC_COLUMNS = new Set<keyof CsvRow>(["page", "quantity", "depth_override_in"]);

/** Text cells that start with a formula trigger are prefixed so a spreadsheet stores them as text. */
export function formatCsvCell(value: string, column: keyof CsvRow | string): string {
  let text = value;
  if (!NUMERIC_COLUMNS.has(column as keyof CsvRow) && /^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function line(row: CsvRow): string {
  return COLUMNS.map((column) => formatCsvCell(row[column], column)).join(",");
}

function totalQuantity(item: SummaryItem): { quantity: string; unit: string } {
  if (item.measure_kind === "area") {
    return { quantity: item.sum_m2 ?? "0", unit: "m2" };
  }
  if (item.measure_kind === "length") {
    return { quantity: item.sum_m ?? "0", unit: "m" };
  }
  return { quantity: item.count === null ? "0" : String(item.count), unit: "ea" };
}

export async function measurementsCsv(
  trx: Trx,
  takeoffId: string,
  items: readonly SummaryItem[],
): Promise<string> {
  const result = await sql<{
    id: string;
    kind: string;
    value_m2: string | null;
    value_m: string | null;
    count: number | null;
    label: string | null;
    depth_override_in: string | null;
    takeoff_item_id: string;
    takeoff_item: string;
    sheet: string | null;
    page_index: number | null;
    scale_region: string | null;
  }>`
    select
      m.id::text as id,
      m.kind,
      m.value_m2::text as value_m2,
      m.value_m::text as value_m,
      m.count,
      m.label,
      m.depth_override_in::text as depth_override_in,
      ti.id::text as takeoff_item_id,
      ti.name as takeoff_item,
      s.name as sheet,
      s.page_index,
      v.name as scale_region
    from measurement m
    join takeoff_item ti on ti.id = m.takeoff_item_id
    left join planset_sheet s on s.id = m.sheet_id
    left join sheet_viewport v on v.id = m.viewport_id
    where m.takeoff_id = ${takeoffId}::uuid
    order by ti.name, s.page_index nulls last, m.id
  `.execute(trx);
  const rows: CsvRow[] = result.rows.map((row) => {
    const quantity =
      row.kind === "area"
        ? (row.value_m2 ?? "0")
        : row.kind === "length"
          ? (row.value_m ?? "0")
          : String(row.count ?? 0);
    const unit = row.kind === "area" ? "m2" : row.kind === "length" ? "m" : "ea";
    return {
      section: "measurement",
      takeoff_item_id: row.takeoff_item_id,
      takeoff_item: row.takeoff_item,
      kind: row.kind,
      measurement_id: row.id,
      sheet: row.sheet ?? "",
      page: row.page_index === null ? "" : String(row.page_index),
      quantity,
      unit,
      depth_override_in: row.depth_override_in ?? "",
      scale_region: row.scale_region ?? "",
      label: row.label ?? "",
    };
  });
  for (const item of items) {
    const total = totalQuantity(item);
    rows.push({
      section: "total",
      takeoff_item_id: item.takeoff_item_id,
      takeoff_item: item.name,
      kind: item.measure_kind,
      measurement_id: "",
      sheet: "",
      page: "",
      quantity: total.quantity,
      unit: total.unit,
      depth_override_in: "",
      scale_region: "",
      label: "",
    });
  }
  return [COLUMNS.join(","), ...rows.map(line)].join("\n");
}
