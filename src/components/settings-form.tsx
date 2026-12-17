"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  AGENT_MODES,
  DEFAULT_PREFERRED_TIMES,
  LANGUAGES,
  MAX_VIDEOS_PER_DAY,
  TIMEZONE_OPTIONS,
  VIDEO_FORMATS,
  VOICE_OPTIONS,
  defaultVoiceForLanguage,
  type LanguageCode,
} from "@/lib/constants";
import type { AgentSettings, AgentSettingsInput } from "@/lib/types";
import { Icon } from "./icon";

function adjustTimes(current: string[], count: number): string[] {
  const next = current.slice(0, count);
  for (const slot of DEFAULT_PREFERRED_TIMES) {
    if (next.length >= count) break;
    if (!next.includes(slot)) next.push(slot);
  }
  return next.slice(0, count).sort();
}

export function SettingsForm({ initial }: { initial: AgentSettings }) {
  const router = useRouter();
  const [form, setForm] = useState<AgentSettingsInput>({
    niche: initial.niche,
    language: initial.language,
    format: initial.format,
    voice: initial.voice,
    mode: initial.mode,
    videosPerDay: initial.videosPerDay,
    preferredTimes: initial.preferredTimes,
    timezone: initial.timezone,
  });
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const voices = VOICE_OPTIONS.filter((option) => option.language === form.language);
  const frequencyOptions = Array.from({ length: MAX_VIDEOS_PER_DAY }, (_, index) => index + 1);

  function update<K extends keyof AgentSettingsInput>(
    key: K,
    value: AgentSettingsInput[K],
  ) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function changeLanguage(value: string) {
    const language = value as LanguageCode;
    setForm((previous) => {
      const keepVoice = VOICE_OPTIONS.some(
        (option) => option.language === language && option.value === previous.voice,
      );
      return {
        ...previous,
        language,
        voice: keepVoice ? previous.voice : defaultVoiceForLanguage(language),
      };
    });
  }

  function changeFrequency(value: number) {
    setForm((previous) => ({
      ...previous,
      videosPerDay: value,
      preferredTimes: adjustTimes(previous.preferredTimes, value),
    }));
  }

  function changeTime(index: number, value: string) {
    setForm((previous) => {
      const times = [...previous.preferredTimes];
      times[index] = value;
      return { ...previous, preferredTimes: times };
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSuccess(null);
    setError(null);
    try {
      const response = await fetch("/api/agent", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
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
      setSuccess(
        "Réglages enregistrés. Les prochains créneaux seront pris en compte au passage du planificateur.",
      );
      router.refresh();
    } catch {
      setError("Impossible de joindre le serveur. Vérifiez votre connexion.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="animate-in space-y-5">
      <section className="card p-5 sm:p-7">
        <div className="mb-6 flex items-start gap-3">
          <span className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Icon name="sparkles" size={18} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink">Ligne éditoriale</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              Décrivez la thématique et la voix de votre chaîne. Gemini s&apos;en sert pour chaque script.
            </p>
          </div>
        </div>

        <div className="space-y-5">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="settings-niche" className="label">
                Niche / thématique
              </label>
              <span className="text-[11px] tabular-nums text-muted">
                {form.niche.length}/600
              </span>
            </div>
            <textarea
              id="settings-niche"
              className="textarea"
              maxLength={600}
              minLength={10}
              required
              value={form.niche}
              onChange={(event) => update("niche", event.target.value)}
              placeholder="Exemple : opportunités locales au Bénin, énergie solaire, agents IA pour PME…"
            />
            <p className="hint mt-1.5">
              Soyez précis : public visé, sujets à couvrir, ton à adopter. Les sujets d&apos;actualité
              sont choisis par Gemini à chaque génération.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label htmlFor="settings-language" className="label">
                Langue des contenus
              </label>
              <select
                id="settings-language"
                className="select"
                value={form.language}
                onChange={(event) => changeLanguage(event.target.value)}
              >
                {LANGUAGES.map((language) => (
                  <option key={language.value} value={language.value}>
                    {language.label}
                  </option>
                ))}
              </select>
              <p className="hint mt-1.5">Titres, description, tags et voix off sont rédigés dans cette langue.</p>
            </div>

            <div>
              <label htmlFor="settings-format" className="label">
                Format vidéo
              </label>
              <select
                id="settings-format"
                className="select"
                value={form.format}
                onChange={(event) =>
                  update("format", event.target.value as AgentSettingsInput["format"])
                }
              >
                {VIDEO_FORMATS.map((format) => (
                  <option key={format.value} value={format.value}>
                    {format.label}
                  </option>
                ))}
              </select>
              <p className="hint mt-1.5">
                {VIDEO_FORMATS.find((format) => format.value === form.format)?.hint}
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="settings-voice" className="label">
              Voix off (edge-tts, repli gTTS)
            </label>
            <select
              id="settings-voice"
              className="select"
              value={form.voice}
              onChange={(event) => update("voice", event.target.value)}
            >
              {voices.map((voice) => (
                <option key={voice.value} value={voice.value}>
                  {voice.label}
                </option>
              ))}
            </select>
            <p className="hint mt-1.5">
              La voix off est générée gratuitement dans GitHub Actions, sans clé supplémentaire.
            </p>
          </div>
        </div>
      </section>

      <section className="card p-5 sm:p-7">
        <div className="mb-6 flex items-start gap-3">
          <span className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Icon name="calendar" size={18} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink">Rythme et planification</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              Le planificateur externe appelle <code className="font-mono text-xs">/api/cron</code> toutes
              les 15 minutes et lance les créneaux arrivés à échéance.
            </p>
          </div>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="settings-frequency" className="label">
              Vidéos par jour (quota quotidien)
            </label>
            <select
              id="settings-frequency"
              className="select"
              value={form.videosPerDay}
              onChange={(event) => changeFrequency(Number(event.target.value))}
            >
              {frequencyOptions.map((count) => (
                <option key={count} value={count}>
                  {count} vidéo{count > 1 ? "s" : ""} par jour
                </option>
              ))}
            </select>
            <p className="hint mt-1.5">
              Chaque génération, manuelle ou planifiée, consomme une unité de ce quota.
            </p>
          </div>

          <div>
            <label htmlFor="settings-timezone" className="label">
              Fuseau horaire
            </label>
            <select
              id="settings-timezone"
              className="select"
              value={form.timezone}
              onChange={(event) => update("timezone", event.target.value)}
            >
              {TIMEZONE_OPTIONS.map((timezone) => (
                <option key={timezone.value} value={timezone.value}>
                  {timezone.label}
                </option>
              ))}
            </select>
            <p className="hint mt-1.5">Les horaires et le quota du jour suivent ce fuseau.</p>
          </div>
        </div>

        <div className="mt-5">
          <p className="label">Horaires préférés</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {form.preferredTimes.map((time, index) => (
              <div key={index}>
                <label htmlFor={`settings-time-${index}`} className="mb-1 block text-[11px] font-medium text-muted">
                  Créneau {index + 1}
                </label>
                <input
                  id={`settings-time-${index}`}
                  type="time"
                  className="input tabular-nums"
                  required
                  value={time}
                  onChange={(event) => changeTime(index, event.target.value)}
                />
              </div>
            ))}
          </div>
          <p className="hint mt-2">
            Une tolérance de 55 minutes est appliquée après chaque horaire. Un créneau déjà traité
            n&apos;est jamais dupliqué.
          </p>
        </div>
      </section>

      <section className="card p-5 sm:p-7">
        <div className="mb-6 flex items-start gap-3">
          <span className="inline-flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Icon name="shield" size={18} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink">Mode de publication</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              Choisissez si les vidéos partent directement sur YouTube ou passent par votre validation.
            </p>
          </div>
        </div>

        <div role="radiogroup" aria-label="Mode de publication" className="grid gap-3 md:grid-cols-2">
          {AGENT_MODES.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={form.mode === option.value}
              className="mode-option"
              onClick={() => update("mode", option.value)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span>
                <span className="block text-sm font-semibold text-ink">{option.label}</span>
                <span className="mt-1 block text-xs leading-relaxed text-muted">{option.hint}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="hint mt-3">
          En mode validation, la vidéo rendue est conservée 30 jours en artefact GitHub Actions en
          attendant votre décision dans la file d&apos;attente.
        </p>
      </section>

      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-panel px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-h-5 text-sm" aria-live="polite">
          {success ? (
            <p className="flex items-start gap-2 leading-relaxed text-ok">
              <Icon name="check" size={17} className="mt-0.5 flex-none" />
              <span>{success}</span>
            </p>
          ) : error ? (
            <p className="flex items-start gap-2 leading-relaxed text-danger" role="alert">
              <Icon name="alert" size={17} className="mt-0.5 flex-none" />
              <span>{error}</span>
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-muted">
              Les modifications s&apos;appliquent aux prochaines générations. Les tâches déjà créées
              gardent leurs réglages.
            </p>
          )}
        </div>
        <button type="submit" disabled={saving} className="btn btn-primary btn-lg shrink-0">
          <Icon name={saving ? "loader" : "check"} size={18} className={saving ? "animate-spin" : undefined} />
          <span>{saving ? "Enregistrement…" : "Enregistrer les réglages"}</span>
        </button>
      </div>
    </form>
  );
}
