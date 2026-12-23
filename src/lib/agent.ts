import {
  AGENT_MODES,
  CHARACTER_COLORS,
  DEFAULT_CHARACTER_COLOR,
  DEFAULT_CHARACTER_NAME,
  DEFAULT_IMAGE_COUNT,
  DEFAULT_NICHE,
  DEFAULT_PLATFORMS,
  DEFAULT_PREFERRED_TIMES,
  DEFAULT_TIMEZONE,
  DEFAULT_VIDEO_DURATION,
  IMAGE_POST_COUNTS,
  LANGUAGES,
  MAX_VIDEOS_PER_DAY,
  MAX_VIDEO_DURATION,
  MIN_VIDEO_DURATION,
  PLATFORMS,
  PLATFORM_VALUES,
  TIMEZONE_OPTIONS,
  VIDEO_FORMATS,
  VOICE_OPTIONS,
  defaultVoiceForLanguage,
  type AgentMode,
  type LanguageCode,
  type Platform,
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
  target_duration_sec: number;
  image_count: number;
  platforms: string;
  dry_run: number;
  character_name: string;
  character_color: string;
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

function parsePlatforms(raw: string): Platform[] {
  const values = parseStringArray(raw).filter((item): item is Platform =>
    (PLATFORM_VALUES as string[]).includes(item),
  );
  const unique = Array.from(new Set(values));
  if (!unique.includes("youtube")) unique.unshift("youtube");
  return unique;
}

function clampDuration(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_VIDEO_DURATION;
  return Math.min(MAX_VIDEO_DURATION, Math.max(MIN_VIDEO_DURATION, Math.round(numeric)));
}

function normalizeImageCount(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_IMAGE_COUNT;
  return (IMAGE_POST_COUNTS as readonly number[]).reduce((best, candidate) =>
    Math.abs(candidate - numeric) < Math.abs(best - numeric) ? candidate : best,
  );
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
    targetDurationSec: clampDuration(row.target_duration_sec),
    imageCount: normalizeImageCount(row.image_count),
    platforms: parsePlatforms(row.platforms),
    dryRun: Number(row.dry_run) === 1,
    characterName: (row.character_name || DEFAULT_CHARACTER_NAME).trim() || DEFAULT_CHARACTER_NAME,
    characterColor: (row.character_color || DEFAULT_CHARACTER_COLOR).trim().toLowerCase() || DEFAULT_CHARACTER_COLOR,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const AGENT_COLUMNS = `user_id, is_active, niche, language, format, voice, mode,
  videos_per_day, preferred_times, timezone, target_duration_sec, image_count,
  platforms, dry_run, character_name, character_color, created_at, updated_at`;

async function selectAgentSettings(userId: string): Promise<AgentSettings | null> {
  const result = await dbExecute(
    `SELECT ${AGENT_COLUMNS} FROM agent_settings WHERE user_id = ?`,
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
       videos_per_day, preferred_times, timezone, target_duration_sec, image_count,
       platforms, dry_run, character_name, character_color, created_at, updated_at)
     VALUES (?, 1, ?, 'fr', 'vertical', ?, 'approval', 1, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    [
      userId,
      DEFAULT_NICHE,
      defaultVoiceForLanguage("fr"),
      JSON.stringify([DEFAULT_PREFERRED_TIMES[2] ?? "18:00"]),
      DEFAULT_TIMEZONE,
      DEFAULT_VIDEO_DURATION,
      DEFAULT_IMAGE_COUNT,
      JSON.stringify(DEFAULT_PLATFORMS),
      DEFAULT_CHARACTER_NAME,
      DEFAULT_CHARACTER_COLOR,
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
         videos_per_day = ?, preferred_times = ?, timezone = ?,
         target_duration_sec = ?, image_count = ?, platforms = ?, dry_run = ?,
         character_name = ?, character_color = ?, updated_at = ?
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
      input.targetDurationSec,
      input.imageCount,
      JSON.stringify(input.platforms),
      input.dryRun ? 1 : 0,
      input.characterName,
      input.characterColor,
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
    `SELECT ${AGENT_COLUMNS} FROM agent_settings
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
    throw new ValidationError("La thématique doit contenir entre 10 et 600 caractères.");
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

  const durationRaw = Number(data.targetDurationSec);
  if (
    !Number.isFinite(durationRaw) ||
    !Number.isInteger(durationRaw) ||
    durationRaw < MIN_VIDEO_DURATION ||
    durationRaw > MAX_VIDEO_DURATION
  ) {
    throw new ValidationError(
      `La durée vidéo doit être un entier entre ${MIN_VIDEO_DURATION} et ${MAX_VIDEO_DURATION} secondes.`,
    );
  }

  const imageCountRaw = Number(data.imageCount);
  if (!(IMAGE_POST_COUNTS as readonly number[]).includes(imageCountRaw)) {
    throw new ValidationError("Le nombre d'images doit valoir 1, 3, 5 ou 10.");
  }

  if (!Array.isArray(data.platforms)) {
    throw new ValidationError("Les plateformes cibles sont invalides.");
  }
  const platformValues = PLATFORMS.map((item) => item.value as string);
  const platforms = Array.from(
    new Set(
      (data.platforms as unknown[]).filter(
        (value): value is Platform =>
          typeof value === "string" && platformValues.includes(value),
      ),
    ),
  );
  if (platforms.length === 0 || !platforms.includes("youtube")) {
    throw new ValidationError("YouTube est obligatoire parmi les plateformes cibles.");
  }

  const dryRun = Boolean(data.dryRun);
  if (typeof data.dryRun !== "undefined" && typeof data.dryRun !== "boolean") {
    throw new ValidationError("Le mode simulation doit être un booléen.");
  }

  const characterName =
    typeof data.characterName === "string" ? data.characterName.trim().slice(0, 40) : "";
  if (characterName.length < 1) {
    throw new ValidationError("Le nom du personnage est requis (1 à 40 caractères).");
  }
  const colorValues = CHARACTER_COLORS as readonly string[];
  const characterColor =
    typeof data.characterColor === "string" ? data.characterColor.trim().toLowerCase() : "";
  if (!colorValues.includes(characterColor)) {
    throw new ValidationError(`La couleur du personnage doit être : ${colorValues.join(", ")}.`);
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
    targetDurationSec: durationRaw,
    imageCount: imageCountRaw,
    platforms,
    dryRun,
    characterName,
    characterColor,
  };
}
