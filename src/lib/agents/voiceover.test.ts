import assert from "node:assert/strict";
import test from "node:test";
import { buildVoicePlan, pickVoice, voiceStyle } from "./voiceover";

test("pickVoice n'accepte que les voix neuronales autorisées", () => {
  assert.equal(pickVoice("fr", "fr-FR-HenriNeural"), "fr-FR-HenriNeural");
  assert.equal(pickVoice("fr", "en-US-JennyNeural"), "fr-FR-DeniseNeural");
  assert.equal(pickVoice("fr", "voix-robotique"), "fr-FR-DeniseNeural");
  assert.equal(pickVoice("en", null), "en-US-JennyNeural");
  assert.equal(pickVoice("en", "en-US-AriaNeural"), "en-US-AriaNeural");
});

test("voiceStyle renvoie débit et hauteur expressifs", () => {
  assert.deepEqual(voiceStyle("fr-FR-DeniseNeural"), { rate: "+4%", pitch: "+2Hz" });
  assert.deepEqual(voiceStyle("inconnue"), { rate: "+4%", pitch: "+2Hz" });
});

test("buildVoicePlan utilise edge-tts puis gTTS en repli", () => {
  const plan = buildVoicePlan({ language: "fr", voice: "fr-FR-EloiseNeural" });
  assert.equal(plan.primary.engine, "edge-tts");
  assert.equal(plan.primary.voice, "fr-FR-EloiseNeural");
  assert.equal(plan.primary.rate, "+3%");
  assert.equal(plan.primary.pitch, "+3Hz");
  assert.equal(plan.expressive, true);
  assert.deepEqual(plan.fallbacks, [{ engine: "gtts", language: "fr" }]);

  const noFallback = buildVoicePlan({ language: "en", allowFallback: false });
  assert.equal(noFallback.primary.language, "en");
  assert.deepEqual(noFallback.fallbacks, []);
});
