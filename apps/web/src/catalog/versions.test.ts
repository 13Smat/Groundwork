import { describe, expect, it } from "vitest";

import { activatedFamily } from "./versions";

describe("activated recipe family", () => {
  it("marks the activated version active and archives the previous one", () => {
    const versions = activatedFamily(
      [
        { id: "v1", version: 1, status: "draft", updated_at: "2026-01-01T00:00:00.000Z" },
        { id: "v0", version: 0, status: "active", updated_at: "2025-01-01T00:00:00.000Z" },
      ],
      { id: "v1", status: "active", updated_at: "2026-01-02T00:00:00.000Z" },
    );
    expect(versions.map((row) => [row.id, row.status])).toEqual([
      ["v1", "active"],
      ["v0", "archived"],
    ]);
    expect(versions[0]?.updated_at).toBe("2026-01-02T00:00:00.000Z");
  });
});
