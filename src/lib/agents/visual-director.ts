/**
 * Agent 3 — Directeur Artistique (Visual Generator).
 * Remplace Pixabay : génère des images IA cohérentes avec une fiche
 * personnage fixe (« Nova », couleur bleue par défaut). Fournisseur par défaut :
 * Pollinations (gratuit, sans clé). Alternative : Hugging Face (HF_TOKEN).
 */
import type { Platform, VideoFormat } from "../constants";
import { DEFAULT_CHARACTER_COLOR, DEFAULT_CHARACTER_NAME } from "../constants";

export class ImageGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageGenerationError";
  }
}

export function dimensionsForFormat(format: VideoFormat | string): {
  width: number;
  height: number;
} {
  return format === "horizontal"
    ? { width: 1920, height: 1080 }
    : { width: 1080, height: 1920 };
}

/** Fiche personnage fixe : garantit la cohérence de Nova d'une image à l'autre. */
export function buildCharacterSheet(name: string, color: string): string {
  const safeName = name.trim() || DEFAULT_CHARACTER_NAME;
  const safeColor = color.trim().toLowerCase() || DEFAULT_CHARACTER_COLOR;
  return `${safeName}: same recurring animated character in every image, a stylized friendly young storyteller with ${safeColor} glowing eyes, ${safeColor} hoodie, ${safeColor} neon rim light, consistent face proportions and hairstyle, clean 3D animation style`;
}

export function buildVisualPrompt(
  scenePrompt: string,
  options: {
    characterName: string;
    characterColor: string;
    format: VideoFormat | string;
    index?: number;
  },
): string {
  const sheet = buildCharacterSheet(options.characterName, options.characterColor);
  const orientation =
    options.format === "horizontal" ? "wide 16:9 cinematic frame" : "tall 9:16 vertical frame";
  const scene = scenePrompt.replace(/\s+/g, " ").trim().slice(0, 420);
  const indexTag = typeof options.index === "number" ? ` scene ${options.index + 1}.` : "";
  return `${orientation}.${indexTag} ${scene}. Character sheet: ${sheet}. High detail, cinematic lighting, dramatic contrast, no text, no watermark, no logo.`;
}

export function buildImageUrl(
  prompt: string,
  options: { width: number; height: number; seed?: number; model?: string },
): string {
  const params = new URLSearchParams({
    width: String(options.width),
    height: String(options.height),
    seed: String(options.seed ?? 42),
    nologo: "true",
    model: options.model ?? "flux",
  });
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 1500))}?${params.toString()}`;
}

function buildHuggingFaceUrl(prompt: string): string {
  return "https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GeneratedImage {
  bytes: Uint8Array;
  contentType: string;
  provider: string;
  prompt: string;
}

/**
 * Télécharge une image IA en bytes. Réessaie avec plusieurs modèles/URLs.
 * Lève ImageGenerationError si toutes les tentatives échouent.
 */
export async function generateImage(
  prompt: string,
  options: {
    width: number;
    height: number;
    seed?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    provider?: string;
  },
): Promise<GeneratedImage> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const provider = (options.provider ?? process.env.IMAGE_PROVIDER ?? "pollinations")
    .trim()
    .toLowerCase();
  const timeoutMs = options.timeoutMs ?? 90_000;

  if (provider === "huggingface") {
    const token = process.env.HF_TOKEN?.trim();
    if (!token) {
      throw new ImageGenerationError(
        "IMAGE_PROVIDER=huggingface mais HF_TOKEN est manquant.",
      );
    }
    try {
      const response = await fetchImpl(buildHuggingFaceUrl(prompt), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "image/jpeg",
        },
        body: JSON.stringify({
          inputs: prompt,
          parameters: { width: options.width, height: options.height },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length < 1024) throw new Error("image vide");
      return {
        bytes,
        contentType: response.headers.get("content-type") ?? "image/jpeg",
        provider: "huggingface",
        prompt,
      };
    } catch (error) {
      throw new ImageGenerationError(
        `Hugging Face n'a pas généré l'image (${error instanceof Error ? error.message : "erreur inconnue"}).`,
      );
    }
  }

  const models = ["flux", "turbo"];
  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const model = models[attempt % models.length];
    const url = buildImageUrl(prompt, {
      width: options.width,
      height: options.height,
      seed: (options.seed ?? 42) + attempt,
      model,
    });
    try {
      const response = await fetchImpl(url, {
        headers: { "User-Agent": "AutoCM-Visual/1.0", Accept: "image/*" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
      } else {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length >= 1024) {
          return { bytes, contentType: response.headers.get("content-type") ?? "image/jpeg", provider: "pollinations", prompt };
        }
        lastError = "image vide";
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : "erreur réseau";
    }
    if (attempt < 2) await sleep(1500 * (attempt + 1));
  }
  throw new ImageGenerationError(
    `Génération d'image impossible après 3 tentatives (${lastError}).`,
  );
}

/** Génère un jeu d'images IA à partir des prompts visuels. */
export async function generateImageSet(
  prompts: string[],
  options: {
    width: number;
    height: number;
    seedBase?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<GeneratedImage[]> {
  const unique = prompts.length > 0 ? prompts : ["cinematic abstract background"];
  const images: GeneratedImage[] = [];
  for (let index = 0; index < unique.length; index += 1) {
    images.push(
      await generateImage(unique[index], {
        width: options.width,
        height: options.height,
        seed: (options.seedBase ?? 42) + index * 17,
        fetchImpl: options.fetchImpl,
      }),
    );
  }
  return images;
}
