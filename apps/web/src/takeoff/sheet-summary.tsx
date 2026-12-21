import type { SummaryItem, SummarySheet } from "./types";

export function sheetQuantity(item: SummaryItem, sheet?: SummarySheet): string {
  const display = sheet?.display ?? item.display;
  const count = sheet?.count ?? item.count;
  if (item.measure_kind === "count") {
    return String(count ?? 0);
  }
  if (item.measure_kind === "length") {
    return `${display.sum_ft ?? "—"} ft`;
  }
  return `${display.sum_ft2 ?? "—"} ft²`;
}

export function sheetUnit(item: SummaryItem): string {
  if (item.measure_kind === "count") {
    return "ea";
  }
  if (item.measure_kind === "length") {
    return "ft";
  }
  return "ft²";
}

export function SheetSummary({
  items,
  hiddenItemIds,
  onToggleItem,
  onLocate,
}: {
  items: readonly SummaryItem[];
  hiddenItemIds: ReadonlySet<string>;
  onToggleItem: (takeoffItemId: string) => void;
  onLocate: (sheetId: string, measurementIds: readonly string[]) => void;
}) {
  return (
    <section aria-label="Cross-sheet totals" className="flex flex-col gap-2">
      <h3 className="text-lg font-semibold">Cross-sheet totals</h3>
      {items.length === 0 ? (
        <p>Save measurements to see totals across every sheet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-base">
            <caption className="sr-only">Takeoff totals by item and sheet</caption>
            <thead>
              <tr>
                {["Show", "Item", "Total", "Unit", "Sheet", "Subtotal"].map((label) => (
                  <th key={label} scope="col" className="border-b border-line py-2 pr-3 text-left">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const sheets = item.sheets ?? [];
                const first = sheets[0];
                return (
                  <ItemRows
                    key={item.takeoff_item_id}
                    item={item}
                    sheets={sheets}
                    first={first}
                    shown={!hiddenItemIds.has(item.takeoff_item_id)}
                    onToggleItem={onToggleItem}
                    onLocate={onLocate}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ItemRows({
  item,
  sheets,
  first,
  shown,
  onToggleItem,
  onLocate,
}: {
  item: SummaryItem;
  sheets: readonly SummarySheet[];
  first: SummarySheet | undefined;
  shown: boolean;
  onToggleItem: (takeoffItemId: string) => void;
  onLocate: (sheetId: string, measurementIds: readonly string[]) => void;
}) {
  return (
    <>
      <tr className="border-t border-line">
        <td className="py-2 pr-3">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={shown}
            aria-label={`Show ${item.name}`}
            onChange={() => onToggleItem(item.takeoff_item_id)}
          />
        </td>
        <th scope="row" className="py-2 pr-3 font-semibold">
          {first ? (
            <button
              type="button"
              className="min-h-11 text-left font-semibold underline"
              onClick={() => onLocate(first.sheet_id, first.measurement_ids)}
            >
              {item.name}
            </button>
          ) : (
            item.name
          )}
        </th>
        <td className="py-2 pr-3">{sheetQuantity(item)}</td>
        <td className="py-2 pr-3">{sheetUnit(item)}</td>
        <td className="py-2 pr-3">{sheets.length === 0 ? "—" : `${sheets.length}`}</td>
        <td className="py-2 pr-3" />
      </tr>
      {sheets.map((sheet) => (
        <tr key={sheet.sheet_id}>
          <td />
          <td />
          <td />
          <td />
          <td className="py-1 pr-3">
            <button
              type="button"
              className="min-h-11 text-left underline"
              onClick={() => onLocate(sheet.sheet_id, sheet.measurement_ids)}
            >
              {sheet.name}
            </button>
          </td>
          <td className="py-1 pr-3">
            <button
              type="button"
              className="min-h-11 text-left underline"
              aria-label={`Open ${item.name} on ${sheet.name}`}
              onClick={() => onLocate(sheet.sheet_id, sheet.measurement_ids)}
            >
              {sheetQuantity(item, sheet)}
            </button>
          </td>
        </tr>
      ))}
    </>
  );
}
