import assert from "node:assert/strict";
import test from "node:test";
import { buildFeedUrl, fetchTrendCandidates, parseRssItems } from "./researcher";

test("buildFeedUrl encode la niche et la langue", () => {
  const fr = buildFeedUrl("histoire insolite", "fr");
  assert.match(fr, /^https:\/\/news\.google\.com\/rss\/search\?/);
  assert.match(fr, /ceid=FR%3Afr/);
  assert.match(fr, /q=histoire\+insolite\+when%3A2d/);
  const en = buildFeedUrl("weird history", "en");
  assert.match(en, /ceid=US%3Aen/);
});

test("parseRssItems extrait les titres, liens et dates", () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title>Un secret bien gardé dévoilé</title><link>https://example.com/a</link><pubDate>Mon, 01 Dec 2025 10:00:00 GMT</pubDate></item>
    <item><title>court</title><link>https://example.com/b</link></item>
    <item><title>Un secret bien gardé dévoilé</title><link>https://example.com/dup</link></item>
    <item><title>Une autre histoire incroyable</title><link>javascript:alert(1)</link></item>
  </channel></rss>`;
  const items = parseRssItems(xml, "google-news", 5);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Un secret bien gardé dévoilé");
  assert.equal(items[0].link, "https://example.com/a");
  assert.equal(items[0].source, "google-news");
  assert.equal(items[0].publishedAt, "2025-12-01T10:00:00.000Z");
  assert.equal(items[1].link, "");
});

test("parseRssItems retourne une liste vide pour un XML vide", () => {
  assert.deepEqual(parseRssItems("", "x"), []);
});

test("fetchTrendCandidates utilise les flux et ignore les erreurs réseau", async () => {
  const fetchImpl = (async (url: string | URL | Request) => {
    if (String(url).includes("fail")) throw new Error("réseau");
    return new Response(
      `<rss><channel><item><title>Grande découverte scientifique</title><link>https://example.com/x</link></item></channel></rss>`,
      { status: 200 },
    );
  }) as typeof fetch;
  const trends = await fetchTrendCandidates({
    niche: "science",
    language: "fr",
    limit: 3,
    fetchImpl,
  });
  assert.equal(trends.length, 1);
  assert.equal(trends[0].title, "Grande découverte scientifique");
});
