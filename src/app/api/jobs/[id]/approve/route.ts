import { logActivity } from "@/lib/activities";
import { getCurrentUser } from "@/lib/auth";
import { ConfigurationError, assertEnvironmentReady } from "@/lib/env";
import { dispatchYouTubeWorkflow } from "@/lib/github";
import {
  apiError,
  apiJson,
  errorMessage,
  rejectUntrustedOrigin,
} from "@/lib/http";
import {
  approveJobRecord,
  getJobForUser,
  revertJobToAwaitingApproval,
} from "@/lib/jobs";
import { getValidAccessToken, getYoutubeAccount, YouTubeError } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Approuve une vidéo en attente et déclenche son envoi vers YouTube. */
export async function POST(request: Request, context: RouteContext) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);
  const { id } = await context.params;

  try {
    assertEnvironmentReady();
    const job = await getJobForUser(id, user.id);
    if (!job) return apiError("Tâche introuvable.", 404);
    if (job.status !== "awaiting_approval") {
      return apiError(
        "Cette tâche n'est pas en attente de validation.",
        409,
      );
    }

    const account = await getYoutubeAccount(user.id);
    if (!account) {
      return apiError(
        "La chaîne YouTube n'est plus connectée. Reconnectez-la avant d'approuver.",
        409,
      );
    }

    try {
      await getValidAccessToken(user.id);
    } catch (error) {
      if (error instanceof YouTubeError) {
        return apiError(error.message, 409);
      }
      throw error;
    }

    await approveJobRecord(job.id);
    try {
      await dispatchYouTubeWorkflow({ jobId: job.id, action: "approve" });
    } catch (error) {
      await revertJobToAwaitingApproval(job.id);
      const message = errorMessage(error, "Le déclenchement du workflow a échoué.");
      await logActivity({
        userId: user.id,
        jobId: job.id,
        type: "dispatch_failed",
        level: "error",
        message: `Impossible de lancer la publication de « ${job.title} » : ${message}`,
      });
      return apiError(`Impossible de lancer la publication : ${message}`, 502);
    }

    await logActivity({
      userId: user.id,
      jobId: job.id,
      type: "job_approved",
      level: "success",
      message: `Vidéo approuvée : envoi vers YouTube lancé pour « ${job.title} ».`,
    });
    return apiJson({ ok: true });
  } catch (error) {
    if (error instanceof ConfigurationError) {
      return apiError(error.message, 503);
    }
    console.error(
      "[api/jobs/approve]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible d'approuver cette tâche.", 500);
  }
}
