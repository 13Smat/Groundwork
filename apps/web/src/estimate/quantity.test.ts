import { describe, expect, it } from "vitest";

import { formatQuantity } from "./quantity";

describe("formatQuantity", () => {
  it("rounds a raw takeoff float to the same 4 places as a stored line quantity", () => {
    expect(formatQuantity("25531.900786023794")).toBe("25531.9008");
    expect(formatQuantity("1.2500")).toBe("1.2500");
    expect(formatQuantity("12.5")).toBe("12.5000");
  });

  it("uses half-even rounding at the fourth decimal", () => {
    expect(formatQuantity("1.00005")).toBe("1.0000");
    expect(formatQuantity("1.00015")).toBe("1.0002");
    expect(formatQuantity("1.00025")).toBe("1.0002");
    expect(formatQuantity("1.000150001")).toBe("1.0002");
  });
});
