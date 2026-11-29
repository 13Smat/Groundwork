// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FieldQuantityForm } from "./field-entry";
import type { TakeoffItemRow } from "./types";

const driveway: TakeoffItemRow = {
  id: "item-drive",
  name: "Driveway",
  measure_kind: "area",
  default_unit: "ft2",
  category: null,
  color: null,
  archived_at: null,
};

afterEach(() => {
  cleanup();
});

describe("field quantities", () => {
  it("saves a typed area without a map", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <FieldQuantityForm
        items={[driveway]}
        quantities={[]}
        busy={false}
        error=""
        readOnly={false}
        onSave={onSave}
        onEstimate={vi.fn()}
      />,
    );
    expect(screen.getByText(/Type the area, length, or count you measured on site/)).toBeTruthy();
    await user.type(screen.getByLabelText("Quantity for Driveway"), "1000");
    await user.click(screen.getByRole("button", { name: "Save Driveway" }));
    expect(onSave).toHaveBeenCalledWith({
      takeoff_item_id: "item-drive",
      quantity: "1000",
      unit: "ft2",
    });
  });

  it("creates an estimate only after a quantity is saved", () => {
    const onEstimate = vi.fn();
    const { rerender } = render(
      <FieldQuantityForm
        items={[driveway]}
        quantities={[]}
        busy={false}
        error=""
        readOnly={false}
        onSave={vi.fn()}
        onEstimate={onEstimate}
      />,
    );
    expect(screen.getByRole("button", { name: "Create estimate" }).hasAttribute("disabled")).toBe(
      true,
    );
    rerender(
      <FieldQuantityForm
        items={[driveway]}
        quantities={[
          {
            id: "q1",
            takeoff_item_id: "item-drive",
            name: "Driveway",
            kind: "area",
            quantity: "1000",
            unit: "ft2",
          },
        ]}
        busy={false}
        error=""
        readOnly={false}
        onSave={vi.fn()}
        onEstimate={onEstimate}
      />,
    );
    screen.getByRole("button", { name: "Create estimate" }).click();
    expect(onEstimate).toHaveBeenCalledOnce();
  });
});
