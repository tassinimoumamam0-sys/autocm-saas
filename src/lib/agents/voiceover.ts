/**
 * Agent 6 — Voix-Off Naturelle (Voiceover).
 * Interdit les voix robotiques : seules des voix neuronales expressives
 * (edge-tts) sont autorisées, avec repli configurable (gTTS). Le réglage
 * débit/hauteur évite une lecture saccadée.
 */
import { VOICE_OPTIONS, defaultVoiceForLanguage } from "../constants";

export interface VoiceStyle {
  rate: string;
  pitch: string;
}

export interface VoicePlan {
  primary: {
    engine: "edge-tts";
    voice: string;
    language: string;
    rate: string;
    pitch: string;
  };
  fallbacks: { engine: "gtts"; language: string }[];
  expressive: boolean;
}

/** Voix autorisées uniquement (voix neuronales expressives). */
export function pickVoice(language: string, requested?: string | null): string {
  const lang = language === "en" ? "en" : "fr";
  const valid = VOICE_OPTIONS.filter((option) => option.language === lang);
  const found = requested ? valid.find((option) => option.value === requested) : undefined;
  if (found) return found.value;
  const fallback = defaultVoiceForLanguage(lang);
  return valid.some((option) => option.value === fallback)
    ? fallback
    : (valid[0]?.value ?? "fr-FR-DeniseNeural");
}

export function voiceStyle(voice: string): VoiceStyle {
  const option = VOICE_OPTIONS.find((item) => item.value === voice);
  if (!option) return { rate: "+4%", pitch: "+2Hz" };
  return { rate: option.rate, pitch: option.pitch };
}

export function buildVoicePlan(input: {
  language: string;
  voice?: string | null;
  allowFallback?: boolean;
}): VoicePlan {
  const language = input.language === "en" ? "en" : "fr";
  const voice = pickVoice(language, input.voice);
  const style = voiceStyle(voice);
  return {
    primary: {
      engine: "edge-tts",
      voice,
      language,
      rate: style.rate,
      pitch: style.pitch,
    },
    fallbacks:
      input.allowFallback === false
        ? []
        : [{ engine: "gtts", language }],
    expressive: true,
  };
}
