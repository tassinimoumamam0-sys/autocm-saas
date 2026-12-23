/**
 * Agent 8 — SEO & Distribution (Publisher).
 * Génère les paquets de publication par plateforme (YouTube, TikTok, Facebook),
 * normalise les hashtags et détermine les cibles disponibles selon les jetons.
 */
import type { Platform } from "../constants";

export const PLATFORM_LIMITS: Record<Platform, { maxTitle: number; maxDescription: number; maxHashtags: number }> = {
  youtube: { maxTitle: 100, maxDescription: 4900, maxHashtags: 5 },
  tiktok: { maxTitle: 150, maxDescription: 2200, maxHashtags: 5 },
  facebook: { maxTitle: 120, maxDescription: 5000, maxHashtags: 5 },
};

export function extractHashtags(text: string): string[] {
  const found = text.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  return Array.from(new Set(found.map((tag) => tag.toLowerCase())));
}

export function normalizeHashtags(tags: string[], max = 5): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const cleaned = raw
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(`#${cleaned}`);
    if (result.length >= max) break;
  }
  return result;
}

export function sanitizeHashtagsInDescription(description: string, max = 5): string {
  const tags = extractHashtags(description);
  if (tags.length <= max) return description;
  const keep = new Set(tags.slice(0, max));
  return description
    .replace(/#[\p{L}\p{N}_]+/gu, (match) => (keep.has(match.toLowerCase()) ? match : ""))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export interface PlatformPackage {
  youtube: {
    title: string;
    description: string;
    tags: string[];
    privacyStatus: string;
  };
  tiktok: {
    caption: string;
    hashtags: string[];
    privacyStatus: string;
  };
  facebook: {
    description: string;
    hashtags: string[];
  };
}

export function buildPlatformPackage(input: {
  title: string;
  description: string;
  tags: string[];
  platforms: Platform[];
  privacyStatus?: string;
  tiktokPrivacy?: string;
}): PlatformPackage {
  const title = input.title.trim().slice(0, 100);
  const tags = input.tags.map((tag) => tag.replace(/^#+/, "").trim()).filter(Boolean);
  const hashtags = normalizeHashtags(tags, 5);
  const description = sanitizeHashtagsInDescription(input.description.trim(), 5).slice(0, 4500);
  const tiktokCaption = `${title} ${hashtags.join(" ")}`.trim().slice(0, 2200);
  const facebookDescription = `${description}\n\n${hashtags.join(" ")}`.trim().slice(0, 5000);
  return {
    youtube: {
      title,
      description,
      tags: tags.slice(0, 15),
      privacyStatus: input.privacyStatus ?? "public",
    },
    tiktok: {
      caption: tiktokCaption,
      hashtags,
      privacyStatus: input.tiktokPrivacy ?? "SELF_ONLY",
    },
    facebook: {
      description: facebookDescription,
      hashtags,
    },
  };
}

/** Indique quelles plateformes ont des identifiants disponibles côté workflow. */
export function platformCredentialStatus(
  env: Record<string, string | undefined> = process.env,
): Record<Platform, { configured: boolean; detail: string }> {
  return {
    youtube: {
      configured: true,
      detail: "OAuth YouTube géré par l'application (obligatoire).",
    },
    tiktok: {
      configured: Boolean(env.TIKTOK_ACCESS_TOKEN?.trim()),
      detail: env.TIKTOK_ACCESS_TOKEN?.trim()
        ? "Jeton TikTok présent."
        : "TIKTOK_ACCESS_TOKEN absent : cross-post ignoré.",
    },
    facebook: {
      configured: Boolean(
        env.FACEBOOK_PAGE_ID?.trim() && env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim(),
      ),
      detail:
        env.FACEBOOK_PAGE_ID?.trim() && env.FACEBOOK_PAGE_ACCESS_TOKEN?.trim()
          ? "Page Facebook configurée."
          : "FACEBOOK_PAGE_ID / FACEBOOK_PAGE_ACCESS_TOKEN absents : cross-post ignoré.",
    },
  };
}

export function scheduleKeyFor(localDate: string, localTime: string): string {
  return `${localDate}|${localTime}`;
}
