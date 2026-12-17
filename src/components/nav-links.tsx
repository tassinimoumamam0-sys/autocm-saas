"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./icon";

const NAV_ITEMS: { href: string; label: string; shortLabel: string; icon: IconName }[] = [
  { href: "/", label: "Tableau de bord", shortLabel: "Tableau", icon: "dashboard" },
  { href: "/queue", label: "File d'attente", shortLabel: "File", icon: "queue" },
  { href: "/accounts", label: "Mes comptes", shortLabel: "Comptes", icon: "youtube" },
  { href: "/settings", label: "Réglages de l'agent", shortLabel: "Réglages", icon: "settings" },
];

export function NavLinks({ variant = "desktop" }: { variant?: "desktop" | "mobile" }) {
  const pathname = usePathname();
  const mobile = variant === "mobile";

  return (
    <nav
      aria-label="Navigation principale"
      className={mobile ? "flex gap-1.5 overflow-x-auto px-3 pb-2" : "flex flex-col gap-1"}
    >
      {NAV_ITEMS.map((item) => {
        const active =
          item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`nav-link ${active ? "nav-link-active" : ""} ${
              mobile ? "shrink-0 gap-1.5 px-3 py-2 text-[13px]" : ""
            }`}
          >
            <Icon name={item.icon} size={mobile ? 16 : 18} />
            <span>{mobile ? item.shortLabel : item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
