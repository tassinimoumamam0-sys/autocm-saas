import assert from "node:assert/strict";
import test from "node:test";
import {
  ImageGenerationError,
  buildCharacterSheet,
  buildImageUrl,
  buildVisualPrompt,
  dimensionsForFormat,
  generateImage,
} from "./visual-director";

test("buildCharacterSheet reprend nom et couleur", () => {
  const sheet = buildCharacterSheet("Nova", "bleu");
  assert.match(sheet, /^Nova:/);
  assert.match(sheet, /bleu glowing eyes/);
  assert.match(buildCharacterSheet("  ", ""), /Nova:/);
});

test("buildVisualPrompt ajoute l'orientation et la fiche personnage", () => {
  const prompt = buildVisualPrompt("a mysterious library", {
    characterName: "Nova",
    characterColor: "bleu",
    format: "vertical",
    index: 0,
  });
  assert.match(prompt, /tall 9:16 vertical frame/);
  assert.match(prompt, /scene 1/);
  assert.match(prompt, /Character sheet: Nova:/);
  assert.match(prompt, /no watermark/);
  const horizontal = buildVisualPrompt("x", {
    characterName: "Nova",
    characterColor: "rouge",
    format: "horizontal",
  });
  assert.match(horizontal, /wide 16:9 cinematic frame/);
});

test("buildImageUrl construit une URL Pollinations complète", () => {
  const url = buildImageUrl("a blue hoodie character", {
    width: 1080,
    height: 1920,
    seed: 7,
    model: "flux",
  });
  const parsed = new URL(url);
  assert.equal(parsed.hostname, "image.pollinations.ai");
  assert.ok(parsed.pathname.includes(encodeURIComponent("a blue hoodie character")));
  assert.equal(parsed.searchParams.get("width"), "1080");
  assert.equal(parsed.searchParams.get("height"), "1920");
  assert.equal(parsed.searchParams.get("seed"), "7");
  assert.equal(parsed.searchParams.get("nologo"), "true");
  assert.equal(parsed.searchParams.get("model"), "flux");
});

test("dimensionsForFormat renvoie 9:16 ou 16:9", () => {
  assert.deepEqual(dimensionsForFormat("vertical"), { width: 1080, height: 1920 });
  assert.deepEqual(dimensionsForFormat("horizontal"), { width: 1920, height: 1080 });
});

test("generateImage réussit avec un fetch simulé", async () => {
  const bytes = new Uint8Array(4096).fill(7);
  const fetchImpl = (async () =>
    new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } })) as typeof fetch;
  const image = await generateImage("test prompt", {
    width: 768,
    height: 1344,
    seed: 1,
    provider: "pollinations",
    fetchImpl,
    timeoutMs: 1000,
  });
  assert.equal(image.provider, "pollinations");
  assert.equal(image.bytes.length, 4096);
  assert.equal(image.prompt, "test prompt");
});

test("generateImage échoue proprement après 3 tentatives", async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response("erreur", { status: 500 });
  }) as typeof fetch;
  await assert.rejects(
    () =>
      generateImage("test", {
        width: 64,
        height: 64,
        provider: "pollinations",
        fetchImpl,
        timeoutMs: 1000,
      }),
    ImageGenerationError,
  );
  assert.equal(calls, 3);
});

test("generateImage exige HF_TOKEN pour huggingface", async () => {
  const previous = process.env.HF_TOKEN;
  delete process.env.HF_TOKEN;
  try {
    await assert.rejects(
      () => generateImage("test", { width: 64, height: 64, provider: "huggingface" }),
      ImageGenerationError,
    );
  } finally {
    if (previous !== undefined) process.env.HF_TOKEN = previous;
  }
});
