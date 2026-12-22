import { describe, expect, it } from "vitest";

import { formatCsvCell } from "./measurements-csv.js";

describe("measurement CSV cells", () => {
  it("prefixes formula triggers in text and leaves numeric quantities alone", () => {
    expect(formatCsvCell('=HYPERLINK("http://example")', "label")).toBe(
      `"'=HYPERLINK(""http://example"")"`,
    );
    expect(formatCsvCell("+name", "takeoff_item")).toBe("'+name");
    expect(formatCsvCell("-curb", "sheet")).toBe("'-curb");
    expect(formatCsvCell("@sum", "scale_region")).toBe("'@sum");
    expect(formatCsvCell("Drive", "takeoff_item")).toBe("Drive");
    expect(formatCsvCell("-1.5000", "quantity")).toBe("-1.5000");
    expect(formatCsvCell("4.0000", "depth_override_in")).toBe("4.0000");
  });
});
