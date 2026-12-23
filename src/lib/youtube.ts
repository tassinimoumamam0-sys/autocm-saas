import { logActivity } from "./activities";
import { decryptToken, encryptToken, randomToken } from "./crypto";
import { dbExecute, firstRow } from "./db";
import { getYoutubeRedirectUri } from "./env";
import type { YouTubeAccountSummary } from "./types";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
] as const;

export type YouTubeErrorCode =
  | "config"
  | "not_connected"
  | "reconnect_required"
  | "api";

export class YouTubeError extends Error {
  readonly code: YouTubeErrorCode;

  constructor(code: YouTubeErrorCode, message: string) {
    super(message);
    this.name = "YouTubeError";
    this.code = code;
  }
}

interface AccountRow {
  user_id: string;
  provider: string;
  channel_id: string | null;
  channel_title: string | null;
  channel_thumbnail: string | null;
  access_token_enc: string;
  refresh_token_enc: string | null;
  token_expires_at: string;
  scopes: string;
  token_error: string | null;
  connected_at: string;
  updated_at: string;
}

interface OAuthStateRow {
  state: string;
  user_id: string;
  purpose: string;
  expires_at: string;
  created_at: string;
}

function mapAccountSummary(row: AccountRow): YouTubeAccountSummary {
  return {
    channelId: row.channel_id,
    channelTitle: row.channel_title,
    channelThumbnail: row.channel_thumbnail,
    tokenExpiresAt: row.token_expires_at,
    tokenError: row.token_error,
    connectedAt: row.connected_at,
    updatedAt: row.updated_at,
    hasRefreshToken: Boolean(row.refresh_token_enc),
  };
}

function getGoogleConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const missing: string[] = [];
  if (!clientId) missing.push("GOOGLE_CLIENT_ID");
  if (!clientSecret) missing.push("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) {
    throw new YouTubeError(
      "config",
      `Configuration Google OAuth incomplète : ${missing.join(", ")}.`,
    );
  }
  return { clientId, clientSecret };
}

async function getAccountRow(userId: string): Promise<AccountRow | null> {
  const result = await dbExecute(
    `SELECT user_id, provider, channel_id, channel_title, channel_thumbnail,
            access_token_enc, refresh_token_enc, token_expires_at, scopes,
            token_error, connected_at, updated_at
     FROM youtube_accounts WHERE user_id = ?`,
    [userId],
  );
  return firstRow<AccountRow>(result);
}

/** Résumé de la chaîne connectée, sans aucun jeton. */
export async function getYoutubeAccount(
  userId: string,
): Promise<YouTubeAccountSummary | null> {
  const row = await getAccountRow(userId);
  return row ? mapAccountSummary(row) : null;
}

/** Construit l'URL Google OAuth et enregistre un state anti-CSRF à usage unique. */
export async function createYouTubeAuthUrl(userId: string): Promise<string> {
  const { clientId } = getGoogleConfig();
  const now = new Date();
  const state = randomToken(32);
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  await dbExecute("DELETE FROM oauth_states WHERE expires_at <= ?", [
    now.toISOString(),
  ]);
  await dbExecute(
    `INSERT INTO oauth_states (state, user_id, purpose, expires_at, created_at)
     VALUES (?, ?, 'youtube', ?, ?)`,
    [state, userId, expiresAt, now.toISOString()],
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getYoutubeRedirectUri(),
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Consomme un state OAuth (usage unique) et retourne l'utilisateur associé. */
export async function consumeOAuthState(
  state: string,
): Promise<{ userId: string } | null> {
  if (!state || state.length > 200) return null;
  const result = await dbExecute(
    `SELECT state, user_id, purpose, expires_at, created_at
     FROM oauth_states WHERE state = ? AND purpose = 'youtube'`,
    [state],
  );
  const row = firstRow<OAuthStateRow>(result);
  await dbExecute("DELETE FROM oauth_states WHERE state = ?", [state]);
  if (!row) return null;
  if (row.expires_at <= new Date().toISOString()) return null;
  return { userId: row.user_id };
}

interface GoogleTokenPayload {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

async function postGoogleToken(
  params: Record<string, string>,
): Promise<GoogleTokenPayload> {
  const { clientId, clientSecret } = getGoogleConfig();
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    ...params,
  });

  let response: Response;
  try {
    response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "erreur réseau";
    throw new YouTubeError("api", `Impossible de joindre Google OAuth (${name}).`);
  }

  let payload: GoogleTokenPayload | null = null;
  try {
    payload = (await response.json()) as GoogleTokenPayload;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || payload.error) {
    const detail =
      payload?.error_description?.replace(/\s+/g, " ").trim() ||
      payload?.error ||
      `HTTP ${response.status}`;
    throw new YouTubeError(
      "api",
      `Google OAuth (${response.status}) : ${detail.slice(0, 350)}`,
    );
  }
  return payload;
}

interface GoogleChannelPayload {
  items?: {
    id?: string;
    snippet?: {
      title?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }[];
  error?: { message?: string };
}

async function fetchYouTubeChannel(accessToken: string): Promise<{
  channelId: string;
  title: string;
  thumbnail: string | null;
}> {
  let response: Response;
  try {
    response = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      },
    );
  } catch (error) {
    const name = error instanceof Error ? error.name : "erreur réseau";
    throw new YouTubeError("api", `Impossible de joindre l'API YouTube (${name}).`);
  }

  let payload: GoogleChannelPayload | null = null;
  try {
    payload = (await response.json()) as GoogleChannelPayload;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const detail = payload?.error?.message?.replace(/\s+/g, " ").trim();
    throw new YouTubeError(
      "api",
      `YouTube Data API (${response.status})${detail ? ` : ${detail.slice(0, 300)}` : ""}`,
    );
  }
  const item = payload?.items?.[0];
  if (!item?.id) {
    throw new YouTubeError(
      "api",
      "Aucune chaîne YouTube n'est associée à ce compte Google. Choisissez une chaîne lors de l'autorisation.",
    );
  }
  const thumbnails = item.snippet?.thumbnails;
  const thumbnail =
    thumbnails?.medium?.url ?? thumbnails?.high?.url ?? thumbnails?.default?.url ?? null;
  return {
    channelId: item.id,
    title: item.snippet?.title?.trim() || "Chaîne YouTube",
    thumbnail: thumbnail && thumbnail.startsWith("https://") ? thumbnail : null,
  };
}

/**
 * Échange le code OAuth, récupère la chaîne et enregistre les jetons chiffrés
 * (AES-256-GCM) dans Turso.
 */
export async function connectYouTubeAccount(
  userId: string,
  code: string,
): Promise<YouTubeAccountSummary> {
  getGoogleConfig();
  const tokens = await postGoogleToken({
    code,
    redirect_uri: getYoutubeRedirectUri(),
    grant_type: "authorization_code",
  });
  if (!tokens.access_token) {
    throw new YouTubeError("api", "Google n'a pas renvoyé de jeton d'accès.");
  }

  const channel = await fetchYouTubeChannel(tokens.access_token);
  const existing = await getAccountRow(userId);
  const refreshTokenEnc = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existing?.refresh_token_enc ?? null;
  if (!refreshTokenEnc) {
    throw new YouTubeError(
      "api",
      "Google n'a pas fourni de jeton de rafraîchissement. Révoquez l'accès d'AutoCM dans votre compte Google, puis reconnectez la chaîne.",
    );
  }

  const now = new Date().toISOString();
  const expiresAt = new Date(
    Date.now() + Math.max(60, Number(tokens.expires_in) || 3600) * 1000,
  ).toISOString();
  const accessTokenEnc = encryptToken(tokens.access_token);
  const scopes = tokens.scope || YOUTUBE_SCOPES.join(" ");

  await dbExecute(
    `INSERT INTO youtube_accounts
      (user_id, provider, channel_id, channel_title, channel_thumbnail,
       access_token_enc, refresh_token_enc, token_expires_at, scopes,
       token_error, connected_at, updated_at)
     VALUES (?, 'youtube', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       provider = 'youtube',
       channel_id = excluded.channel_id,
       channel_title = excluded.channel_title,
       channel_thumbnail = excluded.channel_thumbnail,
       access_token_enc = excluded.access_token_enc,
       refresh_token_enc = excluded.refresh_token_enc,
       token_expires_at = excluded.token_expires_at,
       scopes = excluded.scopes,
       token_error = NULL,
       connected_at = excluded.connected_at,
       updated_at = excluded.updated_at`,
    [
      userId,
      channel.channelId,
      channel.title,
      channel.thumbnail,
      accessTokenEnc,
      refreshTokenEnc,
      expiresAt,
      scopes,
      now,
      now,
    ],
  );

  await logActivity({
    userId,
    type: "youtube_connected",
    level: "success",
    message: `Chaîne YouTube connectée : ${channel.title}.`,
  });

  const updated = await getAccountRow(userId);
  if (!updated) throw new YouTubeError("api", "La connexion YouTube n'a pas pu être enregistrée.");
  return mapAccountSummary(updated);
}

/** Supprime la connexion YouTube et ses jetons chiffrés. */
export async function disconnectYouTubeAccount(userId: string): Promise<boolean> {
  const existing = await getAccountRow(userId);
  if (!existing) return false;
  await dbExecute("DELETE FROM youtube_accounts WHERE user_id = ?", [userId]);
  await logActivity({
    userId,
    type: "youtube_disconnected",
    level: "warning",
    message: "Chaîne YouTube déconnectée. Les jetons ont été supprimés.",
  });
  return true;
}

async function markTokenError(userId: string, message: string): Promise<void> {
  await dbExecute(
    `UPDATE youtube_accounts SET token_error = ?, updated_at = ? WHERE user_id = ?`,
    [message.slice(0, 500), new Date().toISOString(), userId],
  );
}

async function refreshAccountToken(row: AccountRow): Promise<{
  accessToken: string;
  expiresAt: string;
}> {
  if (!row.refresh_token_enc) {
    const message =
      "Aucun jeton de rafraîchissement disponible. Reconnectez votre chaîne YouTube.";
    await markTokenError(row.user_id, message);
    throw new YouTubeError("reconnect_required", message);
  }

  let refreshToken: string;
  try {
    refreshToken = decryptToken(row.refresh_token_enc);
  } catch {
    const message =
      "Jeton YouTube illisible (AUTH_SECRET modifié ?). Reconnectez votre chaîne YouTube.";
    await markTokenError(row.user_id, message);
    throw new YouTubeError("reconnect_required", message);
  }

  let tokens: GoogleTokenPayload;
  try {
    tokens = await postGoogleToken({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "erreur inconnue";
    const message = `Le renouvellement du jeton YouTube a échoué : ${detail}. Reconnectez la chaîne.`;
    await markTokenError(row.user_id, message);
    throw new YouTubeError("reconnect_required", message);
  }
  if (!tokens.access_token) {
    const message =
      "Google n'a pas renvoyé de jeton d'accès lors du renouvellement. Reconnectez la chaîne YouTube.";
    await markTokenError(row.user_id, message);
    throw new YouTubeError("reconnect_required", message);
  }

  const expiresAt = new Date(
    Date.now() + Math.max(60, Number(tokens.expires_in) || 3600) * 1000,
  ).toISOString();
  const accessTokenEnc = encryptToken(tokens.access_token);
  const refreshTokenEnc = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : row.refresh_token_enc;

  await dbExecute(
    `UPDATE youtube_accounts
     SET access_token_enc = ?, refresh_token_enc = ?, token_expires_at = ?,
         token_error = NULL, updated_at = ?
     WHERE user_id = ?`,
    [accessTokenEnc, refreshTokenEnc, expiresAt, new Date().toISOString(), row.user_id],
  );

  return { accessToken: tokens.access_token, expiresAt };
}

/**
 * Retourne un access_token YouTube valide. Le jeton est rafraîchi
 * automatiquement s'il expire dans moins de deux minutes ou après une erreur.
 */
export async function getValidAccessToken(
  userId: string,
  options: { forceRefresh?: boolean } = {},
): Promise<{ accessToken: string; expiresAt: string }> {
  const row = await getAccountRow(userId);
  if (!row) {
    throw new YouTubeError(
      "not_connected",
      "Aucune chaîne YouTube n'est connectée. Connectez-la depuis « Mes comptes ».",
    );
  }

  const expiresAtMs = new Date(row.token_expires_at).getTime();
  const needsRefresh =
    options.forceRefresh === true ||
    Boolean(row.token_error) ||
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= Date.now() + 2 * 60 * 1000;

  if (!needsRefresh) {
    try {
      return {
        accessToken: decryptToken(row.access_token_enc),
        expiresAt: row.token_expires_at,
      };
    } catch {
      // Jeton d'accès illisible : on tente le renouvellement ci-dessous.
    }
  }

  return refreshAccountToken(row);
}
