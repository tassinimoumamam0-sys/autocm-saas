/**
 * Agent 5 — Posts Images (Image Post Creator).
 * L'utilisateur fixe lui-même le nombre d'images (1, 3, 5, 10) et le style
 * (champ `niche` + style par défaut). Génère les prompts cohérents avec Nova.
 */
import { DEFAULT_IMAGE_COUNT, IMAGE_POST_COUNTS, type ImagePostCount } from "../constants";
import { buildCharacterSheet } from "./visual-director";

export function normalizeImageCount(value: unknown): ImagePostCount {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_IMAGE_COUNT as ImagePostCount;
  const nearest = IMAGE_POST_COUNTS.reduce((best, candidate) =>
    Math.abs(candidate - numeric) < Math.abs(best - numeric) ? candidate : best,
  );
  return nearest as ImagePostCount;
}

export function buildCarouselPrompts(input: {
  topic: string;
  style: string;
  count: number;
  characterName: string;
  characterColor: string;
  format: string;
}): string[] {
  const count = normalizeImageCount(input.count);
  const sheet = buildCharacterSheet(input.characterName, input.characterColor);
  const aspect =
    input.format === "horizontal" ? "wide 16:9 editorial frame" : "tall 9:16 vertical social post";
  const style = (input.style || "cinématographique néon").slice(0, 80);
  const prompts: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const step = count > 1 ? `slide ${index + 1} of ${count}` : "single image";
    prompts.push(
      `${aspect}, ${step}, visual style: ${style}. Topic: ${input.topic.slice(0, 220)}. Character sheet: ${sheet}. Consistent palette across the series, clean composition, cinematic lighting, no text, no watermark.`,
    );
  }
  return prompts;
}
