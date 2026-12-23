/**
 * Orchestrateur des 9 agents : Veille → Scénario → Visuels → Miniature → Posts
 * → Voix → Montage → SEO/Distribution → QA. En cas de verdict QA `block`,
 * le contenu est régénéré (2 essais) puis la tâche est bloquée proprement.
 */
import {
  buildCarouselPrompts,
  buildScriptPrompt,
  buildThumbnailPrompt,
  buildVisualPrompt,
  computeTimings,
  describeQa,
  fetchTrendCandidates,
  runQualityChecks,
  SCRIPT_SCHEMA,
  sanitizeHashtagsInDescription,
  sanitizeScriptResponse,
  type TrendCandidate,
} from "./agents";
import { callGeminiJson } from "./gemini";
import type { AgentSettings, JobContent, JobMetadata, QaReport } from "./types";

export class PipelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PipelineError";
  }
}

export interface GenerateContentOptions {
  previousScripts?: string[];
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** Exécute la chaîne complète des agents et retourne le paquet de contenu + QA. */
export async function generateContentPackage(
  settings: AgentSettings,
  options: GenerateContentOptions = {},
): Promise<JobMetadata> {
  let trends: TrendCandidate[] = [];
  try {
    trends = await fetchTrendCandidates({
      niche: settings.niche,
      language: settings.language,
      limit: 4,
      fetchImpl: options.fetchImpl,
    });
  } catch {
    trends = [];
  }

  let bestBlocked: JobMetadata | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const trend = trends[attempt] ?? trends[0] ?? null;
    try {
      const raw = await callGeminiJson<unknown>({
        prompt: buildScriptPrompt(settings, trend ? { title: trend.title, source: trend.source } : null),
        schema: SCRIPT_SCHEMA,
        temperature: attempt === 0 ? 0.85 : 0.7,
        maxOutputTokens: 6144,
      });

      const script = sanitizeScriptResponse(raw, {
        durationSec: settings.targetDurationSec,
        language: settings.language,
        imageCount: settings.imageCount,
        format: settings.format,
      });

      const timed = computeTimings(script.hook, script.segments, settings.targetDurationSec);
      const fallbackScene = script.segments[0]?.visualPrompt ?? script.hook;
      const visualPrompts = timed.map((segment, index) =>
        buildVisualPrompt(segment.visualPrompt || fallbackScene, {
          characterName: settings.characterName,
          characterColor: settings.characterColor,
          format: settings.format,
          index,
        }),
      );
      const segments = timed.map((segment, index) => ({
        ...segment,
        visualPrompt: visualPrompts[index] ?? visualPrompts[0],
      }));
      const description = sanitizeHashtagsInDescription(script.description, 5);
      const voiceoverScript = segments.map((segment) => segment.text).join(" ");
      const imagePostPrompts = buildCarouselPrompts({
        topic: script.title,
        style: script.imageStyle,
        count: settings.imageCount,
        characterName: settings.characterName,
        characterColor: settings.characterColor,
        format: settings.format,
      });
      const thumbnailPrompt = buildThumbnailPrompt({
        topic: script.title,
        thumbnailText: script.thumbnailText,
        characterName: settings.characterName,
        characterColor: settings.characterColor,
        format: settings.format,
      });
      const content: JobContent = {
        hook: script.hook,
        segments,
        visualPrompts,
        thumbnailText: script.thumbnailText,
        thumbnailPrompt,
        imagePostPrompts,
        imageCount: settings.imageCount,
        imageStyle: script.imageStyle,
        trendSource: trend?.title ?? null,
      };

      const qaReport = runQualityChecks({
        title: script.title,
        description,
        tags: script.tags,
        voiceoverScript,
        hook: script.hook,
        segments,
        visualPrompts,
        thumbnailText: script.thumbnailText,
        language: settings.language,
        format: settings.format,
        targetDurationSec: settings.targetDurationSec,
        imageCount: settings.imageCount,
        platforms: settings.platforms,
        previousScripts: options.previousScripts,
      });

      const metadata: JobMetadata = {
        title: script.title,
        description,
        tags: script.tags,
        voiceoverScript,
        pixabaySearchQueries: visualPrompts,
        content,
        qaReport,
      };

      if (qaReport.verdict !== "block") {
        return metadata;
      }
      bestBlocked = metadata;
      lastError = new PipelineError(`Contenu bloqué par le QA : ${describeQa(qaReport)}`);
    } catch (error) {
      lastError = error;
    }
  }

  if (bestBlocked) {
    return bestBlocked;
  }
  if (lastError instanceof Error) {
    throw new PipelineError(lastError.message);
  }
  throw new PipelineError("La génération du contenu a échoué.");
}

export type { QaReport };
