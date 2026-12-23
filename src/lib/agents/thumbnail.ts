/**
 * Agent 4 — Miniature / Thumbnail Designer.
 * Garantit un texte très court et lisible, un prompt à fort CTR et un contrôle
 * de contraste avant publication. La miniature est composée dans le workflow
 * (image IA + texte incrusté) puis envoyée à YouTube.
 */

export const MAX_THUMBNAIL_WORDS = 4;
export const MAX_THUMBNAIL_CHARS = 28;

export function sanitizeThumbnailText(text: string): string {
  const cleaned = text
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\p{L}\p{N}\s'’!?-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  if (!cleaned) return "À VOIR ABSOLUMENT";
  const words = cleaned.split(" ").filter(Boolean).slice(0, MAX_THUMBNAIL_WORDS);
  let result = words.join(" ");
  if (result.length > MAX_THUMBNAIL_CHARS) {
    result = result.slice(0, MAX_THUMBNAIL_CHARS).trim();
  }
  return result;
}

export function validateThumbnailText(text: string): {
  ok: boolean;
  reason?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: "Texte de miniature vide." };
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > MAX_THUMBNAIL_WORDS) {
    return { ok: false, reason: "Texte de miniature trop long (4 mots maximum)." };
  }
  if (trimmed.length > MAX_THUMBNAIL_CHARS) {
    return { ok: false, reason: "Texte de miniature trop long (28 caractères maximum)." };
  }
  return { ok: true };
}

export function buildThumbnailPrompt(input: {
  topic: string;
  thumbnailText: string;
  characterName: string;
  characterColor: string;
  format: string;
}): string {
  const aspect =
    input.format === "horizontal" ? "16:9 YouTube thumbnail" : "9:16 vertical thumbnail";
  const color = input.characterColor.toLowerCase();
  return `${aspect}, ultra high contrast, saturated colors, dramatic close-up of ${input.characterName} with shocked expressive face, ${color} neon lighting, big bold empty area in the lower third for the text "${input.thumbnailText}", dark vignette background, sharp focus, click-worthy composition, no text rendered in image, no watermark`.slice(
    0,
    600,
  );
}

/* ----------------------------- Contraste ------------------------------- */

function hexToRgb(hex: string): [number, number, number] | null {
  const cleaned = hex.replace("#", "").trim();
  const full = cleaned.length === 3 ? cleaned.split("").map((c) => c + c).join("") : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function channelLuminance(value: number): number {
  const ratio = value / 255;
  return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return (
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2])
  );
}

/** Ratio de contraste WCAG entre deux couleurs hexadécimales. */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function isContrastReadable(
  foreground: string,
  background: string,
  minRatio = 4.5,
): boolean {
  return contrastRatio(foreground, background) >= minRatio;
}
