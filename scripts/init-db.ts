import { loadEnvConfig } from "@next/env";
import { createClient } from "@libsql/client";
import { SCHEMA_STATEMENTS } from "../src/lib/schema";

/**
 * Crée les tables et index AutoCM dans la base Turso.
 * Utilisation : npm run db:init (avec TURSO_DATABASE_URL et TURSO_AUTH_TOKEN).
 */
async function main() {
  loadEnvConfig(process.cwd());

  const url = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();
  const isLocalFile = Boolean(url && /^file:/i.test(url));
  if (!url) {
    throw new Error(
      "TURSO_DATABASE_URL est requis pour initialiser la base (libsql://… ou file:… en local).",
    );
  }
  if (!isLocalFile && !authToken) {
    throw new Error(
      "TURSO_AUTH_TOKEN est requis pour initialiser une base Turso distante.",
    );
  }
  if (!/^(libsql|https|http|file):\/\//i.test(url) && !isLocalFile) {
    throw new Error(
      "TURSO_DATABASE_URL doit commencer par libsql://, https://, http:// ou file:.",
    );
  }
  if (!url.startsWith("libsql://") && url.startsWith("http://")) {
    console.warn(
      "Avertissement : TURSO_DATABASE_URL utilise http:// (non chiffré). Utilisez libsql:// ou https://.",
    );
  }

  const client = createClient({
    url,
    authToken: isLocalFile ? undefined : authToken,
  });
  let applied = 0;
  for (const statement of SCHEMA_STATEMENTS) {
    await client.execute(statement);
    applied += 1;
  }

  const tables = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  );
  const names = tables.rows
    .map((row) => String(row.name))
    .filter((name) => !name.startsWith("sqlite_"));
  console.log(
    `Schéma AutoCM appliqué : ${applied} instruction(s). Tables : ${names.join(", ")}.`,
  );
  client.close();
}

main().catch((error: unknown) => {
  console.error(
    "Échec de l'initialisation Turso :",
    error instanceof Error ? error.message : "erreur inconnue",
  );
  process.exit(1);
});
