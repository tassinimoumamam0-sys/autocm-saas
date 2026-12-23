/**
 * Appel Gemini bas niveau : JSON strict, retries sur 429/5xx et erreurs réseau.
 * Les prompts et schémas métier vivent dans les agents (src/lib/agents/*).
 */

export class GeminiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiError";
  }
}

const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

function truncateAtWord(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface GeminiApiResponse {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

export interface GeminiJsonRequest {
  prompt: string;
  schema: object;
  temperature?: number;
  maxOutputTokens?: number;
}

/** Appelle Gemini et renvoie l'objet JSON validé par le schéma. */
export async function callGeminiJson<T = unknown>(
  request: GeminiJsonRequest,
): Promise<T> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiError("GEMINI_API_KEY est manquant.");
  }

  const body = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: request.prompt }] }],
    generationConfig: {
      temperature: request.temperature ?? 0.85,
      topP: 0.95,
      maxOutputTokens: request.maxOutputTokens ?? 6144,
      responseMimeType: "application/json",
      responseSchema: request.schema,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  let lastError: GeminiError | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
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
      if (attempt < 2) {
        await sleep(1500 * (attempt + 1));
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
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        await sleep(2000 * (attempt + 1));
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

    try {
      return JSON.parse(text) as T;
    } catch {
      if (attempt < 2) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      throw new GeminiError("Gemini n'a pas renvoyé un JSON valide.");
    }
  }

  throw lastError ?? new GeminiError("Échec de l'appel à Gemini.");
}
