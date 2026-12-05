import { Button, SelectField, TextField } from "@groundwork/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { unitsFor } from "../catalog/units";
import { message } from "../crm/messages";
import { api } from "../session";
import type { Estimate } from "../estimate/types";
import type { TakeoffItemRow } from "./types";

export type FieldQuantity = {
  id: string;
  takeoff_item_id: string;
  name: string;
  kind: TakeoffItemRow["measure_kind"];
  quantity: string;
  unit: string;
};

export function FieldQuantityForm({
  items,
  quantities,
  busy,
  error,
  readOnly,
  onSave,
  onEstimate,
}: {
  items: readonly TakeoffItemRow[];
  quantities: readonly FieldQuantity[];
  busy: boolean;
  error: string;
  readOnly: boolean;
  onSave: (body: { takeoff_item_id: string; quantity: string; unit: string }) => void;
  onEstimate: () => void;
}) {
  const active = items.filter((item) => item.archived_at === null);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <h2 className="text-2xl font-semibold">Enter quantities</h2>
      <p className="max-w-prose text-base leading-relaxed">
        Type the area, length, or count you measured on site. These quantities do not need a map.
      </p>
      {error ? (
        <p role="alert" className="text-base text-accent">
          {error}
        </p>
      ) : null}
      {active.length === 0 ? (
        <p>Add a takeoff item in the catalog before entering quantities.</p>
      ) : null}
      <ul className="flex flex-col gap-4">
        {active.map((item) => {
          const saved = quantities.find((row) => row.takeoff_item_id === item.id);
          return (
            <li key={item.id}>
              <QuantityRow
                item={item}
                saved={saved}
                busy={busy}
                readOnly={readOnly}
                onSave={onSave}
              />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button type="button" disabled={busy || quantities.length === 0} onClick={onEstimate}>
          Create estimate
        </Button>
      </div>
    </div>
  );
}

function QuantityRow({
  item,
  saved,
  busy,
  readOnly,
  onSave,
}: {
  item: TakeoffItemRow;
  saved: FieldQuantity | undefined;
  busy: boolean;
  readOnly: boolean;
  onSave: (body: { takeoff_item_id: string; quantity: string; unit: string }) => void;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const quantity = String(data.get("quantity") ?? "").trim();
    const unit = String(data.get("unit") ?? item.default_unit);
    if (quantity === "") {
      return;
    }
    onSave({ takeoff_item_id: item.id, quantity, unit });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 rounded-md border border-line p-4">
      <h3 className="text-lg font-semibold">{item.name}</h3>
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          id={`qty-${item.id}`}
          name="quantity"
          label={`Quantity for ${item.name}`}
          inputMode="decimal"
          defaultValue={saved?.quantity ?? ""}
          required
          disabled={readOnly}
        />
        <SelectField
          id={`unit-${item.id}`}
          name="unit"
          label={`Unit for ${item.name}`}
          defaultValue={saved?.unit ?? item.default_unit}
          disabled={readOnly}
        >
          {unitsFor(item.measure_kind).map((unit) => (
            <option key={unit.value} value={unit.value}>
              {unit.label}
            </option>
          ))}
        </SelectField>
        {readOnly ? null : (
          <Button type="submit" disabled={busy}>
            Save {item.name}
          </Button>
        )}
      </div>
    </form>
  );
}

export function FieldQuantityPage({
  jobId,
  takeoffId,
  readOnly,
}: {
  jobId: string;
  takeoffId: string;
  readOnly: boolean;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const items = useQuery({
    queryKey: ["takeoff-items"],
    queryFn: () => api<{ items: TakeoffItemRow[] }>("/takeoff-items"),
  });
  const quantities = useQuery({
    queryKey: ["field-quantities", takeoffId],
    queryFn: () => api<{ quantities: FieldQuantity[] }>(`/takeoffs/${takeoffId}/quantities`),
  });

  async function onSave(body: { takeoff_item_id: string; quantity: string; unit: string }) {
    setBusy(true);
    setError("");
    try {
      await api(`/takeoffs/${takeoffId}/quantities`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await client.invalidateQueries({ queryKey: ["field-quantities", takeoffId] });
      await client.invalidateQueries({ queryKey: ["takeoff-summary", takeoffId] });
    } catch (err) {
      setError(message(err, "Could not save that quantity."));
    } finally {
      setBusy(false);
    }
  }

  async function onEstimate() {
    setBusy(true);
    setError("");
    try {
      const created = await api<Estimate>(`/jobs/${jobId}/estimates`, {
        method: "POST",
        body: JSON.stringify({ from_takeoff_id: takeoffId }),
      });
      client.setQueryData(["estimate", created.id], created);
      await navigate({
        to: "/jobs/$jobId/estimates/$estimateId",
        params: { jobId, estimateId: created.id },
      });
    } catch (err) {
      setError(message(err, "Could not create the estimate."));
      setBusy(false);
    }
  }

  if (items.isLoading || quantities.isLoading) {
    return <p>Loading quantities.</p>;
  }
  if (items.isError || quantities.isError) {
    return (
      <p role="alert" className="text-base text-accent">
        {message(items.error ?? quantities.error, "Could not load quantities.")}
      </p>
    );
  }

  return (
    <FieldQuantityForm
      items={items.data?.items ?? []}
      quantities={quantities.data?.quantities ?? []}
      busy={busy}
      error={error}
      readOnly={readOnly}
      onSave={(body) => {
        void onSave(body);
      }}
      onEstimate={() => {
        void onEstimate();
      }}
    />
  );
}
