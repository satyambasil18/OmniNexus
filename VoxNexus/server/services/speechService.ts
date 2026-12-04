import { Type } from '@google/genai';
import { detectLanguageFromText } from '../config/languages.ts';
import { generateJson } from './gemini.ts';

/**
 * Voice dictation for forms and admin voice commands.
 * The browser records a short clip; Gemini transcribes it, detects the language and (for forms)
 * tidies the text into a clear problem description without inventing facts.
 */
export interface TranscriptResult {
  transcript: string;
  language: string;
  cleaned: string;
  english_summary: string;
}

const SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: { type: Type.STRING },
    language: { type: Type.STRING },
    cleaned: { type: Type.STRING },
    english_summary: { type: Type.STRING },
  },
  required: ['transcript', 'language', 'cleaned', 'english_summary'],
};

export async function transcribeAudio(input: { dataUrl: string; purpose: 'FORM_DESCRIPTION' | 'ADMIN_COMMAND' | 'NOTE'; languageHint?: string }) {
  const m = /^data:(audio\/[a-zA-Z0-9.+-]+)(;codecs=[^;]+)?;base64,(.+)$/s.exec(input.dataUrl);
  if (!m) return { ok: false as const, error: 'Audio must be a base64 data URL.' };
  if (m[3].length > 9_000_000) return { ok: false as const, error: 'Recording too long. Keep it under 60 seconds.' };
  const task =
    input.purpose === 'FORM_DESCRIPTION'
      ? 'Transcribe exactly, then write "cleaned": the same problem description as clear, complete sentences in the SAME language the person spoke (keep brand, model numbers, error codes, dates exactly). Do not add facts.'
      : input.purpose === 'ADMIN_COMMAND'
        ? 'Transcribe exactly. "cleaned" = the command in plain English (e.g. "mark ticket TKT-1012 as resolved"). Keep ticket IDs exactly as spoken, normalising spoken digits (e.g. "T K T one zero one two" -> TKT-1012).'
        : 'Transcribe exactly and write "cleaned" as a tidy note in the same language.';
  const res = await generateJson<TranscriptResult>({
    prompt: [{ role: 'user', parts: [{ text: `${task}\n"language" = the spoken language name in English (e.g. Hindi, Hinglish, Tamil, English). "english_summary" = one-line English summary. ${input.languageHint && input.languageHint !== 'Auto' ? `The speaker usually uses ${input.languageHint}.` : ''}` }, { inlineData: { mimeType: m[1], data: m[3] } }] }],
    schema: SCHEMA,
    temperature: 0.1,
    timeoutMs: 20000,
  });
  if (!res.ok || !res.data) return { ok: false as const, error: res.error?.includes('not configured') ? 'Server transcription needs a Gemini API key; using browser speech recognition instead.' : 'Could not transcribe the recording. Please try again.' };
  const d = res.data;
  return { ok: true as const, result: { ...d, language: d.language || detectLanguageFromText(d.transcript) }, latencyMs: res.latencyMs, model: res.model };
}
