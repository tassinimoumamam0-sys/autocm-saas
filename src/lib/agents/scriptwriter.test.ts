import assert from "node:assert/strict";
import test from "node:test";
import {
  ScriptValidationError,
  computeTimings,
  countWords,
  sanitizeScriptResponse,
  targetWordCount,
} from "./scriptwriter";

function validScript() {
  return {
    hook: "Tu ne devineras jamais ce secret.",
    segments: [
      {
        text: "Tout a commencé par une lettre oubliée dans un vieux tiroir.",
        visual_prompt: "a dusty wooden drawer opening in warm light",
      },
      {
        text: "Et la vérité a changé sa vie pour toujours.",
        visual_prompt: "a surprised young storyteller in blue neon light",
      },
    ],
    title: "Le secret oublié",
    description: "Une histoire incroyable. #histoire #secret #verite",
    tags: ["histoire", "secret", "vérité"],
    thumbnail_text: "Il cachait tout",
    thumbnail_prompt: "dramatic close-up face, high contrast",
    image_post_prompts: ["scene one", "scene two", "scene three"],
    image_style: "cinématographique bleu néon",
  };
}

test("targetWordCount respecte le débit par langue", () => {
  assert.equal(targetWordCount(60, "fr"), 144);
  assert.equal(targetWordCount(60, "en"), 150);
  assert.ok(targetWordCount(0, "fr") >= 6);
});

test("countWords ignore la ponctuation seule", () => {
  assert.equal(countWords("Bonjour, le monde ! ..."), 3);
  assert.equal(countWords("   "), 0);
});

test("computeTimings répartit exactement la durée cible", () => {
  const segments = [
    { text: "Premier segment avec plusieurs mots ici.", visualPrompt: "a" },
    { text: "Deuxième segment plus court.", visualPrompt: "b" },
  ];
  for (const duration of [15, 30, 60, 90, 180]) {
    const timed = computeTimings("Un hook très court", segments, duration);
    assert.equal(timed.length, 3);
    assert.equal(timed[0].startSec, 0);
    assert.equal(timed[timed.length - 1].endSec, duration);
    for (let index = 1; index < timed.length; index += 1) {
      assert.equal(timed[index].startSec, timed[index - 1].endSec);
    }
  }
});

test("sanitizeScriptResponse accepte un script conforme", () => {
  const result = sanitizeScriptResponse(validScript(), {
    durationSec: 10,
    language: "fr",
    imageCount: 3,
    format: "vertical",
  });
  assert.equal(result.title, "Le secret oublié");
  assert.equal(result.thumbnailText, "IL CACHAIT TOUT");
  assert.equal(result.imagePostPrompts.length, 3);
  assert.ok(result.wordCount >= 13 && result.wordCount <= 42);
});

test("sanitizeScriptResponse rejette un script hors durée cible", () => {
  const script = validScript();
  script.hook = "Trop court.";
  script.segments = [{ text: "Deux mots.", visual_prompt: "scene" }];
  assert.throws(
    () =>
      sanitizeScriptResponse(script, {
        durationSec: 120,
        language: "fr",
        imageCount: 1,
      }),
    ScriptValidationError,
  );
});

test("sanitizeScriptResponse rejette les réponses invalides", () => {
  assert.throws(
    () => sanitizeScriptResponse(null, { durationSec: 10, language: "fr", imageCount: 1 }),
    ScriptValidationError,
  );
  const noTags = { ...validScript(), tags: ["un"] };
  assert.throws(
    () => sanitizeScriptResponse(noTags, { durationSec: 10, language: "fr", imageCount: 1 }),
    ScriptValidationError,
  );
});
