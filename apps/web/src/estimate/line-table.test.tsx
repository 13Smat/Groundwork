// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { LineTable } from "./line-table";
import type { EstimateLine } from "./types";

function line(overrides: Partial<EstimateLine>): EstimateLine {
  return {
    id: "line-1",
    group: "Driveway",
    description: "Asphalt",
    qty: "10.0000",
    unit: "ft2",
    unit_price_cents: 100,
    price_cents: 1000,
    tax_cents: 0,
    source: "recipe",
    recipe_id: "recipe-1",
    takeoff_item_id: "item-1",
    input_qty: "1234.56789",
    input_unit: "ft2",
    variables: {},
    recipe_variables: {},
    flagged: false,
    optional: false,
    sort: 0,
    ...overrides,
  };
}

describe("estimate group heading", () => {
  it("rounds the group quantity the same way as the line quantity", () => {
    render(
      <LineTable
        lines={[line({})]}
        currency="USD"
        showCost={false}
        editable={false}
        onOverride={vi.fn()}
        onOptional={vi.fn()}
      />,
    );
    const heading = screen.getByRole("row", { name: /Driveway/ });
    expect(heading.textContent).toContain("1234.5679 ft2");
    expect(heading.textContent).not.toContain("1234.56789");
    expect(screen.getByText("10.0000")).toBeTruthy();
  });
});
