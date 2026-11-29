// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocationForm } from "./location-form";

afterEach(() => {
  cleanup();
});

describe("location editor", () => {
  it("saves the street, city, and notes", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <LocationForm
        address={{ line1: "100 Main St", city: "Morganton", region: "NC", postal_code: "28655" }}
        notes="Gate code 12"
        saving={false}
        error=""
        onSave={onSave}
      />,
    );
    const street = screen.getByLabelText("Street");
    await user.clear(street);
    await user.type(street, "200 Main St");
    await user.clear(screen.getByLabelText("Notes"));
    await user.click(screen.getByRole("button", { name: "Save location" }));
    expect(onSave).toHaveBeenCalledWith({
      address: {
        line1: "200 Main St",
        city: "Morganton",
        region: "NC",
        postal_code: "28655",
      },
      notes: null,
    });
  });
});
