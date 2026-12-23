"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon, type IconName } from "./icon";

interface ActionButtonProps {
  endpoint: string;
  method?: "POST" | "DELETE" | "PATCH";
  body?: Record<string, unknown>;
  label: string;
  pendingLabel?: string;
  className?: string;
  icon?: IconName;
  confirmMessage?: string;
  disabled?: boolean;
  title?: string;
}

/**
 * Bouton d'action authentifié : appelle une route API puis rafraîchit les
 * données serveur. Affiche l'erreur exacte renvoyée par l'API.
 */
export function ActionButton({
  endpoint,
  method = "POST",
  body,
  label,
  pendingLabel = "Traitement…",
  className = "btn btn-secondary btn-sm",
  icon,
  confirmMessage,
  disabled = false,
  title,
}: ActionButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (pending || disabled) return;
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const message =
          payload &&
          typeof payload === "object" &&
          "error" in payload &&
          typeof (payload as { error?: unknown }).error === "string"
            ? (payload as { error: string }).error
            : `Erreur HTTP ${response.status}.`;
        setError(message);
        return;
      }
      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={run}
        disabled={pending || disabled}
        className={className}
        title={title}
        aria-busy={pending}
      >
        {pending ? (
          <Icon name="loader" size={15} className="animate-spin" />
        ) : icon ? (
          <Icon name={icon} size={15} />
        ) : null}
        <span>{pending ? pendingLabel : label}</span>
      </button>
      {error ? (
        <span role="alert" className="max-w-xs text-xs leading-relaxed text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
