import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI {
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

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input,
    system_instruction:
      'You are CipherBot AI replying inside WhatsApp. Be concise, accurate, helpful, and format lightly for WhatsApp (*bold*, clean lists, short code blocks). Avoid fluff.',
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('AI returned an empty response. Please try again.');
  }
  return text;
}

export async function runImageOcr(params: {
  imageBase64: string;
  imageMimeType: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: [
      {
        type: 'image',
        mime_type: params.imageMimeType,
        data: params.imageBase64,
      },
      {
        type: 'text',
        text: 'Extract ALL visible text from this image verbatim. Preserve line breaks and structure. Do not add commentary, headers, or explanations. If there is no readable text, reply exactly: NO_TEXT_FOUND',
      },
    ],
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('OCR returned no output. Please try a clearer image.');
  }
  if (text === 'NO_TEXT_FOUND') {
    return 'No readable text found in that image.';
  }
  return text;
}
