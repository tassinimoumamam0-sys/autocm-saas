import type {
  AgentMode,
  JobStatus,
  LanguageCode,
  VideoFormat,
} from "./constants";

export type { AgentMode, JobStatus, LanguageCode, VideoFormat };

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
  group: "Application" | "Base de données" | "IA & médias" | "Automatisation" | "YouTube";
  status: EnvStatus;
  detail: string;
}

export const JOB_STATUS_ORDER: JobStatus[] = [
  "awaiting_approval",
  "generating",
  "uploading",
  "queued",
  "scheduled",
  "failed",
  "published",
  "rejected",
];
