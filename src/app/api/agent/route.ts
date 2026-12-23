import { logActivity } from "@/lib/activities";
import {
  getAgentSettings,
  updateAgentSettings,
  validateAgentSettingsInput,
  ValidationError,
} from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";
import {
  apiError,
  apiJson,
  readJsonBody,
  rejectUntrustedOrigin,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Met à jour les réglages de l'agent (niche, langue, rythme, mode…). */
export async function PATCH(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);

  const body = await readJsonBody(request);
  if (!body) return apiError("Données de réglages invalides.", 400);

  try {
    const input = validateAgentSettingsInput(body);
    const settings = await updateAgentSettings(user.id, input);
    await logActivity({
      userId: user.id,
      type: "settings_updated",
      level: "info",
      message: "Réglages de l'agent mis à jour.",
    });
    return apiJson({ ok: true, settings });
  } catch (error) {
    if (error instanceof ValidationError) {
      return apiError(error.message, 400);
    }
    console.error(
      "[api/agent PATCH]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible d'enregistrer les réglages.", 500);
  }
}

/** Retourne les réglages courants (créés par défaut si besoin). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);
  try {
    const settings = await getAgentSettings(user.id);
    return apiJson({ settings });
  } catch (error) {
    console.error(
      "[api/agent GET]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de charger les réglages.", 500);
  }
}
