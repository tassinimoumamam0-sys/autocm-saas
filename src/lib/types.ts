import type {
  AgentMode,
  JobStatus,
  LanguageCode,
  Platform,
  VideoFormat,
} from "./constants";

export type { AgentMode, JobStatus, LanguageCode, Platform, VideoFormat };

export interface User {
  id: string;
  email: string;
  createdAt: string;
}

export interface AgentSettings {
  userId: string;
  isActive: boolean;
  niche: string;
  language: LanguageCode;
  format: VideoFormat;
  voice: string;
  mode: AgentMode;
  videosPerDay: number;
  preferredTimes: string[];
  timezone: string;
  /** Durée exacte cible de chaque vidéo (10 à 600 secondes). */
  targetDurationSec: number;
  /** Nombre d'images pour les publications image / carrousel (1, 3, 5, 10). */
  imageCount: number;
  /** Plateformes cibles : YouTube obligatoire, TikTok/Facebook en cross-post. */
  platforms: Platform[];
  /** Mode simulation : tout est généré et archivé, aucune publication réelle. */
  dryRun: boolean;
  /** Personnage récurrent (character sheet) et couleur dominante. */
  characterName: string;
  characterColor: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSettingsInput {
  niche: string;
  language: LanguageCode;
  format: VideoFormat;
  voice: string;
  mode: AgentMode;
  videosPerDay: number;
  preferredTimes: string[];
  timezone: string;
  targetDurationSec: number;
  imageCount: number;
  platforms: Platform[];
  dryRun: boolean;
  characterName: string;
  characterColor: string;
}

export interface YouTubeAccountSummary {
  channelId: string | null;
  channelTitle: string | null;
  channelThumbnail: string | null;
  tokenExpiresAt: string;
  tokenError: string | null;
  connectedAt: string;
  updatedAt: string;
  hasRefreshToken: boolean;
}

/** Segment de script minuté (texte + prompt visuel synchronisé). */
export interface ScriptSegment {
  text: string;
  visualPrompt: string;
  startSec: number;
  endSec: number;
}

/** Paquet de contenu produit par les agents 2 à 5. */
export interface JobContent {
  hook: string;
  segments: ScriptSegment[];
  visualPrompts: string[];
  thumbnailText: string;
  thumbnailPrompt: string;
  imagePostPrompts: string[];
  imageCount: number;
  imageStyle: string;
  trendSource: string | null;
}

export interface QaIssue {
  code: string;
  severity: "info" | "warning" | "blocking";
  message: string;
}

export interface QaReport {
  verdict: "pass" | "draft" | "block";
  score: number;
  issues: QaIssue[];
  checkedAt: string;
}

export interface Job {
  id: string;
  userId: string;
  title: string;
  description: string;
  tags: string[];
  voiceoverScript: string;
  pixabaySearchQueries: string[];
  language: LanguageCode;
  niche: string;
  format: VideoFormat;
  voice: string;
  mode: AgentMode;
  status: JobStatus;
  youtubeVideoId: string | null;
  youtubeUrl: string | null;
  errorMessage: string | null;
  workflowRunId: string | null;
  scheduleKey: string | null;
  scheduledFor: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  targetDurationSec: number;
  imageCount: number;
  platforms: Platform[];
  dryRun: boolean;
  characterName: string;
  characterColor: string;
  content: JobContent | null;
  qaReport: QaReport | null;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  userId: string;
  jobId: string | null;
  type: string;
  level: "info" | "success" | "warning" | "error";
  message: string;
  createdAt: string;
}

export interface JobMetadata {
  title: string;
  description: string;
  tags: string[];
  voiceoverScript: string;
  pixabaySearchQueries: string[];
  content: JobContent;
  qaReport: QaReport | null;
}

export interface UpcomingSlot {
  scheduleKey: string;
  scheduledFor: string;
  localDate: string;
  localTime: string;
  label: string;
}

export type EnvStatus = "ok" | "missing" | "invalid";

export interface EnvCheck {
  name: string;
  label: string;
  description: string;
  group:
    | "Application"
    | "Base de données"
    | "IA & médias"
    | "Automatisation"
    | "YouTube"
    | "Distribution";
  status: EnvStatus;
  detail: string;
}

export const JOB_STATUS_ORDER: JobStatus[] = [
  "awaiting_approval",
  "generating",
  "uploading",
  "queued",
  "scheduled",
  "blocked",
  "failed",
  "published",
  "rejected",
];
