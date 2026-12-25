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

export type InferredAvatarGender = 'male' | 'female' | 'neutral';

export interface ProfileGenderAiAssessment {
  malePercent: number;
  femalePercent: number;
  winner: InferredAvatarGender;
  checkedSignals: string[];
  photoMatch: 'match' | 'contrast' | 'non_person' | 'none';
  summary: string;
}

const PROFILE_ASSESSMENT_SCHEMA = {
  type: 'object',
  properties: {
    malePercent: {
      type: 'integer',
      description: 'Likelihood percentage (0-100) that the user is male. malePercent + femalePercent MUST equal 100.',
    },
    femalePercent: {
      type: 'integer',
      description: 'Likelihood percentage (0-100) that the user is female. malePercent + femalePercent MUST equal 100.',
    },
    photoMatch: {
      type: 'string',
      enum: ['match', 'contrast', 'non_person', 'none'],
      description: 'If an image was supplied: "match" if photo aligns with name/bio, "contrast" if photo and name/bio suggest different genders, "non_person" if photo is a logo/object/scenery/meme, or "none" if no photo was supplied.',
    },
    shortReason: {
      type: 'string',
      description: 'One concise plain-English sentence (under 85 chars) summarizing the strongest clue or any photo-vs-name contrast.',
    },
  },
  required: ['malePercent', 'femalePercent', 'photoMatch', 'shortReason'],
};

function detectImageMimeType(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return 'image/gif';
  }
  return 'image/jpeg';
}

/**
 * Multimodal WhatsApp profile assessment using Gemini Interactions API.
 * Checks ALL available signals:
 *  1) Live profile photo (if supplied) — contrasts appearance against name & bio
 *  2) Display / push name & saved contact name
 *  3) Country & dial code naming conventions FIRST
 *  4) Bio / About text (pronouns, roles, phrasing, emojis)
 *  5) Business category & description (if WhatsApp Business)
 * Returns null if GEMINI_API_KEY is missing, times out, or fails.
 */
export async function assessProfileGenderWithAi(params: {
  imageBuffer?: Buffer | null;
  name?: string | null;
  savedName?: string | null;
  country?: string | null;
  dialCode?: string | null;
  about?: string | null;
  businessCategory?: string | null;
  businessDescription?: string | null;
  timeoutMs?: number;
}): Promise<ProfileGenderAiAssessment | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const cleanName = (params.name || '').trim().slice(0, 80);
  const cleanSaved = (params.savedName || '').trim().slice(0, 80);
  const cleanAbout = (params.about || '').trim().slice(0, 180);
  const cleanBizCat = (params.businessCategory || '').trim().slice(0, 80);
  const cleanBizDesc = (params.businessDescription || '').trim().slice(0, 140);
  const hasPhoto = Boolean(params.imageBuffer && params.imageBuffer.length > 0 && params.imageBuffer.length <= 5 * 1024 * 1024);

  const hasSavedDiff = Boolean(cleanSaved && cleanSaved.toLowerCase() !== cleanName.toLowerCase());
  const hasAbout = Boolean(cleanAbout && cleanAbout !== 'Unavailable' && cleanAbout !== '—');
  const hasBiz = Boolean(cleanBizCat || cleanBizDesc);

  const checkedSignals: string[] = [];
  if (hasPhoto) checkedSignals.push('Photo');
  if (cleanName) checkedSignals.push('Name');
  if (hasSavedDiff) checkedSignals.push('Saved Name');
  if (params.country || params.dialCode) {
    checkedSignals.push(
      params.dialCode ? `Dial Code (${params.dialCode})` : `Country (${params.country})`
    );
  }
  if (hasAbout) checkedSignals.push('Bio');
  if (hasBiz) checkedSignals.push('Business');

  if (!hasPhoto && !cleanName && !hasSavedDiff && !hasAbout && !hasBiz) {
    return null;
  }

  const ai = getGeminiClient();
  const timeoutMs = Math.max(2000, Math.min(12_000, params.timeoutMs ?? (hasPhoto ? 8000 : 5000)));
  const promptLines = [
    'Analyze this WhatsApp user profile and estimate malePercent vs femalePercent (integers summing to EXACTLY 100).',
    'Inspect ALL provided signals together:',
    '1. First interpret the country & dial code to apply accurate cultural naming conventions (Nigerian, Ghanaian, Kenyan, South African, Arabic, Indian, Western, etc.).',
    '2. Analyze the display/push name and saved contact name.',
    '3. Read the Bio/About for clues (pronouns, roles, titles, emojis).',
    '4. Consider Business category/description if present (note: small businesses often still belong to an individual).',
    hasPhoto
      ? '5. Inspect the attached profile photo carefully and COMPARE/CONTRAST it against the name & bio! Set photoMatch to "match" (aligned), "contrast" (photo suggests different gender than name/bio — weigh both honestly), or "non_person" (logo/meme/pet/scenery/text).'
      : '5. No profile photo was provided; set photoMatch to "none".',
    'Only return 50 and 50 when clues are truly balanced, pure business/brand with no personal cue, or insufficient.',
    'Keep shortReason concise (under 85 chars, plain English, no percentages or markdown needed).',
    '',
    `Display Name: ${cleanName || 'Unknown'}`,
    hasSavedDiff ? `Saved Contact Name: ${cleanSaved}` : null,
    `Country: ${params.country || 'Unknown'}${params.dialCode ? ` (${params.dialCode})` : ''}`,
    hasAbout ? `About/Bio: ${cleanAbout}` : 'About/Bio: Unavailable',
    cleanBizCat ? `Business Category: ${cleanBizCat}` : null,
    cleanBizDesc ? `Business Description: ${cleanBizDesc}` : null,
  ].filter(Boolean);

  const promptText = promptLines.join('\n');
  const input = hasPhoto && params.imageBuffer
    ? [
        {
          type: 'image' as const,
          mime_type: detectImageMimeType(params.imageBuffer),
          data: params.imageBuffer.toString('base64'),
        },
        {
          type: 'text' as const,
          text: promptText,
        },
      ]
    : promptText;

  const raceTimeout = <T,>(promise: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('profile_ai_timeout')), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await raceTimeout(
        ai.interactions.create({
          model: candidate.model,
          input,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: PROFILE_ASSESSMENT_SCHEMA,
          },
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          store: false,
        })
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as {
        malePercent?: unknown;
        femalePercent?: unknown;
        photoMatch?: string;
        shortReason?: string;
      };
      const mRaw = Number(parsed.malePercent);
      const fRaw = Number(parsed.femalePercent);
      const total =
        Number.isFinite(mRaw) && Number.isFinite(fRaw) && mRaw + fRaw > 0
          ? mRaw + fRaw
          : 0;
      const malePercent =
        total > 0 ? Math.min(100, Math.max(0, Math.round((Math.max(0, mRaw) / total) * 100))) : 50;
      const femalePercent = 100 - malePercent;
      const winner: InferredAvatarGender =
        malePercent > femalePercent ? 'male' : femalePercent > malePercent ? 'female' : 'neutral';
      const photoMatch: ProfileGenderAiAssessment['photoMatch'] =
        parsed.photoMatch === 'match' ||
        parsed.photoMatch === 'contrast' ||
        parsed.photoMatch === 'non_person'
          ? parsed.photoMatch
          : 'none';
      const summary =
        typeof parsed.shortReason === 'string' && parsed.shortReason.trim()
          ? parsed.shortReason.trim().replace(/\s+/g, ' ').slice(0, 95)
          : hasPhoto
          ? 'Assessed photo, name, country & bio.'
          : 'Assessed name, country & bio.';

      return {
        malePercent,
        femalePercent,
        winner,
        checkedSignals,
        photoMatch: hasPhoto ? photoMatch : 'none',
        summary,
      };
    } catch (err) {
      console.warn(
        '[PHANTOM][profile-ai] model failed:',
        candidate.model,
        err instanceof Error ? err.message.slice(0, 160) : 'error'
      );
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        continue;
      }
      return null;
    }
  }

  return null;
}


