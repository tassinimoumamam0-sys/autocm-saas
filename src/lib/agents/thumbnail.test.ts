import assert from "node:assert/strict";
import test from "node:test";
import {
  buildThumbnailPrompt,
  contrastRatio,
  isContrastReadable,
  sanitizeThumbnailText,
  validateThumbnailText,
} from "./thumbnail";

test("sanitizeThumbnailText limite à 4 mots et 28 caractères", () => {
  assert.equal(sanitizeThumbnailText("il cachait tout depuis toujours"), "IL CACHAIT TOUT DEPUIS");
  assert.equal(sanitizeThumbnailText(""), "À VOIR ABSOLUMENT");
  const cleaned = sanitizeThumbnailText("  secret: révélé!!!  ");
  assert.equal(cleaned, "SECRET RÉVÉLÉ!!!");
  assert.ok(cleaned.length <= 28);
});

test("validateThumbnailText refuse les textes trop longs", () => {
  assert.equal(validateThumbnailText("IL CACHAIT TOUT").ok, true);
  assert.equal(validateThumbnailText("").ok, false);
  assert.equal(validateThumbnailText("UN DEUX TROIS QUATRE CINQ").ok, false);
  assert.equal(validateThumbnailText("A".repeat(29)).ok, false);
});

test("contrastRatio calcule le contraste WCAG", () => {
  assert.equal(contrastRatio("#FFFFFF", "#000000"), 21);
  assert.equal(contrastRatio("#000000", "#000000"), 1);
  assert.ok(isContrastReadable("#FFFFFF", "#000000"));
  assert.equal(isContrastReadable("#777777", "#888888"), false);
});

test("buildThumbnailPrompt inclut le texte et le format", () => {
  const prompt = buildThumbnailPrompt({
    topic: "histoire",
    thumbnailText: "IL CACHAIT TOUT",
    characterName: "Nova",
    characterColor: "Bleu",
    format: "horizontal",
  });
  assert.match(prompt, /16:9 YouTube thumbnail/);
  assert.match(prompt, /IL CACHAIT TOUT/);
  assert.match(prompt, /Nova/);
  assert.match(prompt, /bleu neon lighting/);
  assert.ok(prompt.length <= 600);
});
