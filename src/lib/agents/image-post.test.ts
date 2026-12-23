import assert from "node:assert/strict";
import test from "node:test";
import { buildCarouselPrompts, normalizeImageCount } from "./image-post";

test("normalizeImageCount ramène aux valeurs 1, 3, 5, 10", () => {
  assert.equal(normalizeImageCount(1), 1);
  assert.equal(normalizeImageCount(3), 3);
  assert.equal(normalizeImageCount(4), 3);
  assert.equal(normalizeImageCount(5), 5);
  assert.equal(normalizeImageCount(9), 10);
  assert.equal(normalizeImageCount(100), 10);
  assert.equal(normalizeImageCount("abc"), 1);
  assert.equal(normalizeImageCount(undefined), 1);
});

test("buildCarouselPrompts produit exactement le nombre d'images demandé", () => {
  for (const count of [1, 3, 5, 10]) {
    const prompts = buildCarouselPrompts({
      topic: "Le secret oublié",
      style: "cinématographique bleu néon",
      count,
      characterName: "Nova",
      characterColor: "bleu",
      format: "vertical",
    });
    assert.equal(prompts.length, count);
    assert.match(prompts[0], /tall 9:16 vertical social post/);
    assert.match(prompts[0], /Nova:/);
    assert.match(prompts[0], /Le secret oublié/);
    assert.match(prompts[0], count === 1 ? /single image/ : new RegExp(`slide 1 of ${count}`));
    for (const prompt of prompts) {
      assert.match(prompt, /no text, no watermark/);
    }
  }
});

test("buildCarouselPrompts normalise les valeurs hors liste", () => {
  const prompts = buildCarouselPrompts({
    topic: "sujet",
    style: "",
    count: 2,
    characterName: "Nova",
    characterColor: "bleu",
    format: "horizontal",
  });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /wide 16:9 editorial frame/);
});
