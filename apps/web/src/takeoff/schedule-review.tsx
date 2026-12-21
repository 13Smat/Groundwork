import { Button, TextField } from "@groundwork/ui";
import { useState } from "react";

export type ScheduleBBox = { x: number; y: number; width: number; height: number };

export type ScheduleDraftRow = {
  id: string;
  sheet_id: string;
  row_index: number;
  status: "draft" | "accepted" | "dismissed";
  ambiguous: boolean;
  review_reason: string | null;
  quantity: string | null;
  symbol: string | null;
  botanical_name: string | null;
  common_name: string | null;
  size_label: string | null;
  proposed_name: string | null;
  matched_takeoff_item_id: string | null;
  matched_catalog_item_id: string | null;
  match_confidence: number | null;
  bbox: ScheduleBBox;
  accepted_measurement_id: string | null;
};

export type ScheduleSheet = {
  sheet_id: string;
  page_index: number;
  outcome: "extracted" | "no_text_layer" | "no_table" | "needs_review";
  message: string | null;
  rows: ScheduleDraftRow[];
};

export function displayedQuantity(quantity: string | null): string {
  if (!quantity) {
    return "";
  }
  const value = Number(quantity);
  if (!Number.isFinite(value)) {
    return quantity;
  }
  return Number.isInteger(value) ? String(value) : quantity;
}

/** PDF user space has y up. The viewer viewport has y down. */
export function scheduleHighlightRect(
  bbox: ScheduleBBox,
  convert: (x: number, y: number) => number[],
): ScheduleBBox | null {
  const corners = [
    convert(bbox.x, bbox.y),
    convert(bbox.x + bbox.width, bbox.y),
    convert(bbox.x, bbox.y + bbox.height),
    convert(bbox.x + bbox.width, bbox.y + bbox.height),
  ];
  const xs = corners.map((point) => point[0] ?? Number.NaN);
  const ys = corners.map((point) => point[1] ?? Number.NaN);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    return null;
  }
  return { x, y, width, height };
}

export function ScheduleReview({
  sheet,
  selectedId,
  busy,
  onSelect,
  onExtract,
  onAccept,
  onDismiss,
}: {
  sheet: ScheduleSheet | null;
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  onExtract: () => void;
  onAccept: (id: string, body: { quantity: string; proposed_name: string }) => Promise<void>;
  onDismiss: (id: string) => Promise<void>;
}) {
  const selected = sheet?.rows.find((row) => row.id === selectedId) ?? null;
  return (
    <section aria-label="Schedule rows" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-lg font-semibold">Schedule rows</h3>
        <Button type="button" variant="secondary" disabled={busy} onClick={onExtract}>
          Extract schedules
        </Button>
      </div>
      {sheet?.message === "no text layer" ? <p role="status">no text layer</p> : null}
      {sheet?.outcome === "needs_review" && sheet.message ? (
        <p role="status">{sheet.message}</p>
      ) : null}
      {sheet && sheet.rows.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {sheet.rows.map((row) => {
            const label =
              `${displayedQuantity(row.quantity)} ${row.proposed_name ?? "Untitled row"}`.trim();
            return (
              <li key={row.id}>
                <button
                  type="button"
                  aria-pressed={row.id === selectedId}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-line px-3 text-left text-base"
                  onClick={() => onSelect(row.id)}
                >
                  <span>{label}</span>
                  {row.ambiguous ? <span>Needs review</span> : null}
                  {row.status === "accepted" ? <span>Accepted</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {selected ? (
        <RowEditor
          key={selected.id}
          row={selected}
          busy={busy}
          onAccept={onAccept}
          onDismiss={onDismiss}
        />
      ) : null}
    </section>
  );
}

function RowEditor({
  row,
  busy,
  onAccept,
  onDismiss,
}: {
  row: ScheduleDraftRow;
  busy: boolean;
  onAccept: (id: string, body: { quantity: string; proposed_name: string }) => Promise<void>;
  onDismiss: (id: string) => Promise<void>;
}) {
  const [quantity, setQuantity] = useState(displayedQuantity(row.quantity));
  const [name, setName] = useState(row.proposed_name ?? "");
  const [error, setError] = useState("");
  const matched = row.matched_takeoff_item_id !== null;
  return (
    <form
      className="flex max-w-md flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        void onAccept(row.id, { quantity, proposed_name: name }).catch((err: unknown) => {
          setError(err instanceof Error ? err.message : "Could not accept this row.");
        });
      }}
    >
      <p role="status">Source row highlighted on the sheet.</p>
      {matched ? <p>Matches existing item</p> : null}
      {row.review_reason ? <p>{row.review_reason}</p> : null}
      {matched ? null : (
        <TextField
          id={`schedule-name-${row.id}`}
          label="New item"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      )}
      <TextField
        id={`schedule-qty-${row.id}`}
        label="Quantity"
        inputMode="numeric"
        value={quantity}
        onChange={(event) => setQuantity(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || row.status !== "draft"}>
          Accept
        </Button>
        {row.status === "draft" ? (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setError("");
              void onDismiss(row.id).catch((err: unknown) => {
                setError(err instanceof Error ? err.message : "Could not dismiss this row.");
              });
            }}
          >
            Dismiss
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-accent">
          {error}
        </p>
      ) : null}
    </form>
  );
}
