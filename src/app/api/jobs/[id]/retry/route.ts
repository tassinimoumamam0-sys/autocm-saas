import { logActivity } from "@/lib/activities";
import { getAgentSettings } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";
import { assertEnvironmentReady, ConfigurationError } from "@/lib/env";
import { dispatchYouTubeWorkflow } from "@/lib/github";
import {
  apiError,
  apiJson,
  errorMessage,
  rejectUntrustedOrigin,
} from "@/lib/http";
import {
  getJobForUser,
  markJobFailed,
  prepareJobRetry,
} from "@/lib/jobs";
import { getValidAccessToken, getYoutubeAccount, YouTubeError } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Relance une tâche en échec : nouveau rendu complet avec les mêmes métadonnées. */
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
    if (job.status !== "failed" && job.status !== "blocked") {
      return apiError("Seule une tâche en échec ou bloquée peut être relancée.", 409);
    }

    const settings = await getAgentSettings(user.id);
    if (!settings.isActive) {
      return apiError(
        "L'agent est en pause. Réactivez-le avant de relancer une tâche.",
        409,
      );
    }

    const account = await getYoutubeAccount(user.id);
    if (!account) {
      return apiError(
        "Aucune chaîne YouTube n'est connectée. Reconnectez-la avant de relancer.",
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

    await prepareJobRetry(job.id);
    try {
      await dispatchYouTubeWorkflow({ jobId: job.id, action: "generate" });
    } catch (error) {
      const message = errorMessage(error, "Le déclenchement du workflow a échoué.");
      await markJobFailed(job.id, message);
      await logActivity({
        userId: user.id,
        jobId: job.id,
        type: "dispatch_failed",
        level: "error",
        message: `Impossible de relancer « ${job.title} » : ${message}`,
      });
      return apiError(`Impossible de relancer la tâche : ${message}`, 502);
    }

    await logActivity({
      userId: user.id,
      jobId: job.id,
      type: "job_retried",
      level: "info",
      message: `Tâche relancée : « ${job.title} ».`,
    });
    return apiJson({ ok: true });
  } catch (error) {
    if (error instanceof ConfigurationError) {
      return apiError(error.message, 503);
    }
    console.error(
      "[api/jobs/retry]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de relancer cette tâche.", 500);
  }
}
