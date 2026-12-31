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

/**
 * Smarter reasoning model chain dedicated to .profile/.profilereport & .groupinfo/.groupreport.
 * Prioritizes deeper cultural name analysis, photo-vs-name inspection, and sharper synthesis
 * while falling back cleanly to gemini-3.5-flash-lite if needed.
 * Note: gemini-4-hydrogen rejects 'minimal', so both primary models use 'low'.
 */
export const DEEP_REPORT_MODELS: readonly FastModelCandidate[] = [
  { model: 'gemini-helium', thinkingLevel: 'low' },
  { model: 'gemini-4-hydrogen', thinkingLevel: 'low' },
  { model: 'gemini-3.5-flash-lite' },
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
  confidence: 'High' | 'Medium' | 'Low';
  checkedSignals: string[];
  photoMatch: 'match' | 'contrast' | 'non_person' | 'none';
  summary: string;
  personaHint: string | null;
  likelyLocation: string | null;
  locationConfidence: 'High' | 'Medium' | 'Low';
  locationBasis: string | null;
  deepSummary: string | null;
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
    confidence: {
      type: 'string',
      enum: ['High', 'Medium', 'Low'],
      description: 'Confidence in the gender estimate based on photo clarity, name, dial code, and bio clues.',
    },
    photoMatch: {
      type: 'string',
      enum: ['match', 'contrast', 'non_person', 'none'],
      description: 'If an image was supplied: "match" if photo aligns with name/bio, "contrast" if photo and name/bio suggest different genders, "non_person" if photo is a logo/object/scenery/meme, or "none" if no photo was supplied.',
    },
    personaHint: {
      type: 'string',
      description: 'Short role/vibe label (max 30 chars), e.g. "Student / Academic", "Vendor / Business", "Tech / Creator", "Everyday User".',
    },
    likelyLocation: {
      type: 'string',
      description: 'Direct city/state/area (e.g. "Matogun, Ogun State", "Abeokuta, Ogun State", "Ibadan, Oyo State", "Lekki, Lagos") when supported by Business address, shared pin, bio, mutual groups, chats, or photo landmark. Otherwise return the country name directly (e.g. "Nigeria") or "Unknown". Do NOT append "(country only)" and NEVER invent streets, GPS, or IP details.',
    },
    locationConfidence: {
      type: 'string',
      enum: ['High', 'Medium', 'Low'],
      description: 'High for Business address / shared pin / multi-source match; Medium for bio or mutual group clue; Low for country-level or weak mention.',
    },
    locationBasis: {
      type: 'string',
      description: 'Concise source label (max 50 chars), e.g. "Shared map pin", "Business address", "Bio & mutual groups", or "+234 region".',
    },
    shortReason: {
      type: 'string',
      description: 'One direct, crisp sentence (under 80 chars) without mentioning "AI", "estimate", or "WhatsApp limitations".',
    },
    deepSummary: {
      type: 'string',
      description: '2-3 crisp, direct sentences (max 300 chars) summarizing identity, role/vibe, region, and photo alignment. Never mention "AI", "bot", "porting", "GPS", "cell tower", or platform limitations.',
    },
  },
  required: [
    'malePercent',
    'femalePercent',
    'confidence',
    'photoMatch',
    'personaHint',
    'likelyLocation',
    'locationConfidence',
    'locationBasis',
    'shortReason',
    'deepSummary',
  ],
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
  carrierName?: string | null;
  about?: string | null;
  businessCategory?: string | null;
  businessDescription?: string | null;
  businessAddress?: string | null;
  businessWebsite?: string | null;
  mutualGroupNames?: string[];
  sharedPinDetails?: string[];
  chatSnippets?: string[];
  localLocationHint?: string | null;
  localLocationBasis?: string | null;
  personaHint?: string | null;
  activityStyle?: string | null;
  isFullReport?: boolean;
  timeoutMs?: number;
}): Promise<ProfileGenderAiAssessment | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const cleanName = (params.name || '').trim().slice(0, 80);
  const cleanSaved = (params.savedName || '').trim().slice(0, 80);
  const cleanAbout = (params.about || '').trim().slice(0, 240);
  const cleanBizCat = (params.businessCategory || '').trim().slice(0, 80);
  const cleanBizDesc = (params.businessDescription || '').trim().slice(0, 200);
  const cleanBizAddr = (params.businessAddress || '').trim().slice(0, 120);
  const cleanBizWeb = (params.businessWebsite || '').trim().slice(0, 80);
  const cleanPins = (params.sharedPinDetails || [])
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 6);
  const hasPhoto = Boolean(params.imageBuffer && params.imageBuffer.length > 0 && params.imageBuffer.length <= 5 * 1024 * 1024);

  const hasSavedDiff = Boolean(cleanSaved && cleanSaved.toLowerCase() !== cleanName.toLowerCase());
  const hasAbout = Boolean(cleanAbout && cleanAbout !== 'Unavailable' && cleanAbout !== '—');
  const hasBiz = Boolean(cleanBizCat || cleanBizDesc || cleanBizAddr || cleanBizWeb);
  const hasGroups = Boolean(params.mutualGroupNames && params.mutualGroupNames.length > 0);
  const hasPins = cleanPins.length > 0;
  const hasChats = Boolean(params.chatSnippets && params.chatSnippets.length > 0);

  const checkedSignals: string[] = [];
  if (hasPhoto) checkedSignals.push('Photo');
  if (cleanName) checkedSignals.push('Name');
  if (hasSavedDiff) checkedSignals.push('Saved Name');
  if (params.country || params.dialCode) {
    checkedSignals.push(
      params.dialCode ? `Dial Code (${params.dialCode})` : `Country (${params.country})`
    );
  }
  if (params.carrierName) checkedSignals.push('Carrier Prefix');
  if (hasAbout) checkedSignals.push('Bio');
  if (hasBiz) checkedSignals.push('Business');
  if (hasPins) checkedSignals.push('Shared Pin');
  if (hasGroups) checkedSignals.push('Mutual Groups');
  if (hasChats) checkedSignals.push('Recent Chats');

  if (!hasPhoto && !cleanName && !hasSavedDiff && !hasAbout && !hasBiz && !hasPins && !hasGroups && !hasChats) {
    return null;
  }

  const ai = getGeminiClient();
  const defaultTimeout = params.isFullReport ? (hasPhoto ? 13_500 : 10_500) : hasPhoto ? 12_000 : 9_500;
  const timeoutMs = Math.max(3000, Math.min(16_000, params.timeoutMs ?? defaultTimeout));
  const promptLines = [
    'You are a sharp, observant profile analyst for WhatsApp. Reason carefully across EVERY signal and return a crisp, insightful, strictly grounded JSON assessment.',
    '1. GENDER REASONING (malePercent + femalePercent MUST be integers summing EXACTLY to 100):',
    '   - First anchor on the phone country/dial code and cultural naming conventions (e.g., Yoruba/Igbo/Hausa/Nigerian, Ghanaian, Kenyan, Arabic, South Asian, Western, plus diminutives, nicknames, and titles like Bro, Sis, Engr, Alhaji, Hajia, Chief, Mrs, Mr, Dr, Prince, Princess, Queen, King, Babalola, Chidi, Tunde, Amina, etc.).',
    '   - Watch for genuinely unisex names (e.g., Damilola, Ayomide, Oluwaseun, Chika, Temitope, Blessing, Jordan, Taylor) — use bio wording, emojis, pronouns, group names, chat tone, AND the photo to break the tie decisively.',
    '   - Do NOT lazily output 50/50 when real clues exist! If name + photo clearly agree, confidently return 85-98%. Only return 50/50 when it is a pure faceless brand/store OR signals truly conflict/are missing.',
    hasPhoto
      ? '2. PHOTO INSPECTION: Carefully examine the attached profile photo. State clearly in shortReason/deepSummary whether it shows a man, woman, couple, group, logo, flyer, cartoon, meme, or scenery, AND explicitly compare/contrast it with the name and bio (match / contrast / non_person). Also check for any unmistakable city/campus/business sign or landmark.'
      : '2. No profile photo was provided; set photoMatch to "none".',
    '3. LOCATION (CITY / STATE / AREA):',
    '   - Extract the cleanest direct place label from: (a) Shared map pin, (b) Business address, (c) Bio/website mentions, (d) Mutual group names, (e) Recent chat snippets, (f) Visible photo landmarks.',
    '   - Format directly, e.g. "Matogun, Ogun State", "Abeokuta, Ogun State", "Ibadan, Oyo State", "Lekki, Lagos". If only country is available, return "<Country>" cleanly (never "(country only)").',
    '   - Stay strictly grounded: NEVER invent streets, IP addresses, GPS coordinates, or cell-tower signals, and NEVER write disclaimers explaining what WhatsApp does or does not share.',
    '4. STYLE: Return crisp, authoritative, direct copy. Never mention "AI", "language model", "porting", "estimate mode", or defensive notes.',
    '',
    `Display Name: ${cleanName || 'Unknown'}`,
    hasSavedDiff ? `Saved Contact Name: ${cleanSaved}` : null,
    `Country: ${params.country || 'Unknown'}${params.dialCode ? ` (${params.dialCode})` : ''}`,
    params.carrierName ? `Network: ${params.carrierName}` : null,
    hasAbout ? `About/Bio: ${cleanAbout}` : 'About/Bio: Unavailable',
    cleanBizCat ? `Business Category: ${cleanBizCat}` : null,
    cleanBizDesc ? `Business Description: ${cleanBizDesc}` : null,
    cleanBizAddr ? `Public Business Address: ${cleanBizAddr}` : null,
    cleanBizWeb ? `Business Website: ${cleanBizWeb}` : null,
    hasPins ? `Shared WhatsApp Map Pins in Chat: ${cleanPins.join(' | ')}` : null,
    params.personaHint ? `Local Persona Baseline: ${params.personaHint}` : null,
    params.localLocationHint ? `Local Location Clue: ${params.localLocationHint} (${params.localLocationBasis || 'clue'})` : null,
    hasGroups ? `Mutual Group Names: ${(params.mutualGroupNames || []).slice(0, 15).join(' | ')}` : null,
    params.activityStyle ? `Recent Chat Style: ${params.activityStyle}` : null,
    hasChats
      ? `Recent Messages by User (${(params.chatSnippets || []).length} samples):\n${(params.chatSnippets || [])
          .slice(0, 35)
          .map((s) => `- ${s.slice(0, 100)}`)
          .join('\n')}`
      : null,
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

  for (let i = 0; i < DEEP_REPORT_MODELS.length; i += 1) {
    const candidate = DEEP_REPORT_MODELS[i];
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
        confidence?: string;
        photoMatch?: string;
        personaHint?: string;
        likelyLocation?: string;
        locationConfidence?: string;
        locationBasis?: string;
        shortReason?: string;
        deepSummary?: string;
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
      const confidence: 'High' | 'Medium' | 'Low' =
        parsed.confidence === 'High' || parsed.confidence === 'Medium' || parsed.confidence === 'Low'
          ? parsed.confidence
          : hasPhoto && cleanName
          ? 'Medium'
          : 'Low';
      const locationConfidence: 'High' | 'Medium' | 'Low' =
        parsed.locationConfidence === 'High' ||
        parsed.locationConfidence === 'Medium' ||
        parsed.locationConfidence === 'Low'
          ? parsed.locationConfidence
          : 'Low';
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
        confidence,
        checkedSignals,
        photoMatch: hasPhoto ? photoMatch : 'none',
        summary,
        personaHint: parsed.personaHint?.trim().slice(0, 34) || params.personaHint || null,
        likelyLocation: parsed.likelyLocation?.trim().slice(0, 56) || params.localLocationHint || null,
        locationConfidence,
        locationBasis: parsed.locationBasis?.trim().slice(0, 75) || params.localLocationBasis || null,
        deepSummary: parsed.deepSummary?.trim().replace(/\s+/g, ' ').slice(0, 340) || summary,
      };
    } catch (err) {
      console.warn(
        '[PHANTOM][profile-ai] model failed:',
        candidate.model,
        err instanceof Error ? err.message.slice(0, 160) : 'error'
      );
      if (i < DEEP_REPORT_MODELS.length - 1 && isFallbackableModelError(err)) {
        continue;
      }
      console.warn('[PHANTOM][profile-ai] falling back to local profile estimate.');
      return null;
    }
  }

  return null;
}

export interface GroupReportAiResult {
  category: string;
  purpose: string;
  audienceLabel: string;
  malePercent: number;
  femalePercent: number;
  confidence: 'High' | 'Medium' | 'Low';
  photoMatch: 'match' | 'contrast' | 'non_person' | 'none';
  photoNote: string | null;
  activityStyle: string;
  languageRegionHint: string | null;
  topics: string[];
  extractedRules: string[];
  safetyNote: string | null;
  reportSummary: string;
  deepSummary: string;
  recommendation: string | null;
  checkedSignals: string[];
}

const GROUP_REPORT_SCHEMA = {
  type: 'object',
  properties: {
    category: {
      type: 'string',
      description: 'Short group vibe/purpose label, e.g. "Academic & Study", "Fun & Banter", "Tech & Dev", "Business & Sales", "Faith & Fellowship", "Sports", "Community & Updates".',
    },
    purpose: {
      type: 'string',
      description: 'Short clear phrase (max 80 chars) describing what the group is for based on name, bio, photo, and chats.',
    },
    audienceLabel: {
      type: 'string',
      description: 'Short gender mix label, e.g. "Mainly male", "Mainly female", "Mixed (mostly boys)", "Mixed (mostly girls)", "Balanced mix".',
    },
    malePercent: {
      type: 'integer',
      description: 'Estimated percentage (0-100) of male members. malePercent + femalePercent MUST equal 100.',
    },
    femalePercent: {
      type: 'integer',
      description: 'Estimated percentage (0-100) of female members. malePercent + femalePercent MUST equal 100.',
    },
    confidence: {
      type: 'string',
      enum: ['High', 'Medium', 'Low'],
      description: 'Confidence in the gender estimate based on named members count, country clues, bio wording, and photo.',
    },
    photoMatch: {
      type: 'string',
      enum: ['match', 'contrast', 'non_person', 'none'],
      description: 'match if the group photo matches the name/theme, contrast if it clashes, non_person if it is a logo/flyer/abstract/meme graphic, none if no photo provided.',
    },
    photoNote: {
      type: 'string',
      description: '1 short sentence (max 110 chars) describing what the group photo shows and how it fits the name/description.',
    },
    activityStyle: {
      type: 'string',
      description: 'Short label for what members mostly do, e.g. "Chat & stickers", "Media & updates", "Academic Q&A", "Voice & banter", "Broadcast notices".',
    },
    languageRegionHint: {
      type: 'string',
      description: 'Short regional/language vibe, e.g. "Mostly Nigeria · English / Pidgin" or "Global · English".',
    },
    topics: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 4 short recurring topic words/phrases from the bio and recent messages.',
    },
    extractedRules: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 5 concise rules explicitly written in the description (e.g. "No links", "No promo", "Females only"). Empty array if none.',
    },
    safetyNote: {
      type: 'string',
      description: '1 crisp sentence (max 115 chars) assessing trust/promo/moderation posture (no exaggerated claims).',
    },
    reportSummary: {
      type: 'string',
      description: 'Crisp 1-sentence photo-card summary (max 125 chars) highlighting audience, vibe, and key pattern.',
    },
    deepSummary: {
      type: 'string',
      description: '2-3 natural, precise sentences (max 340 chars) explaining what the group profile, photo, member mix, settings, and recent chats reveal — especially detailed when chats are scarce.',
    },
    recommendation: {
      type: 'string',
      description: '1 short practical takeaway (max 120 chars) for someone joining or moderating this group.',
    },
  },
  required: [
    'category',
    'purpose',
    'audienceLabel',
    'malePercent',
    'femalePercent',
    'confidence',
    'photoMatch',
    'activityStyle',
    'reportSummary',
    'deepSummary',
  ],
};

/**
 * Multimodal Gemini AI Group Report generator.
 * Combines group photo, subject, description + rules, freshness, settings/strictness,
 * community status, member countries, sample names + baseline gender tally & confidence,
 * real message stats, peak hours, energy, link share, top keywords, and chat snippets.
 */
export async function assessGroupReportWithAi(params: {
  imageBuffer?: Buffer | null;
  subject: string;
  desc?: string | null;
  totalMembers: number;
  adminCount: number;
  age?: string | null;
  nameUpdatedLabel?: string | null;
  descUpdatedLabel?: string | null;
  strictnessLabel?: string | null;
  moderationRatioLabel?: string | null;
  communityLabel?: string | null;
  formerAdminsCount?: number;
  hasPhantomShields?: boolean;
  maleCount: number;
  femaleCount: number;
  namedMembersCount: number;
  confidenceBaseline?: 'High' | 'Medium' | 'Low';
  sampleMemberNames: string[];
  topCountriesText?: string | null;
  languageRegionHint?: string | null;
  extractedRules?: string[];
  activitySummary?: string | null;
  energyLabel?: string | null;
  peakWindow?: string | null;
  activeSenders?: number;
  totalRecentMessages?: number;
  linkSharePercent?: number;
  topKeywords?: string[];
  sampleSnippets: string[];
  isFullReport?: boolean;
  timeoutMs?: number;
}): Promise<GroupReportAiResult | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const hasPhoto = Boolean(
    params.imageBuffer && params.imageBuffer.length > 0 && params.imageBuffer.length <= 5 * 1024 * 1024
  );
  const checkedSignals: string[] = [];
  if (hasPhoto) checkedSignals.push('Photo');
  checkedSignals.push('Name');
  if (params.desc?.trim()) checkedSignals.push('Bio');
  checkedSignals.push(
    params.namedMembersCount > 0 ? `${params.namedMembersCount} Names` : 'Members'
  );
  if (params.topCountriesText) checkedSignals.push('Countries');
  if (params.totalRecentMessages && params.totalRecentMessages > 0) {
    checkedSignals.push(`${params.totalRecentMessages} Chats`);
  }

  const ai = getGeminiClient();
  const defaultTimeout = params.isFullReport
    ? hasPhoto
      ? 13_500
      : 10_500
    : hasPhoto
    ? 12_000
    : 9_500;
  const timeoutMs = Math.max(3000, Math.min(16_000, params.timeoutMs ?? defaultTimeout));

  const profileOnly = !params.totalRecentMessages || params.totalRecentMessages < 3;
  const promptLines = [
    'You are a sharp WhatsApp community analyst. Synthesize every signal carefully and return a direct, specific, strictly grounded JSON Group Report (avoid generic vague sentences).',
    profileOnly
      ? 'Use the group name, description, rules, photo, settings/strictness, freshness, community link, member countries, and sample member names to deliver a clear profile-based report.'
      : 'Combine the group profile (name, bio, rules, photo, settings, freshness) with real message statistics and snippets to explain who runs this group, what actually happens in it, and its real vibe.',
    'GENDER ESTIMATION (malePercent + femalePercent MUST sum EXACTLY to 100):',
    '  - Weigh cultural naming conventions using the member countries (e.g. Nigerian Yoruba/Igbo/Hausa names, Ghanaian, Kenyan, Arabic, Western), the local tally, bio cues (e.g. "ladies only", "sisters", "bros", "boys", "gents", "co-ed"), AND the group photo.',
    '  - Do NOT default to 50/50 when sample names or bio clearly lean one direction. Give honest confidence (High/Medium/Low).',
    'PHOTO CHECK: If a photo is attached, describe concretely what it shows (faces, flyers, campus badge, logo, meme, religious/sports graphic) and compare/contrast it with the group name and bio.',
    'TONE & VALUE: Write directly as the system itself — NEVER mention "AI", "bot", "language model", "estimate mode", or apologetic disclaimers. Mention exact recurring topics, peak hours/energy, rules, moderation ratio, language/region, link risk/safety, and one practical recommendation. Never invent facts not backed by inputs.',
    '',
    `Group Name: ${params.subject || 'Unknown'}${params.nameUpdatedLabel ? ` (updated ${params.nameUpdatedLabel})` : ''}`,
    params.desc?.trim()
      ? `Description${params.descUpdatedLabel ? ` (updated ${params.descUpdatedLabel})` : ''}: ${params.desc.trim().slice(0, 600)}`
      : 'Description: None',
    `Size: ${params.totalMembers} members (${params.adminCount} admins)${params.age ? ` · Age: ${params.age}` : ''}`,
    params.moderationRatioLabel ? `Admin Ratio: ${params.moderationRatioLabel}` : null,
    typeof params.formerAdminsCount === 'number' && params.formerAdminsCount > 0
      ? `Former Admins Tracked: ${params.formerAdminsCount}`
      : null,
    params.strictnessLabel ? `Group Settings/Strictness: ${params.strictnessLabel}` : null,
    params.communityLabel ? `Community Link: ${params.communityLabel}` : null,
    params.hasPhantomShields ? 'Active Bot Moderation: PHANTOM anti-link/spam shields enabled' : null,
    params.extractedRules && params.extractedRules.length > 0
      ? `Pre-detected Bio Rules: ${params.extractedRules.join(', ')}`
      : null,
    params.topCountriesText ? `Top Member Countries: ${params.topCountriesText}` : null,
    params.languageRegionHint ? `Regional/Language Hint: ${params.languageRegionHint}` : null,
    `Local Name Gender Tally (${params.namedMembersCount} named members, baseline confidence ${params.confidenceBaseline || 'Low'}): ${params.maleCount} likely male, ${params.femaleCount} likely female`,
    params.sampleMemberNames.length > 0
      ? `Sample Member Names: ${params.sampleMemberNames.slice(0, 45).join(', ')}`
      : null,
    params.activitySummary
      ? `Recent Activity Breakdown: ${params.activitySummary}`
      : 'Recent Activity Breakdown: None cached yet',
    params.energyLabel ? `Activity Energy: ${params.energyLabel}${params.activeSenders ? ` (${params.activeSenders} active senders)` : ''}` : null,
    params.peakWindow ? `Peak Active Window: ${params.peakWindow}` : null,
    typeof params.linkSharePercent === 'number' && params.totalRecentMessages
      ? `Link Share: ${params.linkSharePercent}% of recent messages`
      : null,
    params.topKeywords && params.topKeywords.length > 0
      ? `Recurring Keywords: ${params.topKeywords.join(', ')}`
      : null,
    params.sampleSnippets.length > 0
      ? `Recent Message Snippets:\n${params.sampleSnippets
          .slice(0, 35)
          .map((s) => `- ${s.slice(0, 100)}`)
          .join('\n')}`
      : 'Recent Message Snippets: None cached yet',
  ].filter(Boolean);

  const promptText = promptLines.join('\n');
  const input =
    hasPhoto && params.imageBuffer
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
        timer = setTimeout(() => reject(new Error('group_ai_timeout')), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };

  for (let i = 0; i < DEEP_REPORT_MODELS.length; i += 1) {
    const candidate = DEEP_REPORT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await raceTimeout(
        ai.interactions.create({
          model: candidate.model,
          input,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: GROUP_REPORT_SCHEMA,
          },
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          store: false,
        })
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) continue;
      const parsed = JSON.parse(rawText) as {
        category?: string;
        purpose?: string;
        audienceLabel?: string;
        malePercent?: unknown;
        femalePercent?: unknown;
        confidence?: string;
        photoMatch?: string;
        photoNote?: string;
        activityStyle?: string;
        languageRegionHint?: string;
        topics?: unknown;
        extractedRules?: unknown;
        safetyNote?: string;
        reportSummary?: string;
        deepSummary?: string;
        recommendation?: string;
      };
      const mRaw = Number(parsed.malePercent);
      const fRaw = Number(parsed.femalePercent);
      const total =
        Number.isFinite(mRaw) && Number.isFinite(fRaw) && mRaw + fRaw > 0 ? mRaw + fRaw : 0;
      const malePercent =
        total > 0 ? Math.min(100, Math.max(0, Math.round((Math.max(0, mRaw) / total) * 100))) : 50;
      const femalePercent = 100 - malePercent;

      const confRaw = parsed.confidence;
      const confidence: 'High' | 'Medium' | 'Low' =
        confRaw === 'High' || confRaw === 'Medium' || confRaw === 'Low'
          ? confRaw
          : params.confidenceBaseline || 'Low';

      const pmRaw = parsed.photoMatch;
      const photoMatch: 'match' | 'contrast' | 'non_person' | 'none' = !hasPhoto
        ? 'none'
        : pmRaw === 'match' || pmRaw === 'contrast' || pmRaw === 'non_person' || pmRaw === 'none'
        ? pmRaw
        : 'none';

      const cleanList = (val: unknown, maxItems: number, maxLen: number): string[] => {
        if (!Array.isArray(val)) return [];
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of val) {
          const s = String(item || '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
          if (!s) continue;
          const k = s.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(s);
          if (out.length >= maxItems) break;
        }
        return out;
      };

      const reportSummary = (parsed.reportSummary || '').trim().replace(/\s+/g, ' ').slice(0, 125);
      const deepSummary = (parsed.deepSummary || reportSummary)
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 360);

      return {
        category: (parsed.category || 'General Chat').trim().slice(0, 32),
        purpose: (parsed.purpose || 'Everyday group conversation').trim().slice(0, 90),
        audienceLabel: (parsed.audienceLabel || 'Balanced mix').trim().slice(0, 28),
        malePercent,
        femalePercent,
        confidence,
        photoMatch,
        photoNote: parsed.photoNote
          ? parsed.photoNote.trim().replace(/\s+/g, ' ').slice(0, 120)
          : null,
        activityStyle: (parsed.activityStyle || 'Active chat').trim().slice(0, 36),
        languageRegionHint: parsed.languageRegionHint
          ? parsed.languageRegionHint.trim().replace(/\s+/g, ' ').slice(0, 60)
          : null,
        topics: cleanList(parsed.topics, 4, 24),
        extractedRules: cleanList(parsed.extractedRules, 5, 28),
        safetyNote: parsed.safetyNote
          ? parsed.safetyNote.trim().replace(/\s+/g, ' ').slice(0, 125)
          : null,
        reportSummary,
        deepSummary,
        recommendation: parsed.recommendation
          ? parsed.recommendation.trim().replace(/\s+/g, ' ').slice(0, 130)
          : null,
        checkedSignals,
      };
    } catch (err) {
      console.warn(
        '[PHANTOM][group-ai] model failed:',
        candidate.model,
        err instanceof Error ? err.message.slice(0, 160) : 'error'
      );
      if (i < DEEP_REPORT_MODELS.length - 1 && isFallbackableModelError(err)) {
        continue;
      }
      console.warn('[PHANTOM][group-ai] falling back to local group report.');
      return null;
    }
  }

  return null;
}

const NEW_YEAR_WISH_SCHEMA = {
  type: 'object',
  properties: {
    isNewYearWish: {
      type: 'boolean',
      description:
        'True ONLY if the message is genuinely wishing the recipient a Happy New Year / welcoming 2027 / celebrating the crossover into 2027. False for scheduling, payments, business, or casual mentions like "I will pay you in the new year".',
    },
  },
  required: ['isNewYearWish'],
};

/**
 * Uses Gemini AI (with a fast 4.5s timeout and graceful fallback) to confirm
 * whether an incoming 1-on-1 message is genuinely a New Year 2027 wish.
 */
export async function verifyNewYearWishWithAi(
  messageText: string,
  fallbackCheck: (text: string) => boolean
): Promise<boolean> {
  const cleaned = messageText.trim().slice(0, 420);
  if (!cleaned) return false;

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    return fallbackCheck(cleaned);
  }

  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const call = ai.interactions.create({
        model: candidate.model,
        input: `Message from a WhatsApp contact:\n"""\n${cleaned}\n"""\n\nIs this person genuinely wishing the recipient a Happy New Year 2027 (in English, Pidgin, Yoruba, Hausa, Igbo, French, Spanish, shorthand, or emojis)? Return false for transactional/scheduling mentions like "see you in the new year" or "I will pay in the new year".`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: NEW_YEAR_WISH_SCHEMA,
        },
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        store: false,
      });

      const interaction = await Promise.race([
        call,
        new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), 4_500);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);

      if (!interaction) {
        return fallbackCheck(cleaned);
      }

      const raw = interaction.output_text?.trim();
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { isNewYearWish?: unknown };
      if (typeof parsed.isNewYearWish === 'boolean') {
        return parsed.isNewYearWish;
      }
    } catch (err) {
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        continue;
      }
      return fallbackCheck(cleaned);
    }
  }

  return fallbackCheck(cleaned);
}

