import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const TOKEN_PREFIX = "v1";
const TOKEN_AAD = Buffer.from("autocm-youtube-token-v1", "utf8");
const SESSION_CONTEXT = "autocm-session-v1";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export class SecretConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretConfigurationError";
  }
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new SecretConfigurationError(
      "AUTH_SECRET est manquant ou contient moins de 32 caractères.",
    );
  }
  return secret;
}

function deriveEncryptionKey(): Buffer {
  return createHash("sha256")
    .update(`autocm:token-encryption:v1:${getAuthSecret()}`)
    .digest();
}

/** Chiffre un jeton avec AES-256-GCM. Format : v1.<iv>.<tag>.<chiffré>. */
export function encryptToken(plaintext: string): string {
  const key = deriveEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(TOKEN_AAD);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    TOKEN_PREFIX,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

/** Déchiffre un jeton produit par encryptToken. Lève une erreur si altéré. */
export function decryptToken(payload: string): string {
  try {
    const parts = payload.split(".");
    if (parts.length !== 4 || parts[0] !== TOKEN_PREFIX) {
      throw new Error("format");
    }
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const encrypted = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error("format");
    }
    const key = deriveEncryptionKey();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(TOKEN_AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof SecretConfigurationError) {
      throw error;
    }
    throw new Error(
      "Impossible de déchiffrer le jeton YouTube. Vérifiez que AUTH_SECRET n'a pas changé.",
    );
  }
}

export interface SessionPayload {
  uid: string;
  email: string;
  iat: number;
  exp: number;
}

/** Crée un cookie de session signé (HMAC-SHA256 avec AUTH_SECRET). */
export function signSession(user: { id: string; email: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    uid: user.id,
    email: user.email,
    iat: now,
    exp: now + SESSION_MAX_AGE_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", getAuthSecret())
    .update(`${SESSION_CONTEXT}.${body}`)
    .digest("base64url");
  return `${body}.${signature}`;
}

/** Vérifie la signature et l'expiration d'un cookie de session. */
export function verifySession(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [body, signature] = parts;
    const expected = createHmac("sha256", getAuthSecret())
      .update(`${SESSION_CONTEXT}.${body}`)
      .digest();
    const provided = Buffer.from(signature, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Partial<SessionPayload>;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof parsed.uid !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= now ||
      parsed.exp > now + SESSION_MAX_AGE_SECONDS + 60
    ) {
      return null;
    }
    return parsed as SessionPayload;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = "autocm_session";
export const SESSION_COOKIE_MAX_AGE = SESSION_MAX_AGE_SECONDS;

/** Hache un mot de passe avec scrypt et un sel aléatoire. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password.normalize("NFKC"), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

/** Vérifie un mot de passe contre un hachage scrypt. */
export function verifyPassword(password: string, stored: string): boolean {
  try {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (n !== SCRYPT_N || r !== SCRYPT_R || p !== SCRYPT_P) return false;
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    const derived = scryptSync(password.normalize("NFKC"), salt, expected.length, {
      N: n,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });
    return (
      derived.length === expected.length && timingSafeEqual(derived, expected)
    );
  } catch {
    return false;
  }
}

/** Jeton aléatoire URL-safe (state OAuth, identifiants). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Génère un identifiant de tâche opaque et non devinable. */
export function newId(): string {
  return randomBytes(18).toString("base64url");
}

/** Comparaison à temps constant de deux chaînes (longueurs différentes gérées). */
export function timingSafeEqualString(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right) && a.length === b.length;
}
