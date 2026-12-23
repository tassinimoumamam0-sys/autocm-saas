import { logActivity } from "./activities";
import { listActiveAgentSettings } from "./agent";
import {
  DEFAULT_CHARACTER_COLOR,
  DEFAULT_CHARACTER_NAME,
  DEFAULT_IMAGE_COUNT,
  DEFAULT_PLATFORMS,
  DEFAULT_VIDEO_DURATION,
  JOB_STATUSES,
  PLATFORM_VALUES,
  type AgentMode,
  type JobStatus,
  type LanguageCode,
  type Platform,
  type VideoFormat,
} from "./constants";
import { newId } from "./crypto";
import { dbExecute, firstRow, rowsToObjects } from "./db";
import { errorMessage } from "./http";
import { dispatchYouTubeWorkflow } from "./github";
import { generateContentPackage } from "./pipeline";
import {
  addDaysToDateStr,
  formatSlotLabel,
  getDayBoundsUtc,
  zonedDateTimeToUtc,
} from "./time";
import type {
  AgentSettings,
  Job,
  JobContent,
  JobMetadata,
  QaReport,
  UpcomingSlot,
} from "./types";
import { getValidAccessToken, getYoutubeAccount } from "./youtube";

export const CRON_WINDOW_MINUTES = 55;

export class DispatchFailure extends Error {
  readonly jobId: string;

  constructor(jobId: string, message: string) {
    super(message);
    this.name = "DispatchFailure";
    this.jobId = jobId;
  }
}

interface JobRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  tags: string;
  voiceover_script: string;
  pixabay_search_queries: string;
  language: string;
  niche: string;
  format: string;
  voice: string;
  mode: string;
  status: string;
  youtube_video_id: string | null;
  youtube_url: string | null;
  error_message: string | null;
  workflow_run_id: string | null;
  schedule_key: string | null;
  scheduled_for: string | null;
  approved_at: string | null;
  published_at: string | null;
  target_duration_sec: number | null;
  image_count: number | null;
  platforms: string | null;
  dry_run: number | null;
  character_name: string | null;
  character_color: string | null;
  content_json: string | null;
  qa_json: string | null;
  created_at: string;
  updated_at: string;
}

const JOB_COLUMNS = `id, user_id, title, description, tags, voiceover_script,
  pixabay_search_queries, language, niche, format, voice, mode, status,
  youtube_video_id, youtube_url, error_message, workflow_run_id, schedule_key,
  scheduled_for, approved_at, published_at, target_duration_sec, image_count,
  platforms, dry_run, character_name, character_color, content_json, qa_json,
  created_at, updated_at`;

function parseStringList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function parseJsonObject<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

function parsePlatforms(raw: string | null): Platform[] {
  const values = parseStringList(raw).filter((item): item is Platform =>
    (PLATFORM_VALUES as string[]).includes(item),
  );
  const unique = Array.from(new Set(values));
  if (unique.length === 0) return [...DEFAULT_PLATFORMS];
  if (!unique.includes("youtube")) unique.unshift("youtube");
  return unique;
}

function asJobStatus(value: string): JobStatus {
  return (JOB_STATUSES as readonly string[]).includes(value)
    ? (value as JobStatus)
    : "failed";
}

function mapJobRow(row: JobRow): Job {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    description: row.description,
    tags: parseStringList(row.tags),
    voiceoverScript: row.voiceover_script,
    pixabaySearchQueries: parseStringList(row.pixabay_search_queries),
    language: (row.language === "en" ? "en" : "fr") as LanguageCode,
    niche: row.niche,
    format: (row.format === "horizontal" ? "horizontal" : "vertical") as VideoFormat,
    voice: row.voice,
    mode: (row.mode === "auto" ? "auto" : "approval") as AgentMode,
    status: asJobStatus(row.status),
    youtubeVideoId: row.youtube_video_id,
    youtubeUrl: row.youtube_url,
    errorMessage: row.error_message,
    workflowRunId: row.workflow_run_id,
    scheduleKey: row.schedule_key,
    scheduledFor: row.scheduled_for,
    approvedAt: row.approved_at,
    publishedAt: row.published_at,
    targetDurationSec: Number(row.target_duration_sec) > 0
      ? Number(row.target_duration_sec)
      : DEFAULT_VIDEO_DURATION,
    imageCount: Number(row.image_count) > 0 ? Number(row.image_count) : DEFAULT_IMAGE_COUNT,
    platforms: parsePlatforms(row.platforms),
    dryRun: Number(row.dry_run) === 1,
    characterName: row.character_name || DEFAULT_CHARACTER_NAME,
    characterColor: row.character_color || DEFAULT_CHARACTER_COLOR,
    content: parseJsonObject<JobContent>(row.content_json),
    qaReport: parseJsonObject<QaReport>(row.qa_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as Error & { code?: unknown }).code;
  return (
    code === "SQLITE_CONSTRAINT" ||
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    /UNIQUE constraint failed/i.test(error.message)
  );
}

/* -------------------------------------------------------------------------- */
/* Lecture                                                                    */
/* -------------------------------------------------------------------------- */

export async function getJobById(jobId: string): Promise<Job | null> {
  const result = await dbExecute(
    `SELECT ${JOB_COLUMNS} FROM jobs WHERE id = ?`,
    [jobId],
  );
  const row = firstRow<JobRow>(result);
  return row ? mapJobRow(row) : null;
}

export async function getJobForUser(
  jobId: string,
  userId: string,
): Promise<Job | null> {
  const result = await dbExecute(
    `SELECT ${JOB_COLUMNS} FROM jobs WHERE id = ? AND user_id = ?`,
    [jobId, userId],
  );
  const row = firstRow<JobRow>(result);
  return row ? mapJobRow(row) : null;
}

export async function listJobs(
  userId: string,
  options: { status?: JobStatus; limit?: number } = {},
): Promise<Job[]> {
  const limit = Math.min(200, Math.max(1, options.limit ?? 100));
  const result = options.status
    ? await dbExecute(
        `SELECT ${JOB_COLUMNS} FROM jobs
         WHERE user_id = ? AND status = ?
         ORDER BY created_at DESC LIMIT ?`,
        [userId, options.status, limit],
      )
    : await dbExecute(
        `SELECT ${JOB_COLUMNS} FROM jobs
         WHERE user_id = ?
         ORDER BY created_at DESC LIMIT ?`,
        [userId, limit],
      );
  return rowsToObjects<JobRow>(result).map(mapJobRow);
}

/** Derniers scripts (voix off) pour la détection de contenu réutilisé (QA). */
export async function listRecentScripts(
  userId: string,
  limit = 20,
): Promise<string[]> {
  const safeLimit = Math.min(50, Math.max(1, limit));
  const result = await dbExecute(
    `SELECT voiceover_script FROM jobs
     WHERE user_id = ? AND length(voiceover_script) > 20
     ORDER BY created_at DESC LIMIT ?`,
    [userId, safeLimit],
  );
  return rowsToObjects<{ voiceover_script: string }>(result)
    .map((row) => row.voiceover_script)
    .filter((text) => typeof text === "string" && text.trim().length > 0);
}

export async function countJobsCreatedBetween(
  userId: string,
  start: Date,
  end: Date,
): Promise<number> {
  const result = await dbExecute(
    `SELECT COUNT(*) AS count FROM jobs
     WHERE user_id = ? AND created_at >= ? AND created_at < ?`,
    [userId, start.toISOString(), end.toISOString()],
  );
  const row = firstRow<{ count: number | bigint }>(result);
  return row ? Number(row.count) : 0;
}

export async function listJobsCreatedBetween(
  userId: string,
  start: Date,
  end: Date,
): Promise<Job[]> {
  const result = await dbExecute(
    `SELECT ${JOB_COLUMNS} FROM jobs
     WHERE user_id = ? AND created_at >= ? AND created_at < ?
     ORDER BY created_at DESC`,
    [userId, start.toISOString(), end.toISOString()],
  );
  return rowsToObjects<JobRow>(result).map(mapJobRow);
}

export async function listPublishedBetween(
  userId: string,
  start: Date,
  end: Date,
): Promise<Job[]> {
  const result = await dbExecute(
    `SELECT ${JOB_COLUMNS} FROM jobs
     WHERE user_id = ? AND status = 'published'
       AND published_at IS NOT NULL
       AND published_at >= ? AND published_at < ?
     ORDER BY published_at DESC`,
    [userId, start.toISOString(), end.toISOString()],
  );
  return rowsToObjects<JobRow>(result).map(mapJobRow);
}

export async function getJobStatusCounts(
  userId: string,
): Promise<Record<JobStatus, number>> {
  const counts = Object.fromEntries(
    JOB_STATUSES.map((status) => [status, 0]),
  ) as Record<JobStatus, number>;
  const result = await dbExecute(
    "SELECT status, COUNT(*) AS count FROM jobs WHERE user_id = ? GROUP BY status",
    [userId],
  );
  for (const row of rowsToObjects<{ status: string; count: number | bigint }>(result)) {
    const status = asJobStatus(row.status);
    counts[status] = Number(row.count);
  }
  return counts;
}

export async function listScheduleKeys(userId: string): Promise<string[]> {
  const result = await dbExecute(
    "SELECT schedule_key FROM jobs WHERE user_id = ? AND schedule_key IS NOT NULL",
    [userId],
  );
  return rowsToObjects<{ schedule_key: string }>(result).map((row) => row.schedule_key);
}

/* -------------------------------------------------------------------------- */
/* Quota et créneaux                                                          */
/* -------------------------------------------------------------------------- */

export interface DailyQuota {
  used: number;
  limit: number;
  remaining: number;
  localDate: string;
  dayStart: Date;
  dayEnd: Date;
}

/** Quota du jour : tâches créées entre minuit et minuit dans le fuseau de l'agent. */
export async function getDailyQuota(
  userId: string,
  settings: Pick<AgentSettings, "timezone" | "videosPerDay">,
  now = new Date(),
): Promise<DailyQuota> {
  const bounds = getDayBoundsUtc(now, settings.timezone);
  const used = await countJobsCreatedBetween(userId, bounds.start, bounds.end);
  const limit = settings.videosPerDay;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    localDate: bounds.localDate,
    dayStart: bounds.start,
    dayEnd: bounds.end,
  };
}

export interface DueSlot {
  scheduleKey: string;
  scheduledFor: Date;
  localDate: string;
  localTime: string;
}

/**
 * Créneaux arrivés à échéance dans la fenêtre de tolérance. Le planificateur
 * est prévu pour être appelé toutes les 15 minutes ; la fenêtre de 55 minutes
 * absorbe les retards et le classeur d'identifiants empêche les doublons.
 */
export function getDueSlots(
  settings: Pick<AgentSettings, "preferredTimes" | "timezone">,
  now = new Date(),
  windowMinutes = CRON_WINDOW_MINUTES,
): DueSlot[] {
  const today = getDayBoundsUtc(now, settings.timezone).localDate;
  const dates = [addDaysToDateStr(today, -1), today];
  const nowMs = now.getTime();
  const windowMs = windowMinutes * 60 * 1000;
  const due: DueSlot[] = [];

  for (const localDate of dates) {
    for (const localTime of settings.preferredTimes) {
      const scheduledFor = zonedDateTimeToUtc(localDate, localTime, settings.timezone);
      const targetMs = scheduledFor.getTime();
      if (nowMs >= targetMs && nowMs < targetMs + windowMs) {
        due.push({
          scheduleKey: `${localDate}|${localTime}`,
          scheduledFor,
          localDate,
          localTime,
        });
      }
    }
  }
  due.sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
  return due;
}

/** Prochains créneaux planifiés (pour le calendrier), hors tâches déjà créées. */
export async function getUpcomingSlots(
  userId: string,
  settings: Pick<AgentSettings, "preferredTimes" | "timezone" | "videosPerDay">,
  now = new Date(),
  limit = 8,
): Promise<UpcomingSlot[]> {
  const bounds = getDayBoundsUtc(now, settings.timezone);
  const [existingKeys, todayCount] = await Promise.all([
    listScheduleKeys(userId),
    countJobsCreatedBetween(userId, bounds.start, bounds.end),
  ]);
  const existing = new Set(existingKeys);
  const slots: UpcomingSlot[] = [];
  const nowMs = now.getTime();

  for (let dayOffset = 0; dayOffset < 9 && slots.length < limit; dayOffset += 1) {
    const localDate = addDaysToDateStr(bounds.localDate, dayOffset);
    if (dayOffset === 0 && todayCount >= settings.videosPerDay) continue;
    for (const localTime of settings.preferredTimes) {
      const scheduleKey = `${localDate}|${localTime}`;
      if (existing.has(scheduleKey)) continue;
      const scheduledFor = zonedDateTimeToUtc(localDate, localTime, settings.timezone);
      if (scheduledFor.getTime() <= nowMs) continue;
      slots.push({
        scheduleKey,
        scheduledFor: scheduledFor.toISOString(),
        localDate,
        localTime,
        label: formatSlotLabel(localDate, localTime, bounds.localDate),
      });
      if (slots.length >= limit) break;
    }
  }
  return slots;
}

/* -------------------------------------------------------------------------- */
/* Création et cycle de vie                                                   */
/* -------------------------------------------------------------------------- */

export interface CreateJobInput {
  userId: string;
  settings: AgentSettings;
  metadata: JobMetadata;
  scheduleKey?: string | null;
  scheduledFor?: string | null;
}

/** Enregistre une tâche `queued` (ou `blocked` si le QA est bloquant). */
export async function createJobRecord(input: CreateJobInput): Promise<Job> {
  const now = new Date().toISOString();
  const blocked = input.metadata.qaReport?.verdict === "block";
  const status: JobStatus = blocked ? "blocked" : "queued";
  const job: Job = {
    id: newId(),
    userId: input.userId,
    title: input.metadata.title,
    description: input.metadata.description,
    tags: input.metadata.tags,
    voiceoverScript: input.metadata.voiceoverScript,
    pixabaySearchQueries: input.metadata.pixabaySearchQueries,
    language: input.settings.language,
    niche: input.settings.niche,
    format: input.settings.format,
    voice: input.settings.voice,
    mode: input.settings.mode,
    status,
    youtubeVideoId: null,
    youtubeUrl: null,
    errorMessage: blocked
      ? input.metadata.qaReport?.issues
          .filter((issue) => issue.severity === "blocking")
          .map((issue) => `[${issue.code}] ${issue.message}`)
          .join(" ") ?? "Contrôle qualité bloquant."
      : null,
    workflowRunId: null,
    scheduleKey: input.scheduleKey ?? null,
    scheduledFor: input.scheduledFor ?? null,
    approvedAt: null,
    publishedAt: null,
    targetDurationSec: input.settings.targetDurationSec,
    imageCount: input.settings.imageCount,
    platforms: input.settings.platforms,
    dryRun: input.settings.dryRun,
    characterName: input.settings.characterName,
    characterColor: input.settings.characterColor,
    content: input.metadata.content,
    qaReport: input.metadata.qaReport,
    createdAt: now,
    updatedAt: now,
  };

  await dbExecute(
    `INSERT INTO jobs (
       id, user_id, title, description, tags, voiceover_script,
       pixabay_search_queries, language, niche, format, voice, mode, status,
       youtube_video_id, youtube_url, error_message, workflow_run_id,
       schedule_key, scheduled_for, approved_at, published_at,
       target_duration_sec, image_count, platforms, dry_run, character_name,
       character_color, content_json, qa_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL,
       ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      job.id,
      job.userId,
      job.title,
      job.description,
      JSON.stringify(job.tags),
      job.voiceoverScript,
      JSON.stringify(job.pixabaySearchQueries),
      job.language,
      job.niche,
      job.format,
      job.voice,
      job.mode,
      job.status,
      job.errorMessage,
      job.scheduleKey,
      job.scheduledFor,
      job.targetDurationSec,
      job.imageCount,
      JSON.stringify(job.platforms),
      job.dryRun ? 1 : 0,
      job.characterName,
      job.characterColor,
      job.content ? JSON.stringify(job.content) : null,
      job.qaReport ? JSON.stringify(job.qaReport) : null,
      job.createdAt,
      job.updatedAt,
    ],
  );
  return job;
}

export async function markJobFailed(jobId: string, message: string): Promise<void> {
  await dbExecute(
    `UPDATE jobs SET status = 'failed', error_message = ?, updated_at = ?
     WHERE id = ? AND status NOT IN ('published', 'rejected')`,
    [message.slice(0, 4000), new Date().toISOString(), jobId],
  );
}

/** Crée la tâche, journalise, puis déclenche le workflow GitHub Actions. */
export async function createAndDispatchJob(input: CreateJobInput): Promise<Job> {
  const job = await createJobRecord(input);
  await logActivity({
    userId: job.userId,
    jobId: job.id,
    type: "job_created",
    level: job.status === "blocked" ? "warning" : "info",
    message:
      job.status === "blocked"
        ? `Tâche bloquée par le contrôle qualité : « ${job.title} ».`
        : `Nouvelle tâche créée : « ${job.title} ».`,
  });

  if (job.status === "blocked") {
    return job;
  }

  try {
    await dispatchYouTubeWorkflow({ jobId: job.id, action: "generate" });
  } catch (error) {
    const message = errorMessage(
      error,
      "Le déclenchement du workflow GitHub Actions a échoué.",
    );
    await markJobFailed(job.id, message);
    await logActivity({
      userId: job.userId,
      jobId: job.id,
      type: "dispatch_failed",
      level: "error",
      message: `Impossible de démarrer le moteur vidéo pour « ${job.title} » : ${message}`,
    });
    throw new DispatchFailure(job.id, message);
  }

  return job;
}

export async function approveJobRecord(jobId: string): Promise<void> {
  const now = new Date().toISOString();
  await dbExecute(
    `UPDATE jobs SET status = 'queued', approved_at = ?, error_message = NULL, updated_at = ?
     WHERE id = ?`,
    [now, now, jobId],
  );
}

export async function revertJobToAwaitingApproval(jobId: string): Promise<void> {
  await dbExecute(
    `UPDATE jobs SET status = 'awaiting_approval', approved_at = NULL, updated_at = ?
     WHERE id = ? AND status IN ('queued', 'failed')`,
    [new Date().toISOString(), jobId],
  );
}

export async function rejectJobRecord(jobId: string): Promise<void> {
  await dbExecute(
    `UPDATE jobs SET status = 'rejected', updated_at = ?
     WHERE id = ? AND status = 'awaiting_approval'`,
    [new Date().toISOString(), jobId],
  );
}

/** Remet une tâche en échec ou bloquée dans la file pour un nouveau rendu. */
export async function prepareJobRetry(jobId: string): Promise<void> {
  const now = new Date().toISOString();
  await dbExecute(
    `UPDATE jobs
     SET status = 'queued', error_message = NULL, youtube_video_id = NULL,
         youtube_url = NULL, workflow_run_id = NULL, approved_at = NULL,
         published_at = NULL, updated_at = ?
     WHERE id = ? AND status IN ('failed', 'blocked')`,
    [now, jobId],
  );
}

/* -------------------------------------------------------------------------- */
/* Planificateur externe (cron-job.org)                                       */
/* -------------------------------------------------------------------------- */

export interface CronResult {
  ok: true;
  processedAt: string;
  generated: { jobId: string; userId: string; scheduleKey: string }[];
  skipped: { userId: string; reason: string }[];
  errors: { userId: string; message: string }[];
}

/**
 * Traite tous les agents actifs : pour chaque créneau dû, vérifie la chaîne
 * YouTube et le quota, exécute la chaîne des 9 agents (Gemini + QA), enregistre
 * la tâche puis déclenche le workflow.
 */
export async function processCron(now = new Date()): Promise<CronResult> {
  const result: CronResult = {
    ok: true,
    processedAt: now.toISOString(),
    generated: [],
    skipped: [],
    errors: [],
  };

  const agents = await listActiveAgentSettings();

  for (const settings of agents) {
    const userId = settings.userId;
    const dueSlots = getDueSlots(settings, now);
    if (dueSlots.length === 0) continue;

    const exists = await getYoutubeAccount(userId);
    if (!exists) {
      result.skipped.push({ userId, reason: "youtube_not_connected" });
      continue;
    }

    let quota = await getDailyQuota(userId, settings, now);
    if (quota.remaining <= 0) {
      result.skipped.push({ userId, reason: "daily_quota_reached" });
      continue;
    }

    const existingKeys = new Set(await listScheduleKeys(userId));
    if (dueSlots.every((slot) => existingKeys.has(slot.scheduleKey))) {
      continue;
    }

    try {
      await getValidAccessToken(userId);
    } catch (error) {
      const message = errorMessage(error);
      result.skipped.push({ userId, reason: message });
      result.errors.push({ userId, message: `YouTube : ${message}` });
      continue;
    }

    const previousScripts = await listRecentScripts(userId);

    for (const slot of dueSlots) {
      if (existingKeys.has(slot.scheduleKey)) continue;

      quota = await getDailyQuota(userId, settings, now);
      if (quota.remaining <= 0) {
        result.skipped.push({ userId, reason: "daily_quota_reached" });
        break;
      }

      let metadata: JobMetadata;
      try {
        metadata = await generateContentPackage(settings, { previousScripts });
      } catch (error) {
        const message = errorMessage(error, "Échec de la génération du contenu.");
        await logActivity({
          userId,
          type: "script_failed",
          level: "error",
          message: `Planificateur : échec de la génération du contenu — ${message}`,
        });
        result.errors.push({ userId, message });
        break;
      }

      try {
        const job = await createAndDispatchJob({
          userId,
          settings,
          metadata,
          scheduleKey: slot.scheduleKey,
          scheduledFor: slot.scheduledFor.toISOString(),
        });
        existingKeys.add(slot.scheduleKey);
        result.generated.push({
          jobId: job.id,
          userId,
          scheduleKey: slot.scheduleKey,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          existingKeys.add(slot.scheduleKey);
          continue;
        }
        result.errors.push({ userId, message: errorMessage(error) });
        break;
      }
    }
  }

  return result;
}
