import { GoogleGenAI } from '@google/genai';
import { PHANTOM_BRAND } from '../src/utils/branding.ts';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set it in Settings > Secrets to enable .ai and .read.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export interface FastModelCandidate {
  model: string;
  thinkingLevel?: 'minimal' | 'low';
}

/**
 * Fast, free-tier model fallback chain ordered by lowest latency.
 * - gemini-3.5-flash-lite: default minimal latency, fastest responder.
 * - gemini-helium: minimal thinking level (avoids default slow high reasoning).
 * - gemini-4-hydrogen: low thinking level (minimal is unsupported on hydrogen).
 */
export const FAST_CHAT_MODELS: readonly FastModelCandidate[] = [
  { model: 'gemini-3.5-flash-lite' },
  { model: 'gemini-helium', thinkingLevel: 'minimal' },
  { model: 'gemini-4-hydrogen', thinkingLevel: 'low' },
];

export function buildFastGenerationConfig(
  candidate: FastModelCandidate
): { thinking_level: 'minimal' | 'low' } | undefined {
  return candidate.thinkingLevel ? { thinking_level: candidate.thinkingLevel } : undefined;
}

export function isAuthOrKeyError(err: unknown): boolean {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : NaN;
  if (status === 401 || status === 403) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /GEMINI_API_KEY|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|invalid api key/i.test(
    msg
  );
}

export function isTransientModelError(err: unknown): boolean {
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : NaN;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|spikes in demand|temporarily|timeout|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
    msg
  );
}

/**
 * True when switching to the next free-tier model in FAST_CHAT_MODELS can recover
 * (transient load/rate spikes, model not found on an older key, or unsupported param/stream).
 * Never hides missing/invalid API keys.
 */
export function isFallbackableModelError(err: unknown): boolean {
  if (isAuthOrKeyError(err)) return false;
  if (isTransientModelError(err)) return true;
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : NaN;
  if (status === 400 || status === 404) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /NOT_FOUND|model.*not found|not supported|INVALID_ARGUMENT|unsupported|unknown model|thinking_level|stream/i.test(
    msg
  );
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /429|RESOURCE_EXHAUSTED|quota|rate limit|too many requests/i.test(msg);
}

export async function runAiAssistant(params: {
  prompt: string;
  quotedText?: string | null;
  imageBase64?: string | null;
  imageMimeType?: string | null;
}): Promise<string> {
  const ai = getGeminiClient();
  const promptText = params.prompt.trim();
  const contextText = params.quotedText?.trim();
  const fullText = contextText
    ? `Quoted message:\n"""\n${contextText}\n"""\n\nRequest: ${promptText || 'Summarize and explain this.'}`
    : promptText || 'Say hello briefly.';

  const input =
    params.imageBase64 && params.imageMimeType
      ? [
          {
            type: 'image' as const,
            mime_type: params.imageMimeType,
            data: params.imageBase64,
          },
          {
            type: 'text' as const,
            text: fullText,
          },
        ]
      : fullText;

  let lastErr: unknown;
  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await ai.interactions.create({
        model: candidate.model,
        input,
        system_instruction: PHANTOM_BRAND.aiPersonaPrompt,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      });

      const text = interaction.output_text?.trim();
      if (text) return text;
      lastErr = new Error('AI returned an empty response. Please try again.');
    } catch (err) {
      lastErr = err;
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        console.warn('[PHANTOM][ai] fallback from', candidate.model, err instanceof Error ? err.message.slice(0, 140) : 'error');
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('AI returned an empty response. Please try again.');
}

export async function runImageOcr(params: {
  imageBase64: string;
  imageMimeType: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const input = [
    {
      type: 'image' as const,
      mime_type: params.imageMimeType,
      data: params.imageBase64,
    },
    {
      type: 'text' as const,
      text: 'Extract ALL visible text from this image verbatim. Preserve line breaks and structure. Do not add commentary, headers, or explanations. If there is no readable text, reply exactly: NO_TEXT_FOUND',
    },
  ];

  let lastErr: unknown;
  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await ai.interactions.create({
        model: candidate.model,
        input,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      });

      const text = interaction.output_text?.trim();
      if (!text) {
        lastErr = new Error('OCR returned no output. Please try a clearer image.');
        continue;
      }
      if (text === 'NO_TEXT_FOUND') {
        return 'No readable text found in that image.';
      }
      return text;
    } catch (err) {
      lastErr = err;
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        console.warn('[PHANTOM][ocr] fallback from', candidate.model, err instanceof Error ? err.message.slice(0, 140) : 'error');
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('OCR returned no output. Please try a clearer image.');
}
