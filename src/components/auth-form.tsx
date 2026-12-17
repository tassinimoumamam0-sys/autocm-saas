"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "./icon";

export function AuthForm({ mode }: { mode: "login" | "setup" }) {
  const router = useRouter();
  const isSetup = mode === "setup";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    if (isSetup && password !== confirm) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    if (isSetup && password.length < 8) {
      setError("Le mot de passe doit contenir au moins 8 caractères.");
      return;
    }

    setPending(true);
    try {
      const response = await fetch(`/api/auth/${isSetup ? "setup" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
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
        setPending(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez votre connexion.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate={false}>
      <div>
        <label htmlFor="auth-email" className="label">
          Adresse e-mail
        </label>
        <input
          id="auth-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="input"
          placeholder="vous@exemple.com"
        />
      </div>

      <div>
        <label htmlFor="auth-password" className="label">
          Mot de passe
        </label>
        <input
          id="auth-password"
          name="password"
          type="password"
          autoComplete={isSetup ? "new-password" : "current-password"}
          required
          minLength={isSetup ? 8 : undefined}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="input"
          placeholder={isSetup ? "8 caractères minimum" : "Votre mot de passe"}
        />
        {isSetup ? (
          <p className="hint mt-1.5">8 caractères minimum. Stocké sous forme de hachage scrypt.</p>
        ) : null}
      </div>

      {isSetup ? (
        <div>
          <label htmlFor="auth-confirm" className="label">
            Confirmer le mot de passe
          </label>
          <input
            id="auth-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className="input"
            placeholder="Saisissez à nouveau le mot de passe"
          />
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-danger-soft px-3.5 py-3 text-sm leading-relaxed text-danger"
        >
          <Icon name="alert" size={17} className="mt-0.5 flex-none" />
          <span>{error}</span>
        </p>
      ) : null}

      <button type="submit" disabled={pending} className="btn btn-primary btn-lg w-full">
        {pending ? (
          <Icon name="loader" size={18} className="animate-spin" />
        ) : (
          <Icon name={isSetup ? "sparkles" : "arrowRight"} size={18} />
        )}
        <span>
          {pending
            ? isSetup
              ? "Création du compte…"
              : "Connexion…"
            : isSetup
              ? "Créer mon compte et ouvrir AutoCM"
              : "Se connecter"}
        </span>
      </button>

      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
        <Icon name="lock" size={14} className="mt-0.5 flex-none" />
        <span>
          {isSetup
            ? "Un seul compte propriétaire est créé pour ce déploiement. La session est signée avec AUTH_SECRET."
            : "Votre session est protégée par un cookie signé (HttpOnly, SameSite Lax)."}
        </span>
      </p>
    </form>
  );
}
