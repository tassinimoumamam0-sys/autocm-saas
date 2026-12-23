"use client";

import { Icon } from "./icon";

/** Bascule clair/sombre. L'icône affichée dépend du thème courant (CSS). */
export function ThemeToggle() {
  function toggleTheme() {
    const root = document.documentElement;
    const isDark =
      root.dataset.theme === "dark" ||
      (!root.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = isDark ? "light" : "dark";
    root.dataset.theme = next;
    root.style.colorScheme = next;
    try {
      localStorage.setItem("autocm-theme", next);
    } catch {
      // Stockage indisponible (navigation privée) : le thème reste appliqué.
    }
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="icon-btn"
      aria-label="Changer de thème clair ou sombre"
      title="Changer de thème"
    >
      <span className="theme-icon-moon">
        <Icon name="moon" size={17} />
      </span>
      <span className="theme-icon-sun">
        <Icon name="sun" size={17} />
      </span>
    </button>
  );
}
