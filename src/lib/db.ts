import {
  createClient,
  type Client,
  type InStatement,
  type ResultSet,
} from "@libsql/client";
import { SCHEMA_MIGRATIONS, SCHEMA_STATEMENTS } from "./schema";

type ParameterizedStatement = Extract<InStatement, { sql: string }>;
export type SqlArgs = NonNullable<ParameterizedStatement["args"]>;

const globalForDb = globalThis as unknown as {
  __autocmDb?: Client;
  __autocmDbUrl?: string;
  __autocmSchema?: Promise<void>;
};

/** Client libSQL brut (sans initialisation du schéma). */
export function getDb(): Client {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  if (!url) {
    throw new Error("TURSO_DATABASE_URL est manquant.");
  }
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  const cacheKey = `${url}|${authToken ? "token" : "anonymous"}`;

  if (globalForDb.__autocmDb && globalForDb.__autocmDbUrl === cacheKey) {
    return globalForDb.__autocmDb;
  }

  const client = createClient({
    url,
    authToken: authToken || undefined,
  });
  globalForDb.__autocmDb = client;
  globalForDb.__autocmDbUrl = cacheKey;
  globalForDb.__autocmSchema = undefined;
  return client;
}

async function runSchema(client: Client): Promise<void> {
  for (const statement of SCHEMA_STATEMENTS) {
    await client.execute(statement);
  }
  for (const migration of SCHEMA_MIGRATIONS) {
    try {
      await client.execute(migration);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!/duplicate column/i.test(message)) {
        throw error;
      }
    }
  }
}

/**
 * Initialise le schéma une seule fois par processus. En cas d'échec, la
 * promesse est réinitialisée pour permettre une nouvelle tentative.
 */
export async function ensureSchema(): Promise<void> {
  if (!globalForDb.__autocmSchema) {
    globalForDb.__autocmSchema = runSchema(getDb()).catch((error: unknown) => {
      globalForDb.__autocmSchema = undefined;
      throw error;
    });
  }
  await globalForDb.__autocmSchema;
}

/** Retourne un client prêt à l'emploi (schéma garanti). */
export async function getReadyDb(): Promise<Client> {
  await ensureSchema();
  return getDb();
}

/** Exécute une requête SQL paramétrée. */
export async function dbExecute(sql: string, args: SqlArgs = []): Promise<ResultSet> {
  const client = await getReadyDb();
  return client.execute({ sql, args });
}

/** Convertit les lignes libSQL (tableaux + colonnes) en objets typés. */
export function rowsToObjects<T>(result: ResultSet): T[] {
  return result.rows.map((row) => {
    const entry: Record<string, unknown> = {};
    result.columns.forEach((column, index) => {
      entry[column] = row[index];
    });
    return entry as T;
  });
}

export function firstRow<T>(result: ResultSet): T | null {
  const rows = rowsToObjects<T>(result);
  return rows.length > 0 ? rows[0] : null;
}

/** Exécute plusieurs instructions dans une transaction d'écriture. */
export async function dbBatch(statements: { sql: string; args?: SqlArgs }[]): Promise<void> {
  if (statements.length === 0) return;
  const client = await getReadyDb();
  await client.batch(
    statements.map((statement) => ({
      sql: statement.sql,
      args: statement.args ?? [],
    })),
    "write",
  );
}
