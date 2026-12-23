import { logActivity } from "@/lib/activities";
import { getAgentSettings } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";
import { SecretConfigurationError } from "@/lib/crypto";
import { assertEnvironmentReady, ConfigurationError } from "@/lib/env";
import { apiError, apiJson, errorMessage, rejectUntrustedOrigin } from "@/lib/http";
import {
  createAndDispatchJob,
  DispatchFailure,
  getDailyQuota,
  listRecentScripts,
} from "@/lib/jobs";
import { generateContentPackage } from "@/lib/pipeline";
import {
  getValidAccessToken,
  getYoutubeAccount,
  YouTubeError,
} from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * « Générer maintenant » : vérifie l'agent et YouTube, exécute la chaîne des
 * 9 agents (avec QA), enregistre la tâche puis déclenche GitHub Actions.
 * Une tâche bloquée par le QA est enregistrée sans déclenchement du workflow.
 */
export async function POST(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);

  try {
    assertEnvironmentReady();

    const settings = await getAgentSettings(user.id);
    if (!settings.isActive) {
      return apiError(
        "L'agent est en pause. Réactivez-le pour lancer une génération.",
        409,
      );
    }

    const account = await getYoutubeAccount(user.id);
    if (!account) {
      return apiError(
        "Aucune chaîne YouTube n'est connectée. Connectez-la depuis « Mes comptes ».",
        409,
      );
    }

    try {
      await getValidAccessToken(user.id);
    } catch (error) {
      if (error instanceof YouTubeError) {
        return apiError(
          error.message,
          409,
          error.code === "reconnect_required" ? { reconnect: true } : undefined,
        );
      }
      throw error;
    }

    const quota = await getDailyQuota(user.id, settings);
    if (quota.remaining <= 0) {
      return apiError(
        `Quota du jour atteint (${quota.used}/${quota.limit}). Modifiez la fréquence dans les réglages ou réessayez demain.`,
        429,
      );
    }

    let metadata;
    try {
      const previousScripts = await listRecentScripts(user.id);
      metadata = await generateContentPackage(settings, { previousScripts });
    } catch (error) {
      const message = errorMessage(error, "La génération du contenu a échoué.");
      await logActivity({
        userId: user.id,
        type: "script_failed",
        level: "error",
        message: `Échec de la génération du contenu : ${message}`,
      });
      return apiError(message, 502);
    }

    try {
      const job = await createAndDispatchJob({
        userId: user.id,
        settings,
        metadata,
      });
      if (job.status === "blocked") {
        return apiJson(
          {
            ok: false,
            blocked: true,
            job,
            error:
              job.errorMessage ??
              "Contenu bloqué par le contrôle qualité : aucune publication ne sera faite.",
          },
          422,
        );
      }
      return apiJson({ ok: true, job }, 201);
    } catch (error) {
      if (error instanceof DispatchFailure) {
        return apiError(
          `La tâche a été enregistrée mais le moteur vidéo n'a pas pu démarrer : ${error.message}`,
          502,
          { jobId: error.jobId },
        );
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof ConfigurationError) {
      return apiError(error.message, 503);
    }
    if (error instanceof SecretConfigurationError) {
      return apiError(error.message, 503);
    }
    console.error(
      "[api/generate]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError(
      "Une erreur serveur est survenue. Vérifiez la configuration et les journaux Vercel.",
      500,
    );
  }
}
