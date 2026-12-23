import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activities";
import { getCurrentUser } from "@/lib/auth";
import { getAppUrl } from "@/lib/env";
import { errorMessage } from "@/lib/http";
import {
  connectYouTubeAccount,
  consumeOAuthState,
  YouTubeError,
} from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function accountsRedirect(query: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/accounts?${query}`, getAppUrl()));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function errorReason(error: unknown): string {
  if (error instanceof YouTubeError) {
    if (error.code === "config") return "config";
    if (/chaîne YouTube/i.test(error.message)) return "channel";
    return "token";
  }
  return "unknown";
}

/** Callback OAuth Google : échange le code, chiffre les jetons et les stocke. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const googleError = url.searchParams.get("error");

  const user = await getCurrentUser();
  if (!user) {
    const response = NextResponse.redirect(new URL("/login", getAppUrl()));
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  if (googleError) {
    try {
      await consumeOAuthState(state);
    } catch {
      // État déjà expiré ou supprimé : sans conséquence.
    }
    return accountsRedirect(
      `youtube=error&reason=${googleError === "access_denied" ? "denied" : "oauth"}`,
    );
  }

  let stateResult: { userId: string } | null = null;
  try {
    stateResult = await consumeOAuthState(state);
  } catch (error) {
    console.error(
      "[api/auth/social/youtube/callback state]",
      error instanceof Error ? error.message : "erreur inconnue",
    );
    return accountsRedirect("youtube=error&reason=state");
  }

  if (!stateResult || stateResult.userId !== user.id) {
    return accountsRedirect("youtube=error&reason=state");
  }
  if (!code) {
    return accountsRedirect("youtube=error&reason=oauth");
  }

  try {
    await connectYouTubeAccount(user.id, code);
    return accountsRedirect("youtube=connected");
  } catch (error) {
    const message = errorMessage(error, "Erreur lors de la connexion YouTube.");
    console.error("[api/auth/social/youtube/callback]", message);
    await logActivity({
      userId: user.id,
      type: "youtube_connect_failed",
      level: "error",
      message: `Échec de la connexion YouTube : ${message}`,
    });
    return accountsRedirect(`youtube=error&reason=${errorReason(error)}`);
  }
}
