// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClientRecordForm, LocationRecordForm } from "./record-forms";
import type { Client, Location } from "./types";

const client: Client = {
  id: "client-1",
  name: "Morganton Homes",
  type: "residential",
  email: "office@example.com",
  phone: "828-555-0100",
  tags: [],
};

const location: Location = {
  id: "location-1",
  client_id: "client-1",
  address: { line1: "100 Main St", city: "Morganton", region: "NC", postal_code: "28655" },
  point: null,
  site_geom: null,
  notes: null,
};

afterEach(() => {
  cleanup();
});

describe("client and site records", () => {
  it("saves an edited client name", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <ClientRecordForm client={client} busy={false} error="" onSave={onSave} onDelete={vi.fn()} />,
    );
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Burke Paving");
    await user.click(screen.getByRole("button", { name: "Save client" }));
    expect(onSave).toHaveBeenCalledWith({
      name: "Burke Paving",
      type: "residential",
      email: "office@example.com",
      phone: "828-555-0100",
    });
  });

  it("deletes a client only after confirmation", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(
      <ClientRecordForm
        client={client}
        busy={false}
        error=""
        onSave={vi.fn()}
        onDelete={onDelete}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Delete client" }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Delete client" }));
    await user.click(screen.getByRole("button", { name: "Delete client" }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("saves a site address and deletes only after confirmation", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onDelete = vi.fn();
    render(
      <LocationRecordForm
        location={location}
        busy={false}
        error=""
        onSave={onSave}
        onDelete={onDelete}
      />,
    );
    const street = screen.getByLabelText("Street");
    await user.clear(street);
    await user.type(street, "200 Union St");
    await user.click(screen.getByRole("button", { name: "Save site" }));
    expect(onSave).toHaveBeenCalledWith({
      address: { line1: "200 Union St", city: "Morganton", region: "NC", postal_code: "28655" },
      notes: null,
    });
    await user.click(screen.getByRole("button", { name: "Delete site" }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete site" }));
    await user.click(screen.getByRole("button", { name: "Delete site" }));
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
