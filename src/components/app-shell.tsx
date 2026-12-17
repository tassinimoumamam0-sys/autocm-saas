import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "./icon";
import { Logo } from "./logo";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";
import { ThemeToggle } from "./theme-toggle";

export function AppShell({
  email,
  children,
}: {
  email: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-panel px-4 py-5 lg:flex">
        <Link
          href="/"
          className="rounded-xl px-2 py-1.5 focus-visible:outline-none"
          aria-label="AutoCM — Tableau de bord"
        >
          <Logo />
        </Link>

        <div className="mt-9 flex-1">
          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
            Pilotage
          </p>
          <NavLinks />
        </div>

        <div className="mt-6 space-y-3 border-t border-line pt-4">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Connecté
              </p>
              <p className="truncate text-xs text-ink" title={email}>
                {email}
              </p>
            </div>
            <ThemeToggle />
          </div>
          <LogoutButton />
          <p className="flex items-center gap-1.5 px-2 text-[11px] text-muted">
            <Icon name="shield" size={13} />
            <span>100 % cloud · aucune exécution locale</span>
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-panel lg:hidden">
          <div className="flex h-16 items-center justify-between px-4">
            <Link
              href="/"
              className="rounded-xl py-1 focus-visible:outline-none"
              aria-label="AutoCM — Tableau de bord"
            >
              <Logo />
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <LogoutButton compact />
            </div>
          </div>
          <NavLinks variant="mobile" />
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
          {children}
        </main>
      </div>
    </div>
  );
}
