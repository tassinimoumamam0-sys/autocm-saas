import { requireAutomationAuth } from "@/lib/automation-auth";
import {
  applyWorkflowCallback,
  CALLBACK_STATUSES,
  CallbackError,
  type CallbackStatus,
} from "@/lib/callback";
import { apiError, apiJson, errorMessage, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value : null;
}

/**
 * Appelé par GitHub Actions : POST /api/automation/youtube/callback
 * { jobId, status, youtubeVideoId?, youtubeUrl?, errorMessage?, workflowRunId? }
 */
export async function POST(request: Request) {
  const denied = requireAutomationAuth(request);
  if (denied) return denied;

  const body = await readJsonBody(request);
  if (!body) return apiError("Corps JSON invalide.", 400);

  const jobId = typeof body.jobId === "string" ? body.jobId.trim() : "";
  const rawStatus =
    typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
  if (!jobId || jobId.length > 128) {
    return apiError("Le champ jobId est requis.", 400);
  }
  if (!(CALLBACK_STATUSES as readonly string[]).includes(rawStatus)) {
    return apiError(
      `Statut invalide. Valeurs acceptées : ${CALLBACK_STATUSES.join(", ")}.`,
      400,
    );
  }

  try {
    const result = await applyWorkflowCallback({
      jobId,
      status: rawStatus as CallbackStatus,
      youtubeVideoId: optionalString(body.youtubeVideoId),
      youtubeUrl: optionalString(body.youtubeUrl),
      errorMessage: optionalString(body.errorMessage),
      workflowRunId: optionalString(body.workflowRunId),
    });
    return apiJson({
      ok: true,
      ignored: result.ignored,
      job: {
        id: result.job.id,
        status: result.job.status,
        youtubeUrl: result.job.youtubeUrl,
        errorMessage: result.job.errorMessage,
      },
    });
  } catch (error) {
    if (error instanceof CallbackError) {
      return apiError(error.message, error.status);
    }
    console.error(
      "[api/automation/youtube/callback]",
      errorMessage(error),
    );
    return apiError("Impossible d'enregistrer le rappel du workflow.", 500);
  }
}
