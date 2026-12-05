// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./site-map", () => ({
  SiteMap: () => <div>Site map</div>,
}));

import { SiteStatus } from "./job-detail-page";

const linked = {
  location_id: "018f5a00-0000-7000-8000-000000000201",
  location_line1: "100 Main St",
  point: { lat: 35.745, lng: -81.684 },
};

afterEach(() => {
  cleanup();
});

describe("job overview site", () => {
  it("shows the job's address when the location record has not loaded", () => {
    render(<SiteStatus job={linked} location={null} locationFailed={false} workspaceId="ws" />);
    expect(screen.getByText("100 Main St")).toBeTruthy();
    expect(screen.queryByText("No site is linked yet.")).toBeNull();
    expect(screen.getByText("Site map")).toBeTruthy();
  });

  it("keeps the address when the location request fails", () => {
    render(
      <SiteStatus
        job={{ ...linked, point: null }}
        location={null}
        locationFailed
        workspaceId="ws"
      />,
    );
    expect(screen.getByText("100 Main St")).toBeTruthy();
    expect(
      screen.getByText("The site address is saved. The map could not be loaded."),
    ).toBeTruthy();
    expect(screen.queryByText("No site is linked yet.")).toBeNull();
  });

  it("says the site is unlinked only when the job has no location", () => {
    render(
      <SiteStatus
        job={{ location_id: null, location_line1: null, point: null }}
        location={null}
        locationFailed={false}
        workspaceId="ws"
      />,
    );
    expect(screen.getByText("No site is linked yet.")).toBeTruthy();
  });
});
