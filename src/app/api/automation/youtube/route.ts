import { requireAutomationAuth } from "@/lib/automation-auth";
import { apiError, apiJson } from "@/lib/http";
import { getJobById } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Appelé par GitHub Actions : GET /api/automation/youtube?jobId=...
 * Retourne les données de la tâche nécessaires au rendu (sans secret).
 */
export async function GET(request: Request) {
  const denied = requireAutomationAuth(request);
  if (denied) return denied;

  const jobId = new URL(request.url).searchParams.get("jobId")?.trim() ?? "";
  if (!jobId || jobId.length > 128) {
    return apiError("Le paramètre jobId est requis.", 400);
  }

  try {
    const job = await getJobById(jobId);
    if (!job) return apiError("Tâche introuvable.", 404);

    return apiJson({
      job: {
        id: job.id,
        title: job.title,
        description: job.description,
        tags: job.tags,
        voiceoverScript: job.voiceoverScript,
        pixabaySearchQueries: job.pixabaySearchQueries,
        language: job.language,
        format: job.format,
        voice: job.voice,
        mode: job.mode,
        status: job.status,
        workflowRunId: job.workflowRunId,
        scheduleKey: job.scheduleKey,
        scheduledFor: job.scheduledFor,
        targetDurationSec: job.targetDurationSec,
        imageCount: job.imageCount,
        platforms: job.platforms,
        dryRun: job.dryRun,
        characterName: job.characterName,
        characterColor: job.characterColor,
        content: job.content,
        qaReport: job.qaReport,
        createdAt: job.createdAt,
      },
    });
  } catch (error) {
    console.error(
      "[api/automation/youtube GET]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de charger la tâche.", 500);
  }
}
