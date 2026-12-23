import assert from "node:assert/strict";
import test from "node:test";
import { describeQa, jaccardSimilarity, runQualityChecks, type QaInput } from "./qa";

function baseInput(overrides: Partial<QaInput> = {}): QaInput {
  return {
    title: "Une histoire captivante",
    description: "Une description claire et utile pour les spectateurs.",
    tags: ["histoire", "secret", "verite"],
    voiceoverScript:
      "Voici une histoire captivante qui vous tient en haleine jusqu'à la toute fin.",
    hook: "Tu ne devineras jamais.",
    segments: [{ text: "Un court segment plein de suspense.", visualPrompt: "scene" }],
    visualPrompts: ["a blue neon scene"],
    thumbnailText: "SECRET REVELE",
    language: "fr",
    format: "vertical",
    targetDurationSec: 30,
    imageCount: 3,
    platforms: ["youtube"],
    technical: {
      durationSec: 30.4,
      audioDurationSec: 30.2,
      videoDurationSec: 30.2,
      subtitleCount: 4,
    },
    previousScripts: [],
    ...overrides,
  };
}

test("runQualityChecks passe un contenu conforme", () => {
  const report = runQualityChecks(baseInput());
  assert.equal(report.verdict, "pass");
  assert.equal(report.issues.length, 0);
  assert.equal(report.score, 100);
  assert.match(describeQa(report), /QA pass/);
});

test("runQualityChecks bloque une durée finale hors cible", () => {
  const report = runQualityChecks(
    baseInput({
      technical: {
        durationSec: 22,
        audioDurationSec: 22,
        videoDurationSec: 22,
        subtitleCount: 3,
      },
    }),
  );
  assert.equal(report.verdict, "block");
  assert.ok(report.issues.some((issue) => issue.code === "QA_DURATION_MISMATCH"));
});

test("runQualityChecks bloque un déséquilibre audio/vidéo", () => {
  const report = runQualityChecks(
    baseInput({
      technical: {
        durationSec: 30,
        audioDurationSec: 30,
        videoDurationSec: 28.5,
        subtitleCount: 4,
      },
    }),
  );
  assert.equal(report.verdict, "block");
  assert.ok(report.issues.some((issue) => issue.code === "QA_AV_DESYNC"));
});

test("runQualityChecks bloque le spam de hashtags", () => {
  const reports = runQualityChecks(
    baseInput({
      description:
        "Texte #un #deux #trois #quatre #cinq #six #sept #huit #neuf #dix #onze #douze",
    }),
  );
  assert.equal(reports.verdict, "block");
  assert.ok(reports.issues.some((issue) => issue.code === "QA_HASHTAG_SPAM"));
});

test("runQualityChecks bloque le contenu réutilisé", () => {
  const input = baseInput();
  const same = `${input.title} ${input.voiceoverScript}`;
  const report = runQualityChecks(baseInput({ previousScripts: [same] }));
  assert.equal(report.verdict, "block");
  assert.ok(report.issues.some((issue) => issue.code === "QA_REUSED_CONTENT"));
  assert.equal(jaccardSimilarity(same, same), 1);
});

test("runQualityChecks bloque les promesses trompeuses et la durée Facebook", () => {
  const misleading = runQualityChecks(
    baseInput({ description: "Un revenu garanti pour tous dès demain." }),
  );
  assert.equal(misleading.verdict, "block");
  assert.ok(misleading.issues.some((issue) => issue.code === "QA_MISLEADING_CLAIM"));

  const facebook = runQualityChecks(
    baseInput({
      targetDurationSec: 120,
      platforms: ["youtube", "facebook"],
      technical: { durationSec: 120, subtitleCount: 5 },
    }),
  );
  assert.equal(facebook.verdict, "block");
  assert.ok(facebook.issues.some((issue) => issue.code === "QA_FACEBOOK_DURATION"));
});

test("runQualityChecks produit un verdict draft sur avertissement", () => {
  const report = runQualityChecks(
    baseInput({ description: "Une histoire inspirée par Disney et ses personnages." }),
  );
  assert.equal(report.verdict, "draft");
  assert.ok(report.issues.some((issue) => issue.code === "QA_TRADEMARK"));
  assert.ok(report.score < 100 && report.score > 0);
});

test("runQualityChecks bloque sans sous-titres ni prompts visuels", () => {
  const report = runQualityChecks(
    baseInput({
      visualPrompts: [],
      technical: {
        durationSec: 30,
        audioDurationSec: 30,
        videoDurationSec: 30,
        subtitleCount: 0,
      },
    }),
  );
  assert.equal(report.verdict, "block");
  const codes = report.issues.map((issue) => issue.code);
  assert.ok(codes.includes("QA_SUBTITLE_MISSING"));
  assert.ok(codes.includes("QA_VISUALS_MISSING"));
});
