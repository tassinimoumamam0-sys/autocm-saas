import { logActivity } from "@/lib/activities";
import {
  createOwnerAccount,
  isValidEmail,
  normalizeEmail,
  setSessionCookie,
  SetupAlreadyCompletedError,
} from "@/lib/auth";
import { SecretConfigurationError, signSession } from "@/lib/crypto";
import { ConfigurationError } from "@/lib/env";
import { apiError, apiJson, readJsonBody, rejectUntrustedOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const body = await readJsonBody(request);
  if (!body) return apiError("Requête invalide.", 400);

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!isValidEmail(email)) {
    return apiError("Adresse e-mail invalide.", 400);
  }
  if (password.length < 8 || password.length > 200) {
    return apiError("Le mot de passe doit contenir entre 8 et 200 caractères.", 400);
  }

  try {
    const user = await createOwnerAccount(email, password);
    await logActivity({
      userId: user.id,
      type: "account_created",
      level: "success",
      message: "Compte administrateur créé. Bienvenue sur AutoCM.",
    });
    const response = apiJson(
      { ok: true, user: { id: user.id, email: user.email } },
      201,
    );
    setSessionCookie(response, signSession(user));
    return response;
  } catch (error) {
    if (error instanceof SetupAlreadyCompletedError) {
      return apiError(error.message, 409);
    }
    if (error instanceof SecretConfigurationError) {
      return apiError(error.message, 503);
    }
    if (error instanceof ConfigurationError) {
      return apiError(error.message, 503);
    }
    console.error(
      "[api/auth/setup]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError(
      "Impossible de créer le compte. Vérifiez la connexion Turso puis réessayez.",
      500,
    );
  }
}
