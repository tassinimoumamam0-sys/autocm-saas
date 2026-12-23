"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "./icon";

interface GenerateButtonProps {
  disabled?: boolean;
  disabledReason?: string;
}

/** Bouton « Générer maintenant » : lance le flux complet de création. */
export function GenerateButton({ disabled = false, disabledReason }: GenerateButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    if (pending || disabled) return;
    setPending(true);
    setSuccess(null);
    setError(null);
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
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
      const title =
        payload &&
        typeof payload === "object" &&
        "job" in payload &&
        payload.job &&
        typeof payload.job === "object" &&
        "title" in payload.job &&
        typeof (payload.job as { title?: unknown }).title === "string"
          ? (payload.job as { title: string }).title
          : null;
      setSuccess(
        title
          ? `Tâche créée et envoyée au moteur vidéo : « ${title} ».`
          : "Tâche créée et envoyée au moteur vidéo.",
      );
      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <button
        type="button"
        onClick={generate}
        disabled={pending || disabled}
        className="btn btn-primary btn-lg w-full sm:w-auto"
        title={disabled ? disabledReason : undefined}
        aria-busy={pending}
      >
        <Icon
          name={pending ? "loader" : "sparkles"}
          size={18}
          className={pending ? "animate-spin" : undefined}
        />
        <span>{pending ? "Génération du script…" : "Générer maintenant"}</span>
      </button>
      {disabled && disabledReason ? (
        <p className="max-w-xs text-xs leading-relaxed text-muted sm:text-right">
          {disabledReason}
        </p>
      ) : null}
      {success ? (
        <p
          role="status"
          className="max-w-sm rounded-xl border border-transparent bg-ok-soft px-3 py-2 text-xs leading-relaxed text-ok"
        >
          {success}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="max-w-sm rounded-xl border border-transparent bg-danger-soft px-3 py-2 text-xs leading-relaxed text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
