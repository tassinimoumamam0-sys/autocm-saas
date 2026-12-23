import { logActivity } from "@/lib/activities";
import { setAgentActive } from "@/lib/agent";
import { getCurrentUser } from "@/lib/auth";
import {
  apiError,
  apiJson,
  readJsonBody,
  rejectUntrustedOrigin,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Active ou met en pause l'agent. */
export async function POST(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiError("Authentification requise.", 401);

  const body = await readJsonBody(request);
  if (!body || typeof body.active !== "boolean") {
    return apiError("Le champ « active » doit être un booléen.", 400);
  }

  try {
    const settings = await setAgentActive(user.id, body.active);
    await logActivity({
      userId: user.id,
      type: body.active ? "agent_resumed" : "agent_paused",
      level: body.active ? "success" : "warning",
      message: body.active
        ? "Agent réactivé : les créneaux planifiés reprennent."
        : "Agent mis en pause : aucune génération planifiée ne sera lancée.",
    });
    return apiJson({ ok: true, settings });
  } catch (error) {
    console.error(
      "[api/agent/toggle]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError("Impossible de modifier le statut de l'agent.", 500);
  }
}
