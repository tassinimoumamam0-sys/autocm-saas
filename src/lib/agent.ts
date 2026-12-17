import {
  AGENT_MODES,
  DEFAULT_NICHE,
  DEFAULT_PREFERRED_TIMES,
  DEFAULT_TIMEZONE,
  LANGUAGES,
  MAX_VIDEOS_PER_DAY,
  TIMEZONE_OPTIONS,
  VIDEO_FORMATS,
  VOICE_OPTIONS,
  defaultVoiceForLanguage,
  type AgentMode,
  type LanguageCode,
  type VideoFormat,
} from "./constants";
import { dbExecute, firstRow, rowsToObjects } from "./db";
import type { AgentSettings, AgentSettingsInput } from "./types";

interface AgentRow {
  user_id: string;
  is_active: number;
  niche: string;
  language: string;
  format: string;
  voice: string;
  mode: string;
  videos_per_day: number;
  preferred_times: string;
  timezone: string;
  created_at: string;
  updated_at: string;
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function mapAgentRow(row: AgentRow): AgentSettings {
  const language: LanguageCode = row.language === "en" ? "en" : "fr";
  const format: VideoFormat = row.format === "horizontal" ? "horizontal" : "vertical";
  const mode: AgentMode = row.mode === "auto" ? "auto" : "approval";
  const voiceValues = VOICE_OPTIONS.map((option) => option.value as string);
  const voice = voiceValues.includes(row.voice)
    ? row.voice
    : defaultVoiceForLanguage(language);
  const times = parseStringArray(row.preferred_times).filter((time) =>
    /^([01]\d|2[0-3]):[0-5]\d$/.test(time),
  );
  const videosPerDay = Math.min(
    MAX_VIDEOS_PER_DAY,
    Math.max(1, Number.isFinite(row.videos_per_day) ? Math.trunc(row.videos_per_day) : 1),
  );
  return {
    userId: row.user_id,
    isActive: Number(row.is_active) === 1,
    niche: row.niche,
    language,
    format,
    voice,
    mode,
    videosPerDay,
    preferredTimes: times.length > 0 ? times : ["18:00"],
    timezone: row.timezone || DEFAULT_TIMEZONE,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function selectAgentSettings(userId: string): Promise<AgentSettings | null> {
  const result = await dbExecute(
    `SELECT user_id, is_active, niche, language, format, voice, mode,
            videos_per_day, preferred_times, timezone, created_at, updated_at
     FROM agent_settings WHERE user_id = ?`,
    [userId],
  );
  const row = firstRow<AgentRow>(result);
  return row ? mapAgentRow(row) : null;
}

async function insertAgentSettingsRow(userId: string): Promise<void> {
  const now = new Date().toISOString();
  await dbExecute(
    `INSERT OR IGNORE INTO agent_settings
      (user_id, is_active, niche, language, format, voice, mode,
       videos_per_day, preferred_times, timezone, created_at, updated_at)
     VALUES (?, 1, ?, 'fr', 'vertical', ?, 'approval', 1, ?, ?, ?, ?)`,
    [
      userId,
      DEFAULT_NICHE,
      defaultVoiceForLanguage("fr"),
      JSON.stringify([DEFAULT_PREFERRED_TIMES[2] ?? "18:00"]),
      DEFAULT_TIMEZONE,
      now,
      now,
    ],
  );
}

/** Retourne les réglages de l'agent, en créant les valeurs par défaut si besoin. */
export async function getAgentSettings(userId: string): Promise<AgentSettings> {
  const existing = await selectAgentSettings(userId);
  if (existing) return existing;
  await insertAgentSettingsRow(userId);
  const created = await selectAgentSettings(userId);
  if (!created) throw new Error("Impossible de créer les réglages de l'agent.");
  return created;
}

export async function updateAgentSettings(
  userId: string,
  input: AgentSettingsInput,
): Promise<AgentSettings> {
  await getAgentSettings(userId);
  const now = new Date().toISOString();
  await dbExecute(
    `UPDATE agent_settings
     SET niche = ?, language = ?, format = ?, voice = ?, mode = ?,
         videos_per_day = ?, preferred_times = ?, timezone = ?, updated_at = ?
     WHERE user_id = ?`,
    [
      input.niche,
      input.language,
      input.format,
      input.voice,
      input.mode,
      input.videosPerDay,
      JSON.stringify(input.preferredTimes),
      input.timezone,
      now,
      userId,
    ],
  );
  return getAgentSettings(userId);
}

export async function setAgentActive(
  userId: string,
  active: boolean,
): Promise<AgentSettings> {
  await getAgentSettings(userId);
  await dbExecute(
    `UPDATE agent_settings SET is_active = ?, updated_at = ? WHERE user_id = ?`,
    [active ? 1 : 0, new Date().toISOString(), userId],
  );
  return getAgentSettings(userId);
}

/** Tous les agents actifs (utilisé par le planificateur). */
export async function listActiveAgentSettings(): Promise<AgentSettings[]> {
  const result = await dbExecute(
    `SELECT user_id, is_active, niche, language, format, voice, mode,
            videos_per_day, preferred_times, timezone, created_at, updated_at
     FROM agent_settings
     WHERE is_active = 1
     ORDER BY created_at ASC`,
  );
  return rowsToObjects<AgentRow>(result).map(mapAgentRow);
}

function isOneOf(value: string, allowed: readonly string[]): boolean {
  return allowed.includes(value);
}

/** Valide et normalise les réglages envoyés par le client. */
export function validateAgentSettingsInput(raw: unknown): AgentSettingsInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError("Données de réglages invalides.");
  }
  const data = raw as Record<string, unknown>;

  const niche = typeof data.niche === "string" ? data.niche.trim().replace(/\s+/g, " ") : "";
  if (niche.length < 10 || niche.length > 600) {
    throw new ValidationError(
      "La thématique doit contenir entre 10 et 600 caractères.",
    );
  }

  const languageRaw = typeof data.language === "string" ? data.language : "";
  const languageValues = LANGUAGES.map((item) => item.value as string);
  if (!isOneOf(languageRaw, languageValues)) {
    throw new ValidationError("Langue non prise en charge.");
  }
  const language = languageRaw as LanguageCode;

  const formatRaw = typeof data.format === "string" ? data.format : "";
  const formatValues = VIDEO_FORMATS.map((item) => item.value as string);
  if (!isOneOf(formatRaw, formatValues)) {
    throw new ValidationError("Format vidéo non pris en charge.");
  }
  const format = formatRaw as VideoFormat;

  const modeRaw = typeof data.mode === "string" ? data.mode : "";
  const modeValues = AGENT_MODES.map((item) => item.value as string);
  if (!isOneOf(modeRaw, modeValues)) {
    throw new ValidationError("Mode de publication non pris en charge.");
  }
  const mode = modeRaw as AgentMode;

  const voiceRaw = typeof data.voice === "string" ? data.voice : "";
  const voiceOption = VOICE_OPTIONS.find((option) => option.value === voiceRaw);
  if (!voiceOption || voiceOption.language !== language) {
    throw new ValidationError("La voix choisie ne correspond pas à la langue.");
  }

  const videosPerDay = data.videosPerDay;
  if (
    typeof videosPerDay !== "number" ||
    !Number.isInteger(videosPerDay) ||
    videosPerDay < 1 ||
    videosPerDay > MAX_VIDEOS_PER_DAY
  ) {
    throw new ValidationError(
      `La fréquence doit être un nombre entier entre 1 et ${MAX_VIDEOS_PER_DAY} vidéos par jour.`,
    );
  }

  if (!Array.isArray(data.preferredTimes)) {
    throw new ValidationError("Les horaires préférés sont invalides.");
  }
  const rawTimes = data.preferredTimes;
  if (rawTimes.some((time) => typeof time !== "string")) {
    throw new ValidationError("Chaque horaire doit être au format HH:MM.");
  }
  const times = (rawTimes as string[]).map((time) => time.trim());
  if (times.length !== videosPerDay) {
    throw new ValidationError(
      `Indiquez exactement ${videosPerDay} horaire${videosPerDay > 1 ? "s" : ""} pour cette fréquence.`,
    );
  }
  if (times.some((time) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw new ValidationError("Chaque horaire doit respecter le format HH:MM.");
  }
  if (new Set(times).size !== times.length) {
    throw new ValidationError("Les horaires préférés doivent être différents.");
  }

  const timezone = typeof data.timezone === "string" ? data.timezone : "";
  const timezoneValues = TIMEZONE_OPTIONS.map((option) => option.value as string);
  if (!isOneOf(timezone, timezoneValues)) {
    throw new ValidationError("Fuseau horaire non pris en charge.");
  }

  return {
    niche,
    language,
    format,
    voice: voiceRaw,
    mode,
    videosPerDay,
    preferredTimes: [...times].sort(),
    timezone,
  };
}
