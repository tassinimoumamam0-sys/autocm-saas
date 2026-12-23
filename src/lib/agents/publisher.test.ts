import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPlatformPackage,
  extractHashtags,
  normalizeHashtags,
  platformCredentialStatus,
  sanitizeHashtagsInDescription,
  scheduleKeyFor,
} from "./publisher";

test("normalizeHashtags nettoie, déduplique et limite", () => {
  assert.deepEqual(
    normalizeHashtags(["histoire", "#Histoire", "  secret ", "!!!", "vérité"], 5),
    ["#histoire", "#secret", "#vérité"],
  );
  assert.deepEqual(normalizeHashtags(["a", "b", "c", "d", "e", "f"], 3), ["#a", "#b", "#c"]);
});

test("extractHashtags et sanitizeHashtagsInDescription limitent le spam", () => {
  const description = "Texte utile #un #deux #trois #quatre #cinq #six #sept";
  assert.equal(extractHashtags(description).length, 7);
  const cleaned = sanitizeHashtagsInDescription(description, 5);
  assert.equal(extractHashtags(cleaned).length, 5);
  assert.ok(cleaned.includes("#un") && cleaned.includes("#cinq"));
  assert.ok(!cleaned.includes("#six"));
});

test("buildPlatformPackage produit les paquets YouTube, TikTok, Facebook", () => {
  const pkg = buildPlatformPackage({
    title: "Un titre de test",
    description: "Une description #test #video",
    tags: ["#histoire", "secret", "verite"],
    platforms: ["youtube", "tiktok", "facebook"],
    privacyStatus: "unlisted",
  });
  assert.equal(pkg.youtube.title, "Un titre de test");
  assert.equal(pkg.youtube.privacyStatus, "unlisted");
  assert.deepEqual(pkg.youtube.tags, ["histoire", "secret", "verite"]);
  assert.equal(pkg.tiktok.privacyStatus, "SELF_ONLY");
  assert.ok(pkg.tiktok.caption.includes("#histoire"));
  assert.ok(pkg.facebook.description.includes("Une description"));
});

test("platformCredentialStatus signale les jetons optionnels", () => {
  const empty = platformCredentialStatus({});
  assert.equal(empty.youtube.configured, true);
  assert.equal(empty.tiktok.configured, false);
  assert.equal(empty.facebook.configured, false);

  const full = platformCredentialStatus({
    TIKTOK_ACCESS_TOKEN: "tok",
    FACEBOOK_PAGE_ID: "123",
    FACEBOOK_PAGE_ACCESS_TOKEN: "fb",
  });
  assert.equal(full.tiktok.configured, true);
  assert.equal(full.facebook.configured, true);
});

test("scheduleKeyFor combine date et heure", () => {
  assert.equal(scheduleKeyFor("2026-01-05", "18:00"), "2026-01-05|18:00");
});
