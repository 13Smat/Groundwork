// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  cleanup();
});

import { ScaleBadge, scaleBadgeLabel } from "./scale-badge";

describe("scale badge", () => {
  it("shows unset, unverified, confirmed, and NTS", () => {
    expect(
      scaleBadgeLabel({
        nts: false,
        scale_state: "unset",
        check_failed: false,
        title_block_scale: null,
      }),
    ).toBe("Scale unset");
    expect(
      scaleBadgeLabel({
        nts: false,
        scale_state: "suggested",
        check_failed: false,
        title_block_scale: `1"=20'`,
      }),
    ).toMatch(/Unverified/);
    expect(
      scaleBadgeLabel({
        nts: true,
        scale_state: "confirmed",
        check_failed: false,
        title_block_scale: null,
      }),
    ).toBe("NTS");
  });

  it("marks a failed second-dimension check", () => {
    render(
      <ScaleBadge
        sheet={{
          nts: false,
          scale_state: "confirmed",
          check_failed: true,
          title_block_scale: null,
        }}
      />,
    );
    expect(screen.getByLabelText("Scale check failed")).toBeTruthy();
  });
});
