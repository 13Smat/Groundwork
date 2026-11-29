import { Button, TextField } from "@groundwork/ui";
import { type FormEvent, useState } from "react";

import type { Address } from "../session";

export type LocationPatch = {
  address: Address;
  notes: string | null;
};

function filled(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function LocationForm({
  address,
  notes,
  saving,
  error,
  onSave,
}: {
  address: Address;
  notes: string | null;
  saving: boolean;
  error: string;
  onSave: (patch: LocationPatch) => Promise<void>;
}) {
  const [line1, setLine1] = useState(address.line1 ?? "");
  const [line2, setLine2] = useState(address.line2 ?? "");
  const [city, setCity] = useState(address.city ?? "");
  const [region, setRegion] = useState(address.region ?? "");
  const [postal, setPostal] = useState(address.postal_code ?? "");
  const [country, setCountry] = useState(address.country ?? "");
  const [note, setNote] = useState(notes ?? "");
  const [formError, setFormError] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const next: Address = {};
    const street = filled(line1);
    const extra = filled(line2);
    const town = filled(city);
    const area = filled(region);
    const code = filled(postal);
    const nation = filled(country);
    if (street) next.line1 = street;
    if (extra) next.line2 = extra;
    if (town) next.city = town;
    if (area) next.region = area;
    if (code) next.postal_code = code;
    if (nation) next.country = nation;
    if (Object.keys(next).length === 0) {
      setFormError("Enter a street or a city.");
      return;
    }
    await onSave({ address: next, notes: note.trim() === "" ? null : note.trim() });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-xl flex-col gap-3">
      <TextField
        id="location-line1"
        label="Street"
        value={line1}
        onChange={(event) => setLine1(event.target.value)}
      />
      <TextField
        id="location-line2"
        label="Line 2"
        value={line2}
        onChange={(event) => setLine2(event.target.value)}
      />
      <TextField
        id="location-city"
        label="City"
        value={city}
        onChange={(event) => setCity(event.target.value)}
      />
      <TextField
        id="location-region"
        label="State"
        value={region}
        onChange={(event) => setRegion(event.target.value)}
      />
      <TextField
        id="location-postal"
        label="Postal code"
        value={postal}
        onChange={(event) => setPostal(event.target.value)}
      />
      <TextField
        id="location-country"
        label="Country"
        value={country}
        onChange={(event) => setCountry(event.target.value)}
      />
      <TextField
        id="location-notes"
        label="Notes"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {formError || error ? (
        <p role="alert" className="text-base text-accent">
          {formError || error}
        </p>
      ) : null}
      <Button type="submit" disabled={saving}>
        Save location
      </Button>
    </form>
  );
}
