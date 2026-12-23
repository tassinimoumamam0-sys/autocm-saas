import assert from "node:assert/strict";
import test from "node:test";
import { buildEditPlan, subtitleMaxCharsFor } from "./editor";

test("buildEditPlan couvre exactement la durée cible", () => {
  for (const duration of [10, 15, 30, 60, 90, 180, 300, 600]) {
    const plan = buildEditPlan({ durationSec: duration, imageCount: 3, format: "vertical" });
    assert.equal(plan.durationSec, duration);
    assert.equal(plan.scenes[0].startSec, 0);
    assert.equal(plan.scenes[plan.scenes.length - 1].endSec, duration);
    assert.ok(plan.scenes.length <= 12);
    for (let index = 1; index < plan.scenes.length; index += 1) {
      assert.equal(plan.scenes[index].startSec, plan.scenes[index - 1].endSec);
    }
  }
});

test("buildEditPlan alterne les mouvements et les transitions", () => {
  const plan = buildEditPlan({ durationSec: 60, imageCount: 1, format: "vertical" });
  assert.equal(plan.fps, 30);
  assert.equal(plan.width, 1080);
  assert.equal(plan.height, 1920);
  assert.equal(plan.scenes[0].motion, "zoom-in");
  assert.equal(plan.scenes[1].motion, "zoom-out");
  assert.equal(plan.scenes[2].motion, "pan-left");
  assert.equal(plan.scenes[3].motion, "pan-right");
  assert.equal(plan.scenes[0].transition, "fade");
  assert.equal(plan.scenes[1].transition, "slideleft");
  assert.equal(plan.scenes[2].transition, "dissolve");
  assert.deepEqual(
    [...new Set(plan.scenes.map((scene) => scene.imageIndex))],
    [0],
  );
});

test("buildEditPlan respecte le format horizontal et le nombre d'images", () => {
  const plan = buildEditPlan({ durationSec: 30, imageCount: 3, format: "horizontal" });
  assert.equal(plan.width, 1920);
  assert.equal(plan.height, 1080);
  assert.equal(plan.subtitleMaxChars, 46);
  assert.equal(subtitleMaxCharsFor("vertical"), 26);
  assert.equal(plan.scenes[0].imageIndex, 0);
  assert.equal(plan.scenes[1].imageIndex, 1);
  assert.equal(plan.scenes[2].imageIndex, 2);
  assert.equal(plan.scenes[3].imageIndex, 0);
});
