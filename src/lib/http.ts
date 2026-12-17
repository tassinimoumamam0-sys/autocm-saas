import { NextResponse } from "next/server";
import { getAppUrl } from "./env";

const NO_STORE = { "Cache-Control": "no-store" };

export function apiJson<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function apiError(
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    { error: message, ...(extra ?? {}) },
    { status, headers: NO_STORE },
  );
}

/**
 * Protège les routes authentifiées par cookie contre les requêtes
 * intersites. Les navigateurs envoient `Origin` sur les requêtes non-GET.
 */
export function rejectUntrustedOrigin(request: Request): NextResponse | null {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return apiError("Origine de la requête non autorisée.", 403);
  }
  const origin = request.headers.get("origin");
  if (!origin) return null;

  const allowed = new Set<string>();
  try {
    allowed.add(new URL(getAppUrl()).origin);
  } catch {
    // NEXT_PUBLIC_APP_URL invalide : on s'appuie sur l'origine de la requête.
  }
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    // Requête sans URL exploitable : refus par défaut ci-dessous.
  }
  if (!allowed.has(origin)) {
    return apiError("Origine de la requête non autorisée.", 403);
  }
  return null;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "inconnu";
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await request.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Message d'erreur sûr, sans exposer d'objet ni de pile. */
export function errorMessage(error: unknown, fallback = "Erreur inattendue."): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return fallback;
}
