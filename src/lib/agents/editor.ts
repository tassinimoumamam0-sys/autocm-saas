/**
 * Agent 7 — Montage Vidéo (Editor Planner).
 * Calcule le plan de montage : scènes calées sur la durée cible exacte,
 * mouvements Ken Burns / zoom alternés, transitions et sous-titres dynamiques.
 * Le rendu FFmpeg est exécuté par scripts/render_video.py avec ce plan.
 */
import type { VideoFormat } from "../constants";

export type Motion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right";
export type Transition = "fade" | "slideleft" | "dissolve";

export interface EditScene {
  index: number;
  startSec: number;
  endSec: number;
  imageIndex: number;
  motion: Motion;
  transition: Transition;
}

export interface EditPlan {
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  transitionSec: number;
  subtitleMaxChars: number;
  scenes: EditScene[];
}

const MOTIONS: Motion[] = ["zoom-in", "zoom-out", "pan-left", "pan-right"];
const TRANSITIONS: Transition[] = ["fade", "slideleft", "dissolve"];

export function subtitleMaxCharsFor(format: VideoFormat | string): number {
  return format === "horizontal" ? 46 : 26;
}

export function buildEditPlan(input: {
  durationSec: number;
  imageCount: number;
  format: VideoFormat | string;
  sceneCount?: number;
}): EditPlan {
  const duration = Math.max(1, Number(input.durationSec) || 1);
  const format = input.format === "horizontal" ? "horizontal" : "vertical";
  const width = format === "horizontal" ? 1920 : 1080;
  const height = format === "horizontal" ? 1080 : 1920;
  const images = Math.max(1, Math.trunc(input.imageCount) || 1);
  // Une scène toutes les ~4,5 s, entre 1 et 12 scènes, jamais plus que d'images ? On cycle les images.
  const maxByDuration = Math.max(1, Math.floor(duration / 2));
  const sceneCount = Math.min(
    12,
    Math.max(1, Math.min(input.sceneCount ?? Math.ceil(duration / 4.5), maxByDuration)),
  );
  const transitionSec = duration >= 12 ? 0.4 : 0.25;
  const scenes: EditScene[] = [];
  const base = duration / sceneCount;
  for (let index = 0; index < sceneCount; index += 1) {
    const startSec = Number((index * base).toFixed(3));
    const endSec =
      index === sceneCount - 1 ? Number(duration.toFixed(3)) : Number(((index + 1) * base).toFixed(3));
    scenes.push({
      index,
      startSec,
      endSec,
      imageIndex: index % images,
      motion: MOTIONS[index % MOTIONS.length],
      transition: TRANSITIONS[index % TRANSITIONS.length],
    });
  }
  return {
    durationSec: Number(duration.toFixed(3)),
    fps: 30,
    width,
    height,
    transitionSec,
    subtitleMaxChars: subtitleMaxCharsFor(format),
    scenes,
  };
}
