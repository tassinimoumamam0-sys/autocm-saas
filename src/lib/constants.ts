export const LANGUAGES = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["value"];

export const VIDEO_FORMATS = [
  {
    value: "vertical",
    label: "Vertical — Shorts / Reels / TikTok",
    hint: "1080 × 1920, format 9:16, pour YouTube Shorts, TikTok et Facebook Reels.",
  },
  {
    value: "horizontal",
    label: "Horizontal — 16:9",
    hint: "1920 × 1080, format classique pour les vidéos longues YouTube.",
  },
] as const;

export type VideoFormat = (typeof VIDEO_FORMATS)[number]["value"];

/** Durées cibles proposées (l'utilisateur peut aussi saisir une durée libre 10–600 s). */
export const VIDEO_DURATIONS = [
  { value: 15, label: "15 secondes" },
  { value: 30, label: "30 secondes" },
  { value: 60, label: "60 secondes" },
  { value: 90, label: "90 secondes" },
  { value: 180, label: "3 minutes" },
  { value: 300, label: "5 minutes" },
] as const;

export type VideoDurationOption = (typeof VIDEO_DURATIONS)[number]["value"];

export const MIN_VIDEO_DURATION = 10;
export const MAX_VIDEO_DURATION = 600;
export const DEFAULT_VIDEO_DURATION = 60;

/** Nombre d'images d'une publication image / carrousel. */
export const IMAGE_POST_COUNTS = [1, 3, 5, 10] as const;
export type ImagePostCount = (typeof IMAGE_POST_COUNTS)[number];
export const DEFAULT_IMAGE_COUNT = 1;

export const PLATFORMS = [
  { value: "youtube", label: "YouTube", hint: "Short ou vidéo classique (obligatoire)." },
  { value: "tiktok", label: "TikTok", hint: "Cross-post via Content Posting API (optionnel)." },
  { value: "facebook", label: "Facebook Reels", hint: "Cross-post via Graph API (optionnel)." },
] as const;

export type Platform = (typeof PLATFORMS)[number]["value"];
export const PLATFORM_VALUES: Platform[] = ["youtube", "tiktok", "facebook"];
export const DEFAULT_PLATFORMS: Platform[] = ["youtube"];

export const CHARACTER_COLORS = [
  "bleu",
  "rouge",
  "vert",
  "violet",
  "orange",
  "noir",
  "blanc",
] as const;

export const DEFAULT_CHARACTER_NAME = "Nova";
export const DEFAULT_CHARACTER_COLOR = "bleu";

export const AGENT_MODES = [
  {
    value: "approval",
    label: "Brouillon / validation avant publication",
    hint: "La vidéo est rendue puis mise en attente. Vous l'approuvez avant l'envoi.",
  },
  {
    value: "auto",
    label: "Publication automatique",
    hint: "La vidéo est rendue et publiée sans intervention (si le QA passe).",
  },
] as const;

export type AgentMode = (typeof AGENT_MODES)[number]["value"];

export const VOICE_OPTIONS = [
  {
    value: "fr-FR-DeniseNeural",
    label: "Denise — voix féminine expressive (français)",
    language: "fr",
    rate: "+4%",
    pitch: "+2Hz",
  },
  {
    value: "fr-FR-HenriNeural",
    label: "Henri — voix masculine expressive (français)",
    language: "fr",
    rate: "+4%",
    pitch: "-2Hz",
  },
  {
    value: "fr-FR-EloiseNeural",
    label: "Éloïse — voix féminine jeune (français)",
    language: "fr",
    rate: "+3%",
    pitch: "+3Hz",
  },
  {
    value: "en-US-JennyNeural",
    label: "Jenny — voix féminine expressive (anglais)",
    language: "en",
    rate: "+4%",
    pitch: "+2Hz",
  },
  {
    value: "en-US-GuyNeural",
    label: "Guy — voix masculine expressive (anglais)",
    language: "en",
    rate: "+4%",
    pitch: "-2Hz",
  },
  {
    value: "en-US-AriaNeural",
    label: "Aria — voix féminine dynamique (anglais)",
    language: "en",
    rate: "+4%",
    pitch: "+2Hz",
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
  "Histoires courtes, faits insolites et controverses légères qui captent l'attention, avec un personnage récurrent Nova.";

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
  "blocked",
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
  blocked: "Bloquée (qualité)",
};

export function defaultVoiceForLanguage(language: string): string {
  return language === "en" ? "en-US-JennyNeural" : "fr-FR-DeniseNeural";
}
