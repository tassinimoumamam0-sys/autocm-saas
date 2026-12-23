import { logActivity } from "@/lib/activities";
import { getCurrentUser } from "@/lib/auth";
import { apiError, apiJson, rejectUntrustedOrigin } from "@/lib/http";
import { getJobForUser, rejectJobRecord } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Rejette une vidéo en attente de validation : elle ne sera pas publiée. */
export async function POST(request: Request, context: RouteContext) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);
  const { id } = await context.params;

  try {
    const job = await getJobForUser(id, user.id);
    if (!job) return apiError("Tâche introuvable.", 404);
    if (job.status !== "awaiting_approval") {
      return apiError(
        "Cette tâche n'est pas en attente de validation.",
        409,
      );
    }
    await rejectJobRecord(job.id);
    await logActivity({
      userId: user.id,
      jobId: job.id,
      type: "job_rejected",
      level: "warning",
      message: `Vidéo rejetée : « ${job.title} » ne sera pas publiée.`,
    });
    return apiJson({ ok: true });
  } catch (error) {
    console.error(
      "[api/jobs/reject]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de rejeter cette tâche.", 500);
  }
}
