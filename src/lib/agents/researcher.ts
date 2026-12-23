/**
 * Agent 1 — Veille & Viralité (Researcher).
 * Collecte des sujets tendance via des flux RSS gratuits (Google News RSS et
 * flux personnalisés). Aucune clé API n'est nécessaire ; en cas d'échec réseau
 * l'agent renvoie une liste vide et la génération continue sans tendance.
 */

export interface TrendCandidate {
  title: string;
  link: string;
  source: string;
  publishedAt: string | null;
}

export interface ResearchInput {
  niche: string;
  language: string;
  limit?: number;
  fetchImpl?: typeof fetch;
}

export const DEFAULT_TREND_LIMIT = 6;

/** Construit l'URL du flux Google News RSS pour la niche et la langue. */
export function buildFeedUrl(niche: string, language: string): string {
  const query = niche.trim().slice(0, 180) || "actualités";
  const locale = language === "en" ? "en-US" : "fr-FR";
  const hl = language === "en" ? "en" : "fr";
  const gl = language === "en" ? "US" : "FR";
  const ceid = language === "en" ? "US:en" : "FR:fr";
  const params = new URLSearchParams({
    q: `${query} when:2d`,
    hl,
    gl,
    ceid,
  });
  void locale;
  return `https://news.google.com/rss/search?${params.toString()}`;
}

/** Flux libres supplémentaires (variables d'environnement, séparées par des virgules). */
export function extraFeedUrls(): string[] {
  const raw = process.env.RESEARCH_RSS_FEEDS ?? "";
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.startsWith("https://") || item.startsWith("http://"));
}

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(block);
  return match ? decodeXml(match[1] ?? "") : "";
}

/** Parse le XML RSS (sans dépendance) et renvoie au plus `limit` sujets. */
export function parseRssItems(
  xml: string,
  source: string,
  limit = DEFAULT_TREND_LIMIT,
): TrendCandidate[] {
  if (!xml || typeof xml !== "string") return [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const seen = new Set<string>();
  const items: TrendCandidate[] = [];
  for (const block of blocks) {
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    if (!title || title.length < 8) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pubRaw = extractTag(block, "pubDate");
    const parsed = pubRaw ? new Date(pubRaw) : null;
    items.push({
      title: title.slice(0, 180),
      link: link.startsWith("http") ? link.slice(0, 500) : "",
      source,
      publishedAt:
        parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** Récupère des sujets tendance depuis tous les flux disponibles. */
export async function fetchTrendCandidates(
  input: ResearchInput,
): Promise<TrendCandidate[]> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const limit = Math.min(20, Math.max(1, input.limit ?? DEFAULT_TREND_LIMIT));
  const feeds = [
    { url: buildFeedUrl(input.niche, input.language), source: "google-news" },
    ...extraFeedUrls().map((url) => ({ url, source: "custom-rss" })),
  ];
  const all: TrendCandidate[] = [];
  for (const feed of feeds) {
    try {
      const response = await fetchImpl(feed.url, {
        headers: { "User-Agent": "AutoCM-Research/1.0", Accept: "application/rss+xml, application/xml, text/xml" },
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) continue;
      const xml = await response.text();
      all.push(...parseRssItems(xml, feed.source, limit));
    } catch {
      // Flux injoignable : la génération continue sans tendance.
    }
    if (all.length >= limit) break;
  }
  return all.slice(0, limit);
}
