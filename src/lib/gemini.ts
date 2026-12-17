import { LANGUAGES, VIDEO_FORMATS } from "./constants";
import type { AgentSettings, JobMetadata } from "./types";

export class GeminiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiError";
  }
}

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    description: { type: "STRING" },
    tags: { type: "ARRAY", items: { type: "STRING" } },
    voiceover_script: { type: "STRING" },
    pixabay_search_queries: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: [
    "title",
    "description",
    "tags",
    "voiceover_script",
    "pixabay_search_queries",
  ],
  propertyOrdering: [
    "title",
    "description",
    "tags",
    "voiceover_script",
    "pixabay_search_queries",
  ],
};

function languageName(code: string): string {
  return LANGUAGES.find((item) => item.value === code)?.label ?? "Français";
}

function formatName(format: string): string {
  return VIDEO_FORMATS.find((item) => item.value === format)?.label ?? "Vertical — Shorts";
}

export function buildGeminiPrompt(
  settings: Pick<AgentSettings, "niche" | "language" | "format">,
): string {
  const isVertical = settings.format === "vertical";
  const language = languageName(settings.language);
  const format = formatName(settings.format);
  return `Tu es le rédacteur et réalisateur éditorial d'AutoCM, un studio de contenus courts et utiles.

SUJET / NICHE À TRAITER
${settings.niche}

LANGUE
Rédige title, description, tags et voiceover_script en ${language}.
Les pixabay_search_queries doivent OBLIGATOIREMENT être en anglais.

FORMAT VIDÉO
${format}
- Si le format est vertical : le script fait 105 à 155 mots (environ 45 à 70 secondes à l'oral).
- Si le format est horizontal : le script fait 330 à 500 mots (environ 2 min 30 à 4 minutes à l'oral).
- Une seule voix off sera lue, sans images imposées : le texte doit être fluide à écouter.

RÈGLES ÉDITORIALES
- Commence par une accroche forte en une ou deux phrases, puis donne des informations concrètes et actionnables.
- Utilise des phrases courtes, un vocabulaire clair et un ton confiant, jamais sensationnaliste.
- N'invente pas de chiffres, de statistiques, de noms ou de promesses qui ne peuvent pas être vérifiés.
- N'écris aucune indication de mise en scène, aucun titre de section, aucune liste, aucun emoji, aucun lien et aucun formatage Markdown dans voiceover_script : uniquement le texte à prononcer.
- Termine par une invitation simple à s'abonner ou à commenter.

CHAMPS À RETOURNER
- title : 70 caractères maximum, précis et attractif, sans emoji ni majuscules abusives.
- description : 2 à 4 paragraphes utiles (500 à 1 200 caractères), avec 3 à 5 hashtags pertinents à la fin.
- tags : 8 à 12 mots-clés courts, sans le symbole #.
- voiceover_script : le texte intégral de la voix off, sans titre ni didascalie.
- pixabay_search_queries : 4 à 6 requêtes de 1 à 3 mots en anglais pour trouver des vidéos d'illustration concrètes sur Pixabay (exemples de style : "solar panels africa", "market vendor", "smartphone payment", "wind turbine"). Évite les concepts abstraits et les noms propres.

Réponds uniquement avec un objet JSON strict conforme au schéma imposé.`;
}

function truncateAtWord(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function requireString(
  record: Record<string, unknown>,
  key: string,
  label: string,
): string {
  const value = record[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new GeminiError(`Réponse Gemini invalide : le champ « ${label} » est manquant.`);
  }
  return value.trim();
}

function requireStringArray(
  record: Record<string, unknown>,
  key: string,
  label: string,
): string[] {
  const value = record[key];
  if (!Array.isArray(value)) {
    throw new GeminiError(`Réponse Gemini invalide : le champ « ${label} » n'est pas une liste.`);
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Valide et normalise le JSON produit par Gemini. */
export function sanitizeMetadata(raw: unknown): JobMetadata {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new GeminiError("Réponse Gemini invalide : objet JSON attendu.");
  }
  const record = raw as Record<string, unknown>;

  const title = truncateAtWord(
    requireString(record, "title", "title").replace(/\s+/g, " "),
    100,
  );
  const description = truncateAtWord(
    requireString(record, "description", "description"),
    4500,
  );
  const rawScript = requireString(record, "voiceover_script", "voiceover_script");
  const voiceoverScript = rawScript
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (voiceoverScript.length < 80) {
    throw new GeminiError("Réponse Gemini invalide : le script de voix off est trop court.");
  }
  if (voiceoverScript.length > 8000) {
    throw new GeminiError("Réponse Gemini invalide : le script de voix off est trop long.");
  }

  const rawTags = requireStringArray(record, "tags", "tags")
    .map((tag) => tag.replace(/^#+/, "").trim())
    .filter(Boolean);
  const seenTags = new Set<string>();
  const tags: string[] = [];
  for (const tag of rawTags) {
    const key = tag.toLowerCase();
    if (seenTags.has(key)) continue;
    seenTags.add(key);
    tags.push(tag.slice(0, 60));
    if (tags.length >= 12) break;
  }
  if (tags.length < 3) {
    throw new GeminiError("Réponse Gemini invalide : au moins 3 tags sont nécessaires.");
  }

  const rawQueries = requireStringArray(
    record,
    "pixabay_search_queries",
    "pixabay_search_queries",
  );
  const seenQueries = new Set<string>();
  const pixabaySearchQueries: string[] = [];
  for (const query of rawQueries) {
    const key = query.toLowerCase();
    if (seenQueries.has(key)) continue;
    seenQueries.add(key);
    pixabaySearchQueries.push(query.slice(0, 80));
    if (pixabaySearchQueries.length >= 6) break;
  }
  if (pixabaySearchQueries.length === 0) {
    throw new GeminiError(
      "Réponse Gemini invalide : aucune requête de recherche Pixabay fournie.",
    );
  }

  return {
    title,
    description,
    tags,
    voiceoverScript,
    pixabaySearchQueries,
  };
}

interface GeminiApiResponse {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Appelle Gemini pour produire les métadonnées strictes d'une vidéo. */
export async function generateVideoMetadata(
  settings: Pick<AgentSettings, "niche" | "language" | "format">,
): Promise<JobMetadata> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiError("GEMINI_API_KEY est manquant.");
  }

  const prompt = buildGeminiPrompt(settings);
  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.8,
      topP: 0.95,
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  let lastError: GeminiError | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(GEMINI_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "erreur réseau";
      lastError = new GeminiError(`Impossible de joindre Gemini (${name}).`);
      if (attempt === 0) {
        await sleep(1500);
        continue;
      }
      throw lastError;
    }

    const rawText = await response.text();
    let payload: GeminiApiResponse | null = null;
    try {
      payload = JSON.parse(rawText) as GeminiApiResponse;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const detail = payload?.error?.message?.replace(/\s+/g, " ").trim();
      const message = detail
        ? `Gemini (${response.status}) : ${truncateAtWord(detail, 350)}`
        : `Gemini a répondu avec le code HTTP ${response.status}.`;
      lastError = new GeminiError(message);
      if ((response.status === 429 || response.status >= 500) && attempt === 0) {
        await sleep(2000);
        continue;
      }
      throw lastError;
    }

    if (!payload) {
      throw new GeminiError("Gemini a renvoyé une réponse illisible.");
    }
    if (payload.error) {
      throw new GeminiError(
        `Gemini : ${truncateAtWord(payload.error.message ?? "erreur inconnue", 350)}`,
      );
    }

    const candidate = payload.candidates?.[0];
    if (!candidate) {
      const reason = payload.promptFeedback?.blockReason;
      throw new GeminiError(
        reason
          ? `Gemini n'a produit aucun contenu (blocage : ${reason}).`
          : "Gemini n'a produit aucun contenu.",
      );
    }
    if (candidate.finishReason && candidate.finishReason !== "STOP") {
      throw new GeminiError(
        `Gemini n'a pas terminé la réponse (raison : ${candidate.finishReason}).`,
      );
    }
    const parts = candidate.content?.parts ?? [];
    const text = parts
      .filter((part) => !part.thought && typeof part.text === "string")
      .map((part) => part.text as string)
      .join("")
      .trim();
    if (!text) {
      throw new GeminiError("Gemini a renvoyé une réponse vide.");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new GeminiError("Gemini n'a pas renvoyé un JSON valide.");
    }
    return sanitizeMetadata(parsed);
  }

  throw lastError ?? new GeminiError("Échec de l'appel à Gemini.");
}

