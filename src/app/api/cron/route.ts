import { timingSafeEqualString } from "@/lib/crypto";
import { apiError, apiJson } from "@/lib/http";
import { processCron } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorize(request: Request): ReturnType<typeof apiError> | null {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    return apiError("CRON_SECRET n'est pas configuré sur le serveur.", 503);
  }
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const provided = match?.[1]?.trim() ?? "";
  if (!provided || !timingSafeEqualString(provided, expected)) {
    return apiError("Non autorisé.", 401);
  }
  return null;
}

async function handle(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  try {
    const result = await processCron();
    return apiJson(result);
  } catch (error) {
    console.error(
      "[api/cron]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Le planificateur a échoué. Consultez les journaux Vercel.", 500);
  }
}

/** Déclenché par cron-job.org avec Authorization: Bearer <CRON_SECRET>. */
export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
