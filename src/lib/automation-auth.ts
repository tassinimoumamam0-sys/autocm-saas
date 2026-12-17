import { timingSafeEqualString } from "./crypto";
import { apiError } from "./http";

/**
 * Vérifie l'en-tête `Authorization: Bearer <CRON_SECRET>` des routes
 * d'automatisation appelées par GitHub Actions et cron-job.org.
 */
export function requireAutomationAuth(request: Request): ReturnType<typeof apiError> | null {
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
