export const LANGUAGES = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["value"];

export const VIDEO_FORMATS = [
  {
    value: "vertical",
    label: "Vertical — Shorts",
    hint: "1080 × 1920, format 9:16, pour YouTube Shorts.",
  },
  {
    value: "horizontal",
    label: "Horizontal — 16:9",
    hint: "1920 × 1080, format classique pour les vidéos longues.",
  },
] as const;

export type VideoFormat = (typeof VIDEO_FORMATS)[number]["value"];

export const AGENT_MODES = [
  {
    value: "approval",
    label: "Validation avant publication",
    hint: "La vidéo est rendue puis mise en attente. Vous l'approuvez avant l'envoi sur YouTube.",
  },
  {
    value: "auto",
    label: "Publication automatique",
    hint: "La vidéo est rendue et publiée sur YouTube sans intervention.",
  },
] as const;

export type AgentMode = (typeof AGENT_MODES)[number]["value"];

export const VOICE_OPTIONS = [
  {
    value: "fr-FR-DeniseNeural",
    label: "Denise — voix féminine (français)",
    language: "fr",
  },
  {
    value: "fr-FR-HenriNeural",
    label: "Henri — voix masculine (français)",
    language: "fr",
  },
  {
    value: "en-US-JennyNeural",
    label: "Jenny — voix féminine (anglais)",
    language: "en",
  },
  {
    value: "en-US-GuyNeural",
    label: "Guy — voix masculine (anglais)",
    language: "en",
  },
] as const;

export const TIMEZONE_OPTIONS = [
  { value: "Africa/Porto-Novo", label: "Africa/Porto-Novo (Bénin, UTC+1)" },
  { value: "Africa/Lagos", label: "Africa/Lagos (Nigeria, UTC+1)" },
  { value: "Africa/Accra", label: "Africa/Accra (Ghana, UTC+0)" },
  { value: "Africa/Abidjan", label: "Africa/Abidjan (Côte d'Ivoire, UTC+0)" },
  { value: "Africa/Dakar", label: "Africa/Dakar (Sénégal, UTC+0)" },
  { value: "Africa/Douala", label: "Africa/Douala (Cameroun, UTC+1)" },
  { value: "Africa/Kinshasa", label: "Africa/Kinshasa (RDC, UTC+1)" },
  { value: "Europe/Paris", label: "Europe/Paris (France, UTC+1/+2)" },
  { value: "UTC", label: "UTC" },
] as const;

export const DEFAULT_TIMEZONE = "Africa/Porto-Novo";

export const DEFAULT_NICHE =
  "Opportunités locales au Bénin et en Afrique de l'Ouest : opportunités économiques, énergie, agents IA et visibilité des entreprises locales.";

export const DEFAULT_PREFERRED_TIMES = [
  "08:00",
  "12:00",
  "18:00",
  "20:00",
  "21:00",
];

export const MAX_VIDEOS_PER_DAY = 5;

export const JOB_STATUSES = [
  "scheduled",
  "queued",
  "generating",
  "awaiting_approval",
  "uploading",
  "published",
  "failed",
  "rejected",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  scheduled: "Planifiée",
  queued: "En file",
  generating: "Génération",
  awaiting_approval: "À valider",
  uploading: "Publication",
  published: "Publiée",
  failed: "En échec",
  rejected: "Rejetée",
};

export function defaultVoiceForLanguage(language: string): string {
  return language === "en" ? "en-US-JennyNeural" : "fr-FR-DeniseNeural";
}
