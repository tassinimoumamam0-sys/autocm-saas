import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getAppUrl } from "@/lib/env";
import { apiJson, rejectUntrustedOrigin } from "@/lib/http";
import {
  createYouTubeAuthUrl,
  disconnectYouTubeAccount,
  YouTubeError,
} from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorRedirect(reason: string): NextResponse {
  const response = NextResponse.redirect(
    new URL(`/accounts?youtube=error&reason=${encodeURIComponent(reason)}`, getAppUrl()),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Démarre le flux OAuth Google pour connecter (ou reconnecter) YouTube. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    const response = NextResponse.redirect(new URL("/login", getAppUrl()));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  try {
    const url = await createYouTubeAuthUrl(user.id);
    const response = NextResponse.redirect(url);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (error instanceof YouTubeError && error.code === "config") {
      return errorRedirect("config");
    }
    console.error(
      "[api/auth/social/youtube]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return errorRedirect("state");
  }
}

/** Déconnecte la chaîne YouTube et supprime les jetons chiffrés. */
export async function DELETE(request: Request) {
  const originError = rejectUntrustedOrigin(request);
  if (originError) return originError;

  const user = await getCurrentUser();
  if (!user) return apiJson({ error: "Authentification requise." }, 401);

  try {
    const removed = await disconnectYouTubeAccount(user.id);
    return apiJson({ ok: true, removed });
  } catch (error) {
    console.error(
      "[api/auth/social/youtube DELETE]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return apiJson({ error: "Impossible de déconnecter la chaîne YouTube." }, 500);
  }
}
