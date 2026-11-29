import { Button, Dialog, DialogClose, DialogContent, SelectField, TextField } from "@groundwork/ui";
import { type FormEvent, useState } from "react";

import type { Client, Location } from "./types";

const CLIENT_TYPES = [
  { value: "residential", label: "Residential" },
  { value: "commercial", label: "Commercial" },
  { value: "gov", label: "Government" },
  { value: "hoa", label: "HOA" },
] as const;

const fieldClass = "flex flex-col gap-4";

export type ClientEdit = {
  name: string;
  type: string;
  email: string | null;
  phone: string | null;
};

export type LocationEdit = {
  address: {
    line1: string;
    city: string;
    region: string;
    postal_code: string;
  };
  notes: string | null;
};

function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function ClientRecordForm({
  client,
  busy,
  error,
  onSave,
  onDelete,
}: {
  client: Client;
  busy: boolean;
  error: string;
  onSave: (body: ClientEdit) => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    if (name === "") {
      return;
    }
    onSave({
      name,
      type: String(data.get("type") ?? client.type),
      email: blankToNull(String(data.get("email") ?? "")),
      phone: blankToNull(String(data.get("phone") ?? "")),
    });
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Client details</h3>
      <form onSubmit={onSubmit} className={fieldClass}>
        <TextField id="client-name" name="name" label="Name" required defaultValue={client.name} />
        <SelectField id="client-type" name="type" label="Type" defaultValue={client.type}>
          {CLIENT_TYPES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
        <TextField
          id="client-email"
          name="email"
          label="Email"
          type="email"
          defaultValue={client.email ?? ""}
        />
        <TextField id="client-phone" name="phone" label="Phone" defaultValue={client.phone ?? ""} />
        {error ? (
          <p role="alert" className="text-base text-accent">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            Save client
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            Delete client
          </Button>
        </div>
      </form>
      {confirming ? (
        <ConfirmDelete
          title="Delete this client?"
          description={`${client.name} is archived. Jobs that already name this client stay as they are.`}
          confirmLabel="Delete client"
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={onDelete}
        />
      ) : null}
    </section>
  );
}

export function LocationRecordForm({
  location,
  busy,
  error,
  onSave,
  onDelete,
}: {
  location: Location;
  busy: boolean;
  error: string;
  onSave: (body: LocationEdit) => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const address = location.address;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({
      address: {
        line1: String(data.get("line1") ?? "").trim(),
        city: String(data.get("city") ?? "").trim(),
        region: String(data.get("region") ?? "").trim(),
        postal_code: String(data.get("postal_code") ?? "").trim(),
      },
      notes: blankToNull(String(data.get("notes") ?? "")),
    });
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Site details</h3>
      <form onSubmit={onSubmit} className={fieldClass}>
        <TextField id="site-line1" name="line1" label="Street" defaultValue={address.line1 ?? ""} />
        <TextField id="site-city" name="city" label="City" defaultValue={address.city ?? ""} />
        <TextField
          id="site-region"
          name="region"
          label="State"
          defaultValue={address.region ?? ""}
        />
        <TextField
          id="site-postal"
          name="postal_code"
          label="Postal code"
          defaultValue={address.postal_code ?? ""}
        />
        <TextField id="site-notes" name="notes" label="Notes" defaultValue={location.notes ?? ""} />
        {error ? (
          <p role="alert" className="text-base text-accent">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            Save site
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            Delete site
          </Button>
        </div>
      </form>
      {confirming ? (
        <ConfirmDelete
          title="Delete this site?"
          description="The site is removed. A site that a job or takeoff still uses cannot be deleted."
          confirmLabel="Delete site"
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={onDelete}
        />
      ) : null}
    </section>
  );
}

function ConfirmDelete({
  title,
  description,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent title={title} description={description}>
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Cancel
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
