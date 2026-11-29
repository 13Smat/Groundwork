import { Button, Dialog, DialogClose, DialogContent, SelectField, TextField } from "@groundwork/ui";
import { type FormEvent, useState } from "react";

import type { Client } from "./types";

const CLIENT_TYPES = [
  { value: "residential", label: "Residential" },
  { value: "commercial", label: "Commercial" },
  { value: "gov", label: "Government" },
  { value: "hoa", label: "HOA" },
] as const;

export type ClientPatch = {
  name: string;
  type: string;
  email: string | null;
  phone: string | null;
};

export function ClientForm({
  client,
  saving,
  error,
  onSave,
  onDelete,
}: {
  client: Client;
  saving: boolean;
  error: string;
  onSave: (patch: ClientPatch) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(client.name);
  const [type, setType] = useState(client.type);
  const [email, setEmail] = useState(client.email ?? "");
  const [phone, setPhone] = useState(client.phone ?? "");
  const [confirming, setConfirming] = useState(false);
  const [formError, setFormError] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const nextName = name.trim();
    if (nextName === "") {
      setFormError("Name is required.");
      return;
    }
    await onSave({
      name: nextName,
      type,
      email: email.trim() === "" ? null : email.trim(),
      phone: phone.trim() === "" ? null : phone.trim(),
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-xl flex-col gap-3">
      <TextField
        id="client-edit-name"
        label="Client name"
        value={name}
        required
        onChange={(event) => setName(event.target.value)}
      />
      <SelectField
        id="client-edit-type"
        label="Client type"
        value={type}
        onChange={(event) => setType(event.target.value)}
      >
        {CLIENT_TYPES.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </SelectField>
      <TextField
        id="client-edit-email"
        label="Email"
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        id="client-edit-phone"
        label="Phone"
        type="tel"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
      />
      {formError || error ? (
        <p role="alert" className="text-base text-accent">
          {formError || error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={saving}>
          Save client
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={saving}
          onClick={() => setConfirming(true)}
        >
          Delete client
        </Button>
      </div>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent
          title="Delete this client?"
          description="The client leaves the client list. Jobs that already use this client stay."
        >
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              disabled={saving}
              onClick={() => {
                void onDelete();
              }}
            >
              Delete client
            </Button>
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                Cancel
              </Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </form>
  );
}
