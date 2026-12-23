import { requireAutomationAuth } from "@/lib/automation-auth";
import { apiError, apiJson, errorMessage, readJsonBody } from "@/lib/http";
import { getJobById } from "@/lib/jobs";
import { getValidAccessToken, YouTubeError } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Appelé par GitHub Actions : POST /api/automation/youtube/token { jobId }.
 * Retourne un access_token YouTube valide, rafraîchi si nécessaire.
 */
export async function POST(request: Request) {
  const denied = requireAutomationAuth(request);
  if (denied) return denied;

  const body = await readJsonBody(request);
  const jobId = typeof body?.jobId === "string" ? body.jobId.trim() : "";
  if (!jobId || jobId.length > 128) {
    return apiError("Le champ jobId est requis.", 400);
  }

  try {
    const job = await getJobById(jobId);
    if (!job) return apiError("Tâche introuvable.", 404);

    const token = await getValidAccessToken(job.userId);
    return apiJson({
      accessToken: token.accessToken,
      expiresAt: token.expiresAt,
      tokenType: "Bearer",
    });
  } catch (error) {
    if (error instanceof YouTubeError) {
      const status =
        error.code === "not_connected" || error.code === "reconnect_required"
          ? 409
          : error.code === "config"
            ? 503
            : 502;
      return apiError(error.message, status);
    }
    console.error(
      "[api/automation/youtube/token]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de fournir un jeton YouTube valide.", 500);
  }
}
