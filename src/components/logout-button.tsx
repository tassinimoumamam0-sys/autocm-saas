"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "./icon";

export function LogoutButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    if (pending) return;
    setPending(true);
    try {
      await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
    } catch {
      // Même si le réseau échoue, on ramène l'utilisateur à l'écran de connexion.
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={logout}
        disabled={pending}
        className="icon-btn"
        aria-label="Déconnexion"
        title="Déconnexion"
      >
        <Icon name={pending ? "loader" : "logout"} size={17} className={pending ? "animate-spin" : undefined} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={pending}
      className="btn btn-ghost w-full justify-start"
    >
      <Icon name={pending ? "loader" : "logout"} size={17} className={pending ? "animate-spin" : undefined} />
      <span>{pending ? "Déconnexion…" : "Déconnexion"}</span>
    </button>
  );
}
