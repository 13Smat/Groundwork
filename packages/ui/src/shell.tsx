import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { Dialog, DialogContent, DialogTrigger } from "./dialog";
import { KeyboardHelp } from "./keyboard-help";

const DESKTOP_NAV = "(min-width: 48rem)";

function desktopNav(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia(DESKTOP_NAV).matches;
}

function useDesktopNav(): boolean {
  const [desktop, setDesktop] = useState(desktopNav);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia(DESKTOP_NAV);
    const onChange = () => setDesktop(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return desktop;
}

function closeOnLink(event: MouseEvent, close: () => void): void {
  const target = event.target;
  if (target instanceof Element && target.closest("a")) {
    close();
  }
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
  const desktop = useDesktopNav();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen bg-paper font-sans text-ink">
      <a
        href="#main"
        className="absolute left-4 top-4 z-10 -translate-y-24 rounded-md bg-ink px-4 py-3 text-base font-semibold text-paper focus:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        Skip to content
      </a>
      <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="border-b border-line md:min-h-screen md:border-b-0 md:border-r">
          <div className="flex items-center justify-between gap-3 px-4 pt-4">
            <p className="text-sm font-semibold tracking-wide text-accent">Groundwork</p>
            {desktop || !nav ? null : (
              <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-4 text-base font-semibold text-ink ring-1 ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    Menu
                  </button>
                </DialogTrigger>
                <DialogContent
                  title="Menu"
                  description="Office sections."
                  placement="end"
                  initialFocusSelector="a"
                >
                  <div onClick={(event) => closeOnLink(event, () => setMenuOpen(false))}>{nav}</div>
                </DialogContent>
              </Dialog>
            )}
          </div>
          {desktop ? <div className="px-2 py-3">{nav}</div> : null}
        </div>
        <div className="min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-4 py-4">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <div className="flex flex-wrap items-center gap-3">
              {actions}
              <KeyboardHelp />
            </div>
          </header>
          <main
            id="main"
            className="mx-auto w-full min-w-0 max-w-[96rem] overflow-x-clip px-4 py-6"
          >
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
