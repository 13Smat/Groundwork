// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AppShell } from "./shell";
import { PrimaryNav } from "./nav";
import { SelectField } from "./select-field";
import { TextField } from "./text-field";

afterEach(() => {
  cleanup();
});

function installMatchMedia(narrow: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("max-width") ? narrow : !narrow,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
      addListener() {},
      removeListener() {},
      onchange: null,
    }),
  });
}

beforeEach(() => {
  installMatchMedia(false);
});

const items = [
  { href: "/", label: "Office" },
  { href: "/jobs", label: "Jobs" },
  { href: "/estimates", label: "Estimates" },
] as const;

describe("PrimaryNav", () => {
  it("marks the current page and moves focus with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<PrimaryNav items={items} currentPath="/jobs" />);

    const office = screen.getByRole("link", { name: "Office" });
    const jobs = screen.getByRole("link", { name: "Jobs" });
    const estimates = screen.getByRole("link", { name: "Estimates" });
    expect(jobs.getAttribute("aria-current")).toBe("page");
    expect(office.getAttribute("aria-current")).toBeNull();

    office.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(jobs);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(estimates);
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(office);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(estimates);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(office);
  });
});

describe("AppShell", () => {
  it("keeps the primary links in the sidebar on a wide screen", () => {
    render(
      <AppShell title="Office" nav={<PrimaryNav items={items} currentPath="/" />}>
        <p>Hello</p>
      </AppShell>,
    );
    expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
    expect(screen.getByRole("link", { name: "Jobs" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: "Office" })).toBeTruthy();
  });

  it("collapses the primary links behind a menu on a phone", async () => {
    installMatchMedia(true);
    const user = userEvent.setup();
    render(
      <AppShell title="Office" nav={<PrimaryNav items={items} currentPath="/" />}>
        <p>Hello</p>
      </AppShell>,
    );

    const menu = await screen.findByRole("button", { name: "Menu" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(menu.getAttribute("aria-controls")).toBe("primary-nav");
    expect(menu.className).toContain("min-h-11");
    expect(menu.className).toContain("min-w-11");
    expect(screen.queryByRole("link", { name: "Office" })).toBeNull();

    await user.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    const office = screen.getByRole("link", { name: "Office" });
    expect(document.activeElement).toBe(office);
    expect(screen.getByRole("link", { name: "Jobs" })).toBeTruthy();

    await user.keyboard("{Escape}");
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menu);
    expect(screen.queryByRole("link", { name: "Office" })).toBeNull();

    await user.click(menu);
    await user.click(screen.getByRole("link", { name: "Estimates" }));
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Estimates" })).toBeNull();
  });

  it("opens keyboard help and closes it with Escape", async () => {
    const user = userEvent.setup();
    render(
      <AppShell title="Office" nav={<PrimaryNav items={items} currentPath="/" />}>
        <p>Hello</p>
      </AppShell>,
    );

    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe(
      "#main",
    );
    expect(screen.getByRole("heading", { name: "Office" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Keyboard help" }));
    expect(screen.getByRole("dialog", { name: "Keyboard help" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("SelectField", () => {
  it("connects the label to the select", () => {
    render(
      <SelectField id="role" label="Role">
        <option value="crew">Crew</option>
      </SelectField>,
    );
    expect(screen.getByLabelText("Role").id).toBe("role");
  });
});

describe("TextField", () => {
  it("connects the label to the input", () => {
    render(<TextField id="notes" label="Notes" />);
    expect(screen.getByLabelText("Notes").id).toBe("notes");
  });
});
