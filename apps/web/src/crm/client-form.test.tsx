// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ClientForm } from "./client-form";
import type { Client } from "./types";

afterEach(() => {
  cleanup();
});

const client: Client = {
  id: "client-1",
  name: "Morganton Homes",
  type: "residential",
  email: "pat@example.com",
  phone: "828-555-0100",
  tags: [],
};

describe("client editor", () => {
  it("saves the edited name and type", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <ClientForm client={client} saving={false} error="" onSave={onSave} onDelete={vi.fn()} />,
    );
    const name = screen.getByLabelText("Client name");
    await user.clear(name);
    await user.type(name, "Hale Homes");
    await user.selectOptions(screen.getByLabelText("Client type"), "commercial");
    await user.click(screen.getByRole("button", { name: "Save client" }));
    expect(onSave).toHaveBeenCalledWith({
      name: "Hale Homes",
      type: "commercial",
      email: "pat@example.com",
      phone: "828-555-0100",
    });
  });

  it("deletes only after confirmation", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(
      <ClientForm client={client} saving={false} error="" onSave={vi.fn()} onDelete={onDelete} />,
    );
    await user.click(screen.getByRole("button", { name: "Delete client" }));
    expect(onDelete).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete this client?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Delete client" }));
    const again = screen.getByRole("dialog", { name: "Delete this client?" });
    await user.click(within(again).getByRole("button", { name: "Delete client" }));
    expect(onDelete).toHaveBeenCalledOnce();
  });
});
