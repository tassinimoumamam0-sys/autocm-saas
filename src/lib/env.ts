import type { EnvCheck, EnvStatus } from "./types";

export class ConfigurationError extends Error {
  readonly missing: string[];

  constructor(message: string, missing: string[] = []) {
    super(message);
    this.name = "ConfigurationError";
    this.missing = missing;
  }
}

interface EnvDefinition {
  name: string;
  label: string;
  description: string;
  group: EnvCheck["group"];
  optional?: boolean;
}

export const ENV_DEFINITIONS: EnvDefinition[] = [
  {
    name: "NEXT_PUBLIC_APP_URL",
    label: "URL publique de l'application",
    description: "Adresse HTTPS utilisée pour le retour OAuth et les appels du workflow.",
    group: "Application",
  },
  {
    name: "AUTH_SECRET",
    label: "Secret d'authentification",
    description: "Signe les sessions et chiffre les jetons YouTube (AES-256-GCM).",
    group: "Application",
  },
  {
    name: "TURSO_DATABASE_URL",
    label: "URL de la base Turso",
    description: "Connexion libSQL cloud qui stocke les tâches et les réglages.",
    group: "Base de données",
  },
  {
    name: "TURSO_AUTH_TOKEN",
    label: "Jeton Turso",
    description: "Autorise l'application à lire et écrire dans la base.",
    group: "Base de données",
  },
  {
    name: "GEMINI_API_KEY",
    label: "Clé API Gemini",
    description: "Génère la veille, les scripts, les prompts visuels et le SEO.",
    group: "IA & médias",
  },
  {
    name: "CRON_SECRET",
    label: "Secret du planificateur",
    description: "Protège /api/cron, l'API d'automatisation et les rappels du workflow.",
    group: "Automatisation",
  },
  {
    name: "GITHUB_OWNER",
    label: "Propriétaire GitHub",
    description: "Compte ou organisation qui possède le dépôt du workflow.",
    group: "Automatisation",
  },
  {
    name: "GITHUB_REPO",
    label: "Dépôt GitHub",
    description: "Dépôt qui contient .github/workflows/youtube-pipeline.yml.",
    group: "Automatisation",
  },
  {
    name: "GITHUB_ACTIONS_TOKEN",
    label: "Jeton GitHub Actions",
    description: "Déclenche le workflow de rendu et de publication.",
    group: "Automatisation",
  },
  {
    name: "GOOGLE_CLIENT_ID",
    label: "Client ID Google OAuth",
    description: "Identifie l'application pour la connexion de la chaîne YouTube.",
    group: "YouTube",
  },
  {
    name: "GOOGLE_CLIENT_SECRET",
    label: "Client Secret Google OAuth",
    description: "Échange le code OAuth contre des jetons YouTube.",
    group: "YouTube",
  },
  {
    name: "IMAGE_PROVIDER",
    label: "Fournisseur d'images IA",
    description: "pollinations (défaut gratuit) ou huggingface (HF_TOKEN requis).",
    group: "IA & médias",
    optional: true,
  },
  {
    name: "HF_TOKEN",
    label: "Jeton Hugging Face (option)",
    description: "Requis seulement si IMAGE_PROVIDER=huggingface.",
    group: "IA & médias",
    optional: true,
  },
  {
    name: "TIKTOK_ACCESS_TOKEN",
    label: "Jeton TikTok (option)",
    description: "Cross-post TikTok via Content Posting API (app auditée requise).",
    group: "Distribution",
    optional: true,
  },
  {
    name: "FACEBOOK_PAGE_ID",
    label: "ID de Page Facebook (option)",
    description: "Page cible pour le cross-post des Reels.",
    group: "Distribution",
    optional: true,
  },
  {
    name: "FACEBOOK_PAGE_ACCESS_TOKEN",
    label: "Jeton de Page Facebook (option)",
    description: "Graph API video_reels (App Review requise pour publication publique).",
    group: "Distribution",
    optional: true,
  },
  {
    name: "DRY_RUN",
    label: "Mode simulation (option)",
    description: "1 = tout générer sans publication réelle (Vercel et Actions).",
    group: "Automatisation",
    optional: true,
  },
];

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Retourne l'URL publique de l'application, sans slash final. */
export function getAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (configured && isValidHttpUrl(configured)) return configured;
  const vercel = process.env.VERCEL_URL?.trim().replace(/\/+$/, "");
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

/** URI de redirection à déclarer dans Google Cloud Console. */
export function getYoutubeRedirectUri(): string {
  return `${getAppUrl()}/api/auth/social/youtube/callback`;
}

function envValue(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function evaluate(name: string, optional = false): { status: EnvStatus; detail: string } {
  const value = envValue(name);

  if (!value) {
    if (optional) {
      return { status: "ok", detail: "Optionnel (absent)." };
    }
    if (name === "TURSO_AUTH_TOKEN" && envValue("TURSO_DATABASE_URL").startsWith("file:")) {
      return { status: "ok", detail: "Non requis avec une base locale." };
    }
    return { status: "missing", detail: "Variable absente." };
  }

  switch (name) {
    case "NEXT_PUBLIC_APP_URL": {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          return { status: "invalid", detail: "L'URL doit commencer par https:// ou http://." };
        }
        return { status: "ok", detail: "URL valide." };
      } catch {
        return { status: "invalid", detail: "URL invalide." };
      }
    }
    case "AUTH_SECRET":
      return value.length >= 32
        ? { status: "ok", detail: "Longueur suffisante." }
        : { status: "invalid", detail: "32 caractères minimum requis." };
    case "CRON_SECRET":
      return value.length >= 24
        ? { status: "ok", detail: "Longueur suffisante." }
        : { status: "invalid", detail: "24 caractères minimum recommandés." };
    case "TURSO_DATABASE_URL":
      return /^(libsql|https?|file):/i.test(value)
        ? { status: "ok", detail: "Format d'URL accepté." }
        : { status: "invalid", detail: "L'URL doit commencer par libsql://, https:// ou file:." };
    case "GOOGLE_CLIENT_ID":
      return value.endsWith(".apps.googleusercontent.com")
        ? { status: "ok", detail: "Format de Client ID Google reconnu." }
        : { status: "invalid", detail: "Un Client ID Google se termine par .apps.googleusercontent.com." };
    case "IMAGE_PROVIDER": {
      const normalized = value.toLowerCase();
      if (normalized === "pollinations" || normalized === "huggingface") {
        return { status: "ok", detail: `Fournisseur d'images : ${normalized}.` };
      }
      return { status: "invalid", detail: "Valeurs acceptées : pollinations ou huggingface." };
    }
    default:
      return { status: "ok", detail: "Valeur présente." };
  }
}

/**
 * Vérifie les variables côté serveur. Seuls le nom, l'état et une explication
 * fixe sont retournés : aucune valeur secrète ne quitte le serveur.
 */
export function checkEnvironment(): EnvCheck[] {
  return ENV_DEFINITIONS.map((definition) => {
    const result = evaluate(definition.name, definition.optional === true);
    return { ...definition, ...result };
  });
}

/** Liste les noms des variables manquantes ou invalides. */
export function getInvalidEnvNames(checks: EnvCheck[] = checkEnvironment()): string[] {
  return checks.filter((check) => check.status !== "ok").map((check) => check.name);
}

/** Lève une ConfigurationError si une variable requise n'est pas exploitable. */
export function assertEnvironmentReady(requiredNames?: string[]): void {
  const checks = checkEnvironment();
  const invalid = checks
    .filter((check) => check.status !== "ok")
    .filter((check) => !requiredNames || requiredNames.includes(check.name))
    .map((check) => check.name);
  if (invalid.length > 0) {
    throw new ConfigurationError(
      `Configuration serveur incomplète : ${invalid.join(", ")}.`,
      invalid,
    );
  }
}

const PRIVACY_VALUES = new Set(["public", "unlisted", "private"]);

export function normalizePrivacyStatus(value: string | undefined): "public" | "unlisted" | "private" {
  const normalized = value?.trim().toLowerCase() ?? "";
  return PRIVACY_VALUES.has(normalized)
    ? (normalized as "public" | "unlisted" | "private")
    : "public";
}
