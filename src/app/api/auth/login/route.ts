import {
  authenticateUser,
  checkLoginRateLimit,
  clearLoginFailures,
  isValidEmail,
  normalizeEmail,
  recordLoginFailure,
  setSessionCookie,
} from "@/lib/auth";
import { SecretConfigurationError, signSession } from "@/lib/crypto";
import {
  apiError,
  apiJson,
  getClientIp,
  readJsonBody,
  rejectUntrustedOrigin,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const body = await readJsonBody(request);
  if (!body) return apiError("Requête invalide.", 400);

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!isValidEmail(email) || !password) {
    return apiError("E-mail ou mot de passe incorrect.", 401);
  }

  const rateKey = `${getClientIp(request)}|${email}`;
  const limit = checkLoginRateLimit(rateKey);
  if (limit.limited) {
    return apiError(
      `Trop de tentatives. Réessayez dans ${Math.ceil(limit.retryAfterSeconds / 60)} minute(s).`,
      429,
    );
  }

  try {
    const user = await authenticateUser(email, password);
    if (!user) {
      recordLoginFailure(rateKey);
      return apiError("E-mail ou mot de passe incorrect.", 401);
    }
    clearLoginFailures(rateKey);
    const response = apiJson({ ok: true, user: { id: user.id, email: user.email } });
    setSessionCookie(response, signSession(user));
    return response;
  } catch (error) {
    if (error instanceof SecretConfigurationError) {
      return apiError(error.message, 503);
    }
    console.error(
      "[api/auth/login]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiError(
      "Connexion impossible pour le moment. Vérifiez la configuration de la base de données.",
      500,
    );
  }
}
