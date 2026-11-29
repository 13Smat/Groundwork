// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SiteLine } from "./job-site";

afterEach(() => {
  cleanup();
});

describe("job overview site", () => {
  it("shows the job's linked street when the location record has not loaded", () => {
    render(<SiteLine job={{ location_id: "loc-1", location_line1: "100 Main St" }} />);
    expect(screen.getByText("100 Main St")).toBeTruthy();
    expect(screen.queryByText("No site is linked yet.")).toBeNull();
  });

  it("says the site is missing only when the job has no location", () => {
    render(<SiteLine job={{ location_id: null, location_line1: null }} />);
    expect(screen.getByText("No site is linked yet.")).toBeTruthy();
  });
});
