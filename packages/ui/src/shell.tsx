import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { KeyboardHelp } from "./keyboard-help";

function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(max-width: 767px)");
    const apply = () => setNarrow(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return narrow;
}

export function AppShell({
  title,
  nav,
  actions,
  children,
}: {
  title: string;
  nav?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const narrow = useNarrowScreen();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  if (!narrow && open) {
    setOpen(false);
  }
  const menuOpen = narrow && open;

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    document.getElementById("primary-nav")?.querySelector("a")?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || document.querySelector("[role='dialog']")) {
        return;
      }
      event.preventDefault();
      setOpen(false);
      menuRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  function onNavClick(event: MouseEvent<HTMLElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest("a")) {
      setOpen(false);
    }
  }

  return (
    <div className="min-h-screen bg-paper font-sans text-ink">
      <a
        href="#main"
        className="absolute left-4 top-4 z-10 -translate-y-24 rounded-md bg-ink px-4 py-3 text-base font-semibold text-paper focus:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        Skip to content
      </a>
      <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="border-b border-line md:min-h-screen md:border-b-0 md:border-r">
          <div className="flex items-center justify-between gap-3 px-4 pt-4">
            <p className="text-sm font-semibold tracking-wide text-accent">Groundwork</p>
            {narrow ? (
              <button
                ref={menuRef}
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-base font-semibold text-ink ring-1 ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                aria-expanded={open}
                aria-controls="primary-nav"
                onClick={() => setOpen((value) => !value)}
              >
                Menu
              </button>
            ) : null}
          </div>
          <div id="primary-nav" hidden={narrow && !open} className="px-2 py-3" onClick={onNavClick}>
            {nav}
          </div>
        </aside>
        <div className="min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-4 py-4">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <div className="flex flex-wrap items-center gap-3">
              {actions}
              <KeyboardHelp />
            </div>
          </header>
          <main id="main" className="mx-auto w-full min-w-0 max-w-[96rem] px-4 py-6">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
