// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { LineTable } from "./line-table";
import type { EstimateLine } from "./types";

afterEach(() => {
  cleanup();
});

const line: EstimateLine = {
  id: "line-1",
  group: "Lawn",
  description: "Sod",
  qty: "1.2500",
  unit: "sq",
  unit_price_cents: 100,
  price_cents: 125,
  tax_cents: 0,
  source: "recipe",
  recipe_id: null,
  takeoff_item_id: null,
  input_qty: "25531.900786023794",
  input_unit: "ft2",
  variables: {},
  recipe_variables: {},
  flagged: false,
  optional: false,
  sort: 0,
};

describe("estimate group heading", () => {
  it("shows the takeoff quantity with the same places as a line quantity", () => {
    render(
      <LineTable
        lines={[line]}
        currency="USD"
        showCost={false}
        editable={false}
        onOverride={async () => undefined}
        onOptional={async () => undefined}
      />,
    );
    const heading = screen.getByRole("rowheader", { name: /Lawn/ });
    expect(heading.textContent).toContain("25531.9008 ft2");
    expect(heading.textContent).not.toContain("25531.900786023794");
    expect(screen.getByRole("cell", { name: "1.2500" })).toBeTruthy();
  });
});
