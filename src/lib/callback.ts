import { logActivity } from "./activities";
import { dbExecute } from "./db";
import { getJobById } from "./jobs";
import type { Job } from "./types";

export class CallbackError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "CallbackError";
    this.status = status;
  }
}

export const CALLBACK_STATUSES = [
  "generating",
  "awaiting_approval",
  "uploading",
  "published",
  "failed",
  "blocked",
] as const;

export type CallbackStatus = (typeof CALLBACK_STATUSES)[number];

export interface WorkflowCallbackInput {
  jobId: string;
  status: CallbackStatus;
  youtubeVideoId?: string | null;
  youtubeUrl?: string | null;
  errorMessage?: string | null;
  workflowRunId?: string | null;
}

export interface CallbackResult {
  job: Job;
  ignored: boolean;
}

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

function isValidRunId(value: string): boolean {
  return /^\d{1,30}$/.test(value);
}

function normalizeYoutubeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const allowedHosts = new Set([
      "youtube.com",
      "m.youtube.com",
      "youtu.be",
      "music.youtube.com",
    ]);
    if (!allowedHosts.has(host)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Applique un rappel du workflow GitHub Actions avec des transitions d'état
 * strictes et idempotentes. Une tâche publiée ou rejetée n'est jamais écrasée.
 */
export async function applyWorkflowCallback(
  input: WorkflowCallbackInput,
): Promise<CallbackResult> {
  const job = await getJobById(input.jobId);
  if (!job) {
    throw new CallbackError("Tâche introuvable.", 404);
  }

  const now = new Date().toISOString();
  const runIdRaw = cleanString(input.workflowRunId, 30);

  switch (input.status) {
    case "generating": {
      if (job.status === "generating" || job.status === "uploading") {
        return { job, ignored: true };
      }
      if (job.status !== "queued") {
        throw new CallbackError(
          `Transition « generating » impossible depuis le statut « ${job.status} ».`,
          409,
        );
      }
      await dbExecute(
        "UPDATE jobs SET status = 'generating', updated_at = ? WHERE id = ?",
        [now, job.id],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_generating",
        level: "info",
        message: `Rendu vidéo démarré : « ${job.title} ».`,
      });
      break;
    }

    case "awaiting_approval": {
      if (!runIdRaw || !isValidRunId(runIdRaw)) {
        throw new CallbackError(
          "workflowRunId (identifiant numérique du run GitHub) est requis pour la validation.",
          400,
        );
      }
      if (job.status === "awaiting_approval" && job.workflowRunId === runIdRaw) {
        return { job, ignored: true };
      }
      if (job.status !== "generating" && job.status !== "queued") {
        throw new CallbackError(
          `Transition « awaiting_approval » impossible depuis le statut « ${job.status} ».`,
          409,
        );
      }
      await dbExecute(
        `UPDATE jobs
         SET status = 'awaiting_approval', workflow_run_id = ?, error_message = NULL, updated_at = ?
         WHERE id = ?`,
        [runIdRaw, now, job.id],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_awaiting_approval",
        level: "warning",
        message: job.dryRun
          ? `Simulation terminée (aucune publication réelle) : « ${job.title} ». Artefact disponible 30 jours.`
          : `Vidéo prête, en attente de votre validation : « ${job.title} ».`,
      });
      break;
    }

    case "uploading": {
      if (job.status === "uploading" || job.status === "published") {
        return { job, ignored: true };
      }
      if (
        job.status !== "queued" &&
        job.status !== "generating" &&
        job.status !== "awaiting_approval"
      ) {
        throw new CallbackError(
          `Transition « uploading » impossible depuis le statut « ${job.status} ».`,
          409,
        );
      }
      await dbExecute(
        `UPDATE jobs
         SET status = 'uploading',
             workflow_run_id = COALESCE(?, workflow_run_id),
             updated_at = ?
         WHERE id = ?`,
        [runIdRaw && isValidRunId(runIdRaw) ? runIdRaw : null, now, job.id],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_uploading",
        level: "info",
        message: `Envoi de la vidéo vers les plateformes : « ${job.title} ».`,
      });
      break;
    }

    case "published": {
      const videoId = cleanString(input.youtubeVideoId, 40);
      if (!videoId || !/^[A-Za-z0-9_-]{5,40}$/.test(videoId)) {
        throw new CallbackError(
          "youtubeVideoId est requis et doit être un identifiant YouTube valide.",
          400,
        );
      }
      const rawUrl = cleanString(input.youtubeUrl, 500);
      const youtubeUrl = rawUrl ? normalizeYoutubeUrl(rawUrl) : null;
      if (!youtubeUrl) {
        throw new CallbackError(
          "youtubeUrl est requis et doit être une URL https://youtube.com ou https://youtu.be.",
          400,
        );
      }
      if (job.status === "published") {
        if (job.youtubeVideoId === videoId && job.youtubeUrl === youtubeUrl) {
          return { job, ignored: true };
        }
        throw new CallbackError(
          "Cette tâche est déjà publiée avec une autre vidéo YouTube.",
          409,
        );
      }
      if (job.status === "rejected") {
        throw new CallbackError(
          "Cette tâche a été rejetée : la publication est refusée.",
          409,
        );
      }
      await dbExecute(
        `UPDATE jobs
         SET status = 'published', youtube_video_id = ?, youtube_url = ?,
             error_message = NULL, published_at = ?, updated_at = ?,
             workflow_run_id = COALESCE(?, workflow_run_id)
         WHERE id = ?`,
        [
          videoId,
          youtubeUrl,
          now,
          now,
          runIdRaw && isValidRunId(runIdRaw) ? runIdRaw : null,
          job.id,
        ],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_published",
        level: "success",
        message: `Vidéo publiée : « ${job.title} » (${youtubeUrl}).`,
      });
      break;
    }

    case "blocked": {
      if (job.status === "published" || job.status === "rejected") {
        return { job, ignored: true };
      }
      const message =
        cleanString(input.errorMessage, 4000) ??
        "Contrôle qualité bloquant : publication refusée.";
      if (job.status === "blocked" && job.errorMessage === message) {
        return { job, ignored: true };
      }
      await dbExecute(
        `UPDATE jobs
         SET status = 'blocked', error_message = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('published', 'rejected')`,
        [message, now, job.id],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_blocked",
        level: "warning",
        message: `Contrôle qualité bloquant pour « ${job.title} » : ${message}`,
      });
      break;
    }

    case "failed": {
      if (job.status === "published" || job.status === "rejected") {
        return { job, ignored: true };
      }
      const message =
        cleanString(input.errorMessage, 4000) ??
        "Erreur inconnue du moteur de rendu.";
      if (job.status === "failed" && job.errorMessage === message) {
        return { job, ignored: true };
      }
      await dbExecute(
        `UPDATE jobs
         SET status = 'failed', error_message = ?, updated_at = ?,
             workflow_run_id = COALESCE(?, workflow_run_id)
         WHERE id = ? AND status NOT IN ('published', 'rejected')`,
        [
          message,
          now,
          runIdRaw && isValidRunId(runIdRaw) ? runIdRaw : null,
          job.id,
        ],
      );
      await logActivity({
        userId: job.userId,
        jobId: job.id,
        type: "job_failed",
        level: "error",
        message: `Échec de la tâche « ${job.title} » : ${message}`,
      });
      break;
    }

    default:
      throw new CallbackError("Statut de rappel non pris en charge.", 400);
  }

  const updated = await getJobById(job.id);
  if (!updated) {
    throw new CallbackError("Tâche introuvable après mise à jour.", 404);
  }
  return { job: updated, ignored: false };
}
