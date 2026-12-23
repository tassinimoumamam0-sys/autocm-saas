/**
 * Agent 9 — Contrôle Qualité & Conformité Anti-Retrait (QA & Policy Guard).
 * Vérifie avant publication : durée cible, synchro audio/vidéo, lisibilité des
 * sous-titres et de la miniature, contenu dupliqué/réutilisé, droits/marques,
 * spam/hashtags et règles anti-strike YouTube/TikTok/Meta.
 * Verdict : `pass` (publication), `draft` (validation humaine), `block` (blocage).
 */
import type {
  LanguageCode,
  Platform,
  QaIssue,
  QaReport,
  ScriptSegment,
  VideoFormat,
} from "../types";
import { validateThumbnailText } from "./thumbnail";
import { subtitleMaxCharsFor } from "./editor";

export interface QaTechnical {
  durationSec?: number;
  audioDurationSec?: number;
  videoDurationSec?: number;
  width?: number;
  height?: number;
  subtitleMaxChars?: number;
  thumbnailContrast?: number;
  thumbnailExists?: boolean;
  subtitleCount?: number;
}

export interface QaInput {
  title: string;
  description: string;
  tags: string[];
  voiceoverScript: string;
  hook?: string;
  segments: Pick<ScriptSegment, "text" | "visualPrompt">[];
  visualPrompts?: string[];
  thumbnailText: string;
  language: LanguageCode | string;
  format: VideoFormat | string;
  targetDurationSec: number;
  imageCount: number;
  platforms: Platform[];
  technical?: QaTechnical;
  /** Scripts similaires déjà publiés (détection de reused content). */
  previousScripts?: string[];
}

export const DURATION_TOLERANCE_SEC = 1.5;
export const AV_SYNC_TOLERANCE_SEC = 0.6;
const SIMILARITY_BLOCK_THRESHOLD = 0.85;

/** Mots/expressions à risque (promesses trompeuses, imitation, marques). */
export const RISKY_PATTERNS: { pattern: RegExp; code: string; severity: "warning" | "blocking"; label: string }[] = [
  { pattern: /\b(revenu garanti|guaranteed income|get rich quick|argent facile garanti)\b/i, code: "QA_MISLEADING_CLAIM", severity: "blocking", label: "promesse de revenu garanti" },
  { pattern: /\b(cure miracle|guérison miracle|miracle cure|soigne le cancer|cures cancer)\b/i, code: "QA_MEDICAL_CLAIM", severity: "blocking", label: "allégation médicale dangereuse" },
  { pattern: /\b(deepfake|fausse déclaration|fake news|complot officiel)\b/i, code: "QA_MISINFORMATION", severity: "blocking", label: "désinformation manifeste" },
  { pattern: /\b(officiel|official)\b.*\b(youtube|tiktok|meta|google|facebook)\b/i, code: "QA_IMPERSONATION", severity: "blocking", label: "risque d'usurpation de marque" },
  { pattern: /\b(clone voice|voix clonée|imiter la voix)\b/i, code: "QA_VOICE_CLONE", severity: "warning", label: "risque de clonage vocal" },
];

const TRADEMARK_WORDS = [
  "disney", "netflix", "marvel", "coca-cola", "pepsi", "nike", "adidas", "iphone", "samsung", "mcdonald",
];

function normalizeForSimilarity(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2);
}

export function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeForSimilarity(a));
  const setB = new Set(normalizeForSimilarity(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const word of setA) {
    if (setB.has(word)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function countHashtags(text: string): number {
  return Array.from(new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()))).length;
}

function countAllCapsWords(title: string): number {
  return title
    .split(/\s+/)
    .filter((word) => word.length >= 4 && word === word.toUpperCase() && /[A-ZÀ-Ý]/.test(word))
    .length;
}

/** Exécute tous les contrôles et produit un rapport QA reproductible. */
export function runQualityChecks(input: QaInput): QaReport {
  const issues: QaIssue[] = [];
  const add = (code: string, severity: QaIssue["severity"], message: string) => {
    issues.push({ code, severity, message });
  };
  const format = input.format === "horizontal" ? "horizontal" : "vertical";
  const duration = Number(input.targetDurationSec) || 0;
  const tech = input.technical ?? {};

  /* 1. Durée exacte & synchro A/V */
  if (duration < 10 || duration > 600) {
    add("QA_DURATION_RANGE", "blocking", `Durée cible hors bornes (10–600 s) : ${duration} s.`);
  }
  if (typeof tech.durationSec === "number") {
    if (Math.abs(tech.durationSec - duration) > DURATION_TOLERANCE_SEC) {
      add(
        "QA_DURATION_MISMATCH",
        "blocking",
        `Durée finale ${tech.durationSec.toFixed(1)} s différente de la cible ${duration} s.`,
      );
    }
  }
  if (typeof tech.audioDurationSec === "number" && typeof tech.videoDurationSec === "number") {
    if (Math.abs(tech.audioDurationSec - tech.videoDurationSec) > AV_SYNC_TOLERANCE_SEC) {
      add(
        "QA_AV_DESYNC",
        "blocking",
        `Désynchronisation audio/vidéo de ${Math.abs(tech.audioDurationSec - tech.videoDurationSec).toFixed(2)} s.`,
      );
    }
  }

  /* 2. Lisibilité des sous-titres */
  const maxChars = subtitleMaxCharsFor(format);
  if (typeof tech.subtitleMaxChars === "number" && tech.subtitleMaxChars > maxChars + 4) {
    add("QA_SUBTITLE_WIDTH", "warning", "Sous-titres trop larges pour le format.");
  }
  if (tech.subtitleCount === 0) {
    add("QA_SUBTITLE_MISSING", "blocking", "Aucun sous-titre généré.");
  }
  const longestSegment = Math.max(0, ...input.segments.map((segment) => segment.text.length));
  if (longestSegment > 320) {
    add("QA_SUBTITLE_DENSE", "warning", "Un segment dépasse 320 caractères : sous-titres trop denses.");
  }

  /* 3. Miniature */
  const thumbCheck = validateThumbnailText(input.thumbnailText);
  if (!thumbCheck.ok) {
    add("QA_THUMBNAIL_TEXT", "warning", thumbCheck.reason ?? "Texte de miniature invalide.");
  }
  if (typeof tech.thumbnailContrast === "number" && tech.thumbnailContrast < 4.5) {
    add("QA_THUMBNAIL_CONTRAST", "blocking", "Contraste de miniature insuffisant (< 4.5:1).");
  }
  if (tech.thumbnailExists === false) {
    add("QA_THUMBNAIL_MISSING", "warning", "Miniature absente de l'artefact.");
  }

  /* 4. Contenu dupliqué / réutilisé */
  const fullText = `${input.title} ${input.voiceoverScript}`.trim();
  const previous = input.previousScripts ?? [];
  let maxSimilarity = 0;
  for (const previousScript of previous) {
    maxSimilarity = Math.max(maxSimilarity, jaccardSimilarity(fullText, previousScript));
  }
  if (maxSimilarity >= SIMILARITY_BLOCK_THRESHOLD) {
    add(
      "QA_REUSED_CONTENT",
      "blocking",
      `Contenu trop similaire à une publication précédente (${Math.round(maxSimilarity * 100)} %).`,
    );
  } else if (maxSimilarity >= 0.7) {
    add(
      "QA_LOW_ORIGINALITY",
      "warning",
      `Similarité élevée avec une publication précédente (${Math.round(maxSimilarity * 100)} %).`,
    );
  }

  /* 5. Droits, marques, promesses */
  const haystack = `${input.title}\n${input.description}\n${input.voiceoverScript}\n${input.thumbnailText}`;
  for (const rule of RISKY_PATTERNS) {
    if (rule.pattern.test(haystack)) {
      add(rule.code, rule.severity, `Contenu à risque : ${rule.label}.`);
    }
  }
  const lower = haystack.toLowerCase();
  const foundTrademarks = TRADEMARK_WORDS.filter((word) => lower.includes(word));
  if (foundTrademarks.length > 0) {
    add(
      "QA_TRADEMARK",
      "warning",
      `Marque tiers mentionnée (${foundTrademarks.join(", ")}) : vérifiez les droits.`,
    );
  }

  /* 6. Spam / hashtags excessifs */
  const hashtags = countHashtags(`${input.description}\n${input.title}`);
  if (hashtags > 5) {
    add("QA_HASHTAG_SPAM", hashtags > 10 ? "blocking" : "warning", `${hashtags} hashtags détectés (5 maximum).`);
  }
  if (input.tags.length > 15) {
    add("QA_TAG_SPAM", "warning", `${input.tags.length} tags fournis (15 maximum).`);
  }
  if (countAllCapsWords(input.title) >= 3) {
    add("QA_CLICKBAIT_CAPS", "warning", "Titre en majuscules excessives (risque clickbait).");
  }
  if (/(.)\1{5,}/u.test(input.title)) {
    add("QA_CLICKBAIT_REPEAT", "warning", "Caractères répétés dans le titre.");
  }

  /* 7. Règles plateformes & cohérence éditoriale */
  const platforms = input.platforms.length > 0 ? input.platforms : (["youtube"] as Platform[]);
  if (platforms.includes("facebook") && duration > 90) {
    add("QA_FACEBOOK_DURATION", "blocking", "Facebook Reels exige une durée ≤ 90 s.");
  }
  if (platforms.includes("tiktok") && duration > 600) {
    add("QA_TIKTOK_DURATION", "blocking", "TikTok exige une durée ≤ 10 min.");
  }
  if (platforms.includes("youtube") && duration > 600) {
    add("QA_YOUTUBE_DURATION", "blocking", "YouTube exige une durée ≤ 10 min (limite du moteur).");
  }
  if (input.imageCount < 1 || ![1, 3, 5, 10].includes(input.imageCount)) {
    add("QA_IMAGE_COUNT", "warning", "Nombre d'images hors valeurs proposées (1, 3, 5, 10).");
  }
  if ((input.visualPrompts?.length ?? 0) === 0) {
    add("QA_VISUALS_MISSING", "blocking", "Aucun prompt visuel fourni.");
  }
  if (input.voiceoverScript.trim().length < 40) {
    add("QA_SCRIPT_SHORT", "blocking", "Script de voix off trop court.");
  }
  if ((input.language !== "fr" && input.language !== "en")) {
    add("QA_LANGUAGE", "warning", "Langue non prise en charge par les voix neuronales.");
  }

  const blocking = issues.filter((issue) => issue.severity === "blocking");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const score = Math.max(0, 100 - blocking.length * 35 - warnings.length * 10);
  const verdict: QaReport["verdict"] = blocking.length > 0 ? "block" : warnings.length > 0 ? "draft" : "pass";
  return {
    verdict,
    score,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

export function describeQa(report: QaReport): string {
  if (report.issues.length === 0) return `QA ${report.verdict} (score ${report.score})`;
  const top = report.issues
    .slice(0, 4)
    .map((issue) => `[${issue.severity}] ${issue.message}`)
    .join(" ");
  return `QA ${report.verdict} (score ${report.score}) : ${top}`;
}
