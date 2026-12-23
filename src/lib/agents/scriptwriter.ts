/**
 * Agent 2 — Scénariste "Rétention" (Scriptwriter).
 * Construit le prompt Gemini, le schéma JSON strict, la sanitisation et les
 * timings exacts calés sur la durée cible choisie par l'utilisateur.
 */
import { VIDEO_FORMATS, type LanguageCode, type VideoFormat } from "../constants";
import type { AgentSettings, ScriptSegment } from "../types";
import { sanitizeThumbnailText } from "./thumbnail";

export const WORDS_PER_SECOND: Record<LanguageCode, number> = { fr: 2.4, en: 2.5 };

/** Nombre de mots à viser pour tenir exactement la durée cible. */
export function targetWordCount(durationSec: number, language: LanguageCode): number {
  const wps = WORDS_PER_SECOND[language] ?? WORDS_PER_SECOND.fr;
  return Math.max(6, Math.round(Math.max(1, durationSec) * wps));
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export function buildScriptPrompt(
  settings: Pick<
    AgentSettings,
    | "niche"
    | "language"
    | "format"
    | "targetDurationSec"
    | "imageCount"
    | "characterName"
    | "characterColor"
  >,
  trend: { title: string; source: string } | null,
): string {
  const languageLabel = settings.language === "en" ? "English" : "Français";
  const formatLabel =
    VIDEO_FORMATS.find((item) => item.value === settings.format)?.label ??
    "Vertical — Shorts";
  const words = targetWordCount(settings.targetDurationSec, settings.language);
  const minWords = Math.round(words * 0.82);
  const maxWords = Math.round(words * 1.18);
  const ratio =
    settings.format === "horizontal" ? "16:9 (1920x1080)" : "9:16 (1080x1920)";
  const trendLine = trend
    ? `Sujet tendance à exploiter (source ${trend.source}) : « ${trend.title} ». Inspires-en toi sans copier.`
    : "Aucun sujet tendance disponible : choisis un sujet original dans la niche.";

  return `Tu es le scénariste "rétention" d'AutoCM, studio de vidéos courtes et virales.

NICHE
${settings.niche}

${trendLine}

LANGUE : ${languageLabel}. Tout le texte parlé, le titre, la description et la miniature sont dans cette langue.

DURÉE VIDÉO EXACTE : ${settings.targetDurationSec} secondes.
- Le script complet doit faire entre ${minWords} et ${maxWords} mots (cible ${words} mots).
- Structure obligatoire :
  * hook : 0 à 3 secondes, une phrase choc qui arrête le scroll.
  * 3 à 8 segments : tension, rebondissement, révélation, cliffhanger / CTA final.
- Chaque segment (sauf le hook) contient : text (2 à 3 phrases courtes, ton naturel parlé) et visual_prompt (description en anglais de la scène à générer en image IA).
- Le personnage récurrent « ${settings.characterName} » (couleur ${settings.characterColor}) peut apparaître ; ne le décris pas dans chaque prompt, le directeur artistique ajoute sa fiche fixe.

FORMAT VISUEL : ${ratio}.

CHAMPS À RETOURNER (JSON strict)
- hook : phrase d'accroche (0-3 s).
- segments : tableau d'objets { text, visual_prompt } ; le total des mots de hook + segments respecte la cible ; le dernier segment finit par une question ou un CTA.
- title : 70 caractères max, sans emoji.
- description : 2 à 4 paragraphes utiles + 3 à 5 hashtags pertinents à la fin.
- tags : 8 à 12 mots-clés courts sans #.
- thumbnail_text : 2 à 4 mots très lisibles en majuscules (ex. "IL CACHAIT TOUT").
- thumbnail_prompt : prompt d'image IA anglaise pour une miniature à fort CTR (gros plan expressif, contraste fort, espace pour le texte).
- image_post_prompts : ${settings.imageCount} prompts d'images IA anglaises cohérents pour une publication image/carrousel sur le même sujet.
- image_style : style visuel court en français (ex. "cinématographique bleu néon").

N'invente pas de chiffres vérifiables faux. Pas de contenu haineux, sexuel, médical trompeur ou contrefait. Réponds uniquement avec le JSON conforme au schéma.`;
}

export const SCRIPT_SCHEMA = {
  type: "OBJECT",
  properties: {
    hook: { type: "STRING" },
    segments: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING" },
          visual_prompt: { type: "STRING" },
        },
        required: ["text", "visual_prompt"],
        propertyOrdering: ["text", "visual_prompt"],
      },
    },
    title: { type: "STRING" },
    description: { type: "STRING" },
    tags: { type: "ARRAY", items: { type: "STRING" } },
    thumbnail_text: { type: "STRING" },
    thumbnail_prompt: { type: "STRING" },
    image_post_prompts: { type: "ARRAY", items: { type: "STRING" } },
    image_style: { type: "STRING" },
  },
  required: [
    "hook",
    "segments",
    "title",
    "description",
    "tags",
    "thumbnail_text",
    "thumbnail_prompt",
    "image_post_prompts",
    "image_style",
  ],
  propertyOrdering: [
    "hook",
    "segments",
    "title",
    "description",
    "tags",
    "thumbnail_text",
    "thumbnail_prompt",
    "image_post_prompts",
    "image_style",
  ],
} as const;

export interface RawSegment {
  text: string;
  visualPrompt: string;
}

export interface SanitizedScript {
  hook: string;
  segments: RawSegment[];
  title: string;
  description: string;
  tags: string[];
  thumbnailText: string;
  thumbnailPrompt: string;
  imagePostPrompts: string[];
  imageStyle: string;
  wordCount: number;
}

export class ScriptValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptValidationError";
  }
}

function truncateAtWord(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function uniqueStrings(values: unknown, max: number, maxLength: number): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const text = cleanText(item);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text.slice(0, maxLength));
    if (result.length >= max) break;
  }
  return result;
}

/** Valide le JSON Gemini, calibre la longueur sur la durée cible et normalise. */
export function sanitizeScriptResponse(
  raw: unknown,
  options: {
    durationSec: number;
    language: LanguageCode;
    imageCount: number;
    format?: VideoFormat;
  },
): SanitizedScript {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ScriptValidationError("Réponse Gemini invalide : objet JSON attendu.");
  }
  const record = raw as Record<string, unknown>;
  const hook = cleanText(record.hook);
  if (hook.length < 3) {
    throw new ScriptValidationError("Réponse Gemini invalide : hook manquant.");
  }
  const rawSegments = record.segments;
  if (!Array.isArray(rawSegments) || rawSegments.length < 1) {
    throw new ScriptValidationError("Réponse Gemini invalide : segments manquants.");
  }
  const segments: RawSegment[] = [];
  for (const item of rawSegments.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const seg = item as Record<string, unknown>;
    const text = cleanText(seg.text);
    const visualPrompt = cleanText(seg.visual_prompt);
    if (text.length < 2 || visualPrompt.length < 2) continue;
    segments.push({ text, visualPrompt: visualPrompt.slice(0, 600) });
  }
  if (segments.length < 1) {
    throw new ScriptValidationError("Réponse Gemini invalide : aucun segment exploitable.");
  }

  const fullText = [hook, ...segments.map((segment) => segment.text)].join(" ");
  const words = countWords(fullText);
  const target = targetWordCount(options.durationSec, options.language);
  if (words < Math.max(4, Math.round(target * 0.55)) || words > Math.round(target * 1.75)) {
    throw new ScriptValidationError(
      `Script hors durée cible : ${words} mots pour ${options.durationSec} s (cible ${target} mots).`,
    );
  }

  const title = truncateAtWord(
    cleanText(record.title) || hook,
    100,
  );
  const description = truncateAtWord(cleanText(record.description) || hook, 4500);
  const tags = uniqueStrings(record.tags, 12, 60).map((tag) => tag.replace(/^#+/, ""));
  if (tags.length < 3) {
    throw new ScriptValidationError("Réponse Gemini invalide : au moins 3 tags sont nécessaires.");
  }

  const thumbnailText = sanitizeThumbnailText(cleanText(record.thumbnail_text) || title);
  const thumbnailPrompt =
    truncateAtWord(
      cleanText(record.thumbnail_prompt) ||
        `dramatic close-up portrait of a face with strong contrast, bold colors, cinematic lighting, space for short bold text`,
      600,
    );
  const prompts = uniqueStrings(record.image_post_prompts, 12, 500);
  const imagePostPrompts =
    prompts.length >= options.imageCount
      ? prompts.slice(0, options.imageCount)
      : Array.from({ length: options.imageCount }, (_, index) =>
          prompts.length > 0
            ? prompts[index % prompts.length]
            : `editorial illustration about ${title}, cinematic lighting, high contrast, social media format`,
        );
  const imageStyle = truncateAtWord(cleanText(record.image_style) || "cinématographique néon", 120);

  return {
    hook,
    segments,
    title,
    description,
    tags,
    thumbnailText,
    thumbnailPrompt,
    imagePostPrompts,
    imageStyle,
    wordCount: words,
  };
}

/**
 * Répartit la durée cible exactement entre le hook et les segments, au prorata
 * du nombre de mots. La somme des durées est toujours égale à `durationSec`.
 */
export function computeTimings(
  hook: string,
  segments: RawSegment[],
  durationSec: number,
): ScriptSegment[] {
  const items = [{ text: hook, visualPrompt: "", isHook: true }, ...segments.map((s) => ({ text: s.text, visualPrompt: s.visualPrompt, isHook: false }))];
  const weights = items.map((item) => Math.max(1, countWords(item.text)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const target = Math.max(1, durationSec);
  const result: ScriptSegment[] = [];
  let cursor = 0;
  for (let index = 0; index < items.length; index += 1) {
    const isLast = index === items.length - 1;
    const rawEnd = isLast ? target : cursor + (weights[index] / total) * target;
    const end = Math.min(target, Math.max(cursor, Number(rawEnd.toFixed(3))));
    result.push({
      text: items[index].text,
      visualPrompt: items[index].visualPrompt,
      startSec: Number(cursor.toFixed(3)),
      endSec: index === items.length - 1 ? Number(target.toFixed(3)) : Number(end.toFixed(3)),
    });
    cursor = end;
  }
  if (result.length > 0) {
    result[result.length - 1].endSec = Number(target.toFixed(3));
  }
  return result;
}
