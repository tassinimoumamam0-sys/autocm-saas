import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import {
  SESSION_COOKIE_MAX_AGE,
  SESSION_COOKIE_NAME,
  hashPassword,
  newId,
  verifyPassword,
  verifySession,
} from "./crypto";
import { dbExecute, firstRow, getReadyDb, rowsToObjects } from "./db";
import type { User } from "./types";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export class SetupAlreadyCompletedError extends Error {
  constructor() {
    super("La configuration initiale est déjà terminée.");
    this.name = "SetupAlreadyCompletedError";
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("E-mail ou mot de passe incorrect.");
    this.name = "InvalidCredentialsError";
  }
}

function mapUserRow(row: UserRow): User {
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export async function countUsers(): Promise<number> {
  const result = await dbExecute("SELECT COUNT(*) AS count FROM users");
  const row = firstRow<{ count: number | bigint }>(result);
  return row ? Number(row.count) : 0;
}

export async function findUserById(id: string): Promise<User | null> {
  const result = await dbExecute(
    "SELECT id, email, password_hash, created_at FROM users WHERE id = ?",
    [id],
  );
  const row = firstRow<UserRow>(result);
  return row ? mapUserRow(row) : null;
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const result = await dbExecute(
    "SELECT id, email, password_hash, created_at FROM users WHERE email = ?",
    [normalizeEmail(email)],
  );
  const row = firstRow<UserRow>(result);
  return row ? mapUserRow(row) : null;
}

/** Vérifie les identifiants. Retourne l'utilisateur ou null (message générique). */
export async function authenticateUser(
  email: string,
  password: string,
): Promise<User | null> {
  const result = await dbExecute(
    "SELECT id, email, password_hash, created_at FROM users WHERE email = ?",
    [normalizeEmail(email)],
  );
  const row = firstRow<UserRow>(result);
  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return mapUserRow(row);
}

/**
 * Crée le compte propriétaire unique. La transaction d'écriture empêche deux
 * configurations initiales simultanées.
 */
export async function createOwnerAccount(
  email: string,
  password: string,
): Promise<User> {
  const client = await getReadyDb();
  const tx = await client.transaction("write");
  try {
    const countResult = await tx.execute("SELECT COUNT(*) AS count FROM users");
    const count = Number(countResult.rows[0]?.[0] ?? 0);
    if (count > 0) {
      await tx.rollback();
      throw new SetupAlreadyCompletedError();
    }
    const user: User = {
      id: newId(),
      email: normalizeEmail(email),
      createdAt: new Date().toISOString(),
    };
    await tx.execute({
      sql: "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
      args: [user.id, user.email, hashPassword(password), user.createdAt],
    });
    await tx.commit();
    return user;
  } catch (error) {
    if (error instanceof SetupAlreadyCompletedError) throw error;
    try {
      await tx.rollback();
    } catch {
      // Transaction déjà annulée ou terminée.
    }
    throw error;
  }
}

/** Utilisateur de la session courante (cookie signé), ou null. */
export async function getCurrentUser(): Promise<User | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySession(token);
  if (!session) return null;
  return findUserById(session.uid);
}

/** Pour les pages protégées : redirige vers /login sans session valide. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_COOKIE_MAX_AGE,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

/* -------------------------------------------------------------------------- */
/* Limitation best-effort des tentatives de connexion (par instance)           */
/* -------------------------------------------------------------------------- */

interface LoginAttempt {
  count: number;
  resetAt: number;
}

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 8;
const globalForAuth = globalThis as unknown as {
  __autocmLoginAttempts?: Map<string, LoginAttempt>;
};

function getAttempts(): Map<string, LoginAttempt> {
  if (!globalForAuth.__autocmLoginAttempts) {
    globalForAuth.__autocmLoginAttempts = new Map();
  }
  return globalForAuth.__autocmLoginAttempts;
}

export function checkLoginRateLimit(key: string): {
  limited: boolean;
  retryAfterSeconds: number;
} {
  const attempts = getAttempts();
  const entry = attempts.get(key);
  if (!entry) return { limited: false, retryAfterSeconds: 0 };
  const now = Date.now();
  if (entry.resetAt <= now) {
    attempts.delete(key);
    return { limited: false, retryAfterSeconds: 0 };
  }
  if (entry.count >= LOGIN_MAX_FAILURES) {
    return {
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

export function recordLoginFailure(key: string): void {
  const attempts = getAttempts();
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
  if (attempts.size > 5000) {
    for (const [attemptKey, attempt] of attempts) {
      if (attempt.resetAt <= now) attempts.delete(attemptKey);
    }
    while (attempts.size > 5000) {
      const oldestKey = attempts.keys().next().value;
      if (oldestKey === undefined) break;
      attempts.delete(oldestKey);
    }
  }
}

export function clearLoginFailures(key: string): void {
  getAttempts().delete(key);
}

export async function getAllUserEmails(): Promise<{ id: string; email: string }[]> {
  const result = await dbExecute("SELECT id, email FROM users ORDER BY created_at ASC");
  return rowsToObjects<{ id: string; email: string }>(result);
}
