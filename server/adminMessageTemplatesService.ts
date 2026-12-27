import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  APP_DEEP_LINKS,
  TEMPLATE_LINK_KEYS,
  VALID_TEMPLATE_CATEGORY_IDS,
  resolveAppLinkUrl,
  sanitizeTemplateCategory,
  sanitizeTemplateLinkKey,
  sanitizeTemplateTone,
  stripTrailingAutoLink,
  type AdminMessageTemplate,
  type GeneratedTemplateDraft,
  type TemplateLinkKey,
} from '../src/utils/adminMessageTemplates.ts';
import { replaceHiddenRailwayUrlsInText } from '../src/utils/branding.ts';
import {
  FAST_CHAT_MODELS,
  buildFastGenerationConfig,
  getGeminiClient,
  isFallbackableModelError,
} from './geminiService.ts';
import {
  isMongoAppStateConfigured,
  mongoGetBotConfigDoc,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';

const TEMPLATES_DOC_ID = 'system:admin_message_templates';
const TEMPLATES_FILE_PATH = path.resolve(process.cwd(), 'data', 'admin-message-templates.json');
const MAX_SAVED_TEMPLATES = 120;

let cachedTemplates: AdminMessageTemplate[] | null = null;
let loadedOnce = false;

function normalizeSavedTemplate(raw: unknown): AdminMessageTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 64) : '';
  const body =
    typeof r.body === 'string'
      ? replaceHiddenRailwayUrlsInText(stripTrailingAutoLink(r.body)).trim().slice(0, 1800)
      : '';
  if (!id || !title || !body) return null;
  return {
    id,
    title,
    category: sanitizeTemplateCategory(r.category),
    tone: sanitizeTemplateTone(r.tone),
    linkKey: sanitizeTemplateLinkKey(r.linkKey),
    body,
    linkReason:
      typeof r.linkReason === 'string' && r.linkReason.trim()
        ? r.linkReason.trim().slice(0, 140)
        : undefined,
    isCustom: true,
    createdAt:
      typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : new Date().toISOString(),
  };
}

async function readLocalTemplatesFile(): Promise<AdminMessageTemplate[] | null> {
  try {
    const raw = await fs.readFile(TEMPLATES_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as { templates?: unknown[] };
    if (!Array.isArray(parsed.templates)) return null;
    return parsed.templates
      .map(normalizeSavedTemplate)
      .filter((t): t is AdminMessageTemplate => Boolean(t))
      .slice(0, MAX_SAVED_TEMPLATES);
  } catch {
    return null;
  }
}

async function writeLocalTemplatesFile(templates: AdminMessageTemplate[]): Promise<void> {
  try {
    await fs.mkdir(path.dirname(TEMPLATES_FILE_PATH), { recursive: true });
    await fs.writeFile(
      TEMPLATES_FILE_PATH,
      JSON.stringify({ templates, updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch {
    // Non-fatal in read-only runtimes
  }
}

async function ensureLoaded(): Promise<AdminMessageTemplate[]> {
  if (loadedOnce && cachedTemplates) return cachedTemplates;
  let resolved: AdminMessageTemplate[] | null = null;

  if (isMongoAppStateConfigured()) {
    try {
      const doc = await mongoGetBotConfigDoc(TEMPLATES_DOC_ID);
      if (doc && Array.isArray(doc.templates)) {
        resolved = doc.templates
          .map(normalizeSavedTemplate)
          .filter((t): t is AdminMessageTemplate => Boolean(t))
          .slice(0, MAX_SAVED_TEMPLATES);
      }
    } catch {
      // Fallback to local file
    }
  }

  if (!resolved) {
    resolved = await readLocalTemplatesFile();
  }

  cachedTemplates = resolved ?? [];
  loadedOnce = true;
  return cachedTemplates;
}

async function persistTemplates(templates: AdminMessageTemplate[]): Promise<void> {
  const bounded = templates.slice(0, MAX_SAVED_TEMPLATES);
  cachedTemplates = bounded;
  loadedOnce = true;
  await writeLocalTemplatesFile(bounded);
  if (isMongoAppStateConfigured()) {
    try {
      await mongoUpsertBotConfigDoc(TEMPLATES_DOC_ID, {
        templates: bounded,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // Local JSON already saved
    }
  }
}

export async function listSavedAdminTemplates(): Promise<AdminMessageTemplate[]> {
  return [...(await ensureLoaded())];
}

export async function saveAdminTemplate(input: {
  title: string;
  body: string;
  category?: unknown;
  tone?: unknown;
  linkKey?: unknown;
  linkReason?: unknown;
}): Promise<AdminMessageTemplate> {
  const title = String(input.title || '').trim().slice(0, 64);
  const body = stripTrailingAutoLink(String(input.body || '')).trim().slice(0, 1800);
  if (title.length < 2) {
    throw Object.assign(new Error('Template title must be at least 2 characters.'), {
      statusCode: 400,
    });
  }
  if (body.length < 4) {
    throw Object.assign(new Error('Template message body is too short.'), {
      statusCode: 400,
    });
  }

  const next: AdminMessageTemplate = {
    id: `tpl_${crypto.randomBytes(6).toString('hex')}`,
    title,
    category: sanitizeTemplateCategory(input.category),
    tone: sanitizeTemplateTone(input.tone),
    linkKey: sanitizeTemplateLinkKey(input.linkKey),
    body,
    linkReason:
      typeof input.linkReason === 'string' && input.linkReason.trim()
        ? input.linkReason.trim().slice(0, 140)
        : undefined,
    isCustom: true,
    createdAt: new Date().toISOString(),
  };

  const current = await ensureLoaded();
  await persistTemplates([next, ...current]);
  return next;
}

export async function deleteSavedAdminTemplate(id: string): Promise<boolean> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const current = await ensureLoaded();
  const next = current.filter((t) => t.id !== cleanId);
  if (next.length === current.length) return false;
  await persistTemplates(next);
  return true;
}

const TEMPLATE_GENERATOR_SCHEMA = {
  type: 'object',
  properties: {
    templates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short 2 to 5 word button label for this template.',
          },
          category: {
            type: 'string',
            enum: [...VALID_TEMPLATE_CATEGORY_IDS],
            description: 'Best matching PHANTOM admin category.',
          },
          tone: {
            type: 'string',
            enum: ['friendly', 'urgent', 'info', 'promo', 'support'],
            description: 'Message tone.',
          },
          linkKey: {
            type: 'string',
            enum: [...TEMPLATE_LINK_KEYS],
            description: 'Best destination page link key inside PHANTOM to solve the issue or match the topic.',
          },
          linkReason: {
            type: 'string',
            description: 'Very short reason (under 10 words) why this link fits the template.',
          },
          body: {
            type: 'string',
            description:
              'WhatsApp-ready message body starting warmly (e.g. Hi {name},). Use {name} and optionally {email}. Do NOT paste raw URLs or {link} inside body because the app appends the verified destination link automatically.',
          },
        },
        required: ['title', 'category', 'tone', 'linkKey', 'linkReason', 'body'],
      },
    },
  },
  required: ['templates'],
} as const;

function buildGeneratorSystemInstruction(): string {
  const linkCatalog = TEMPLATE_LINK_KEYS.filter((k) => k !== 'none')
    .map((key) => {
      const meta = APP_DEEP_LINKS[key as TemplateLinkKey];
      return `- "${meta.key}": ${meta.label} (${meta.path}) — ${meta.description}`;
    })
    .join('\n');

  return [
    'You are the PHANTOM Admin WhatsApp Template Writer for a WhatsApp automation bot platform called PHANTOM.',
    'The admin tells you in plain English what kind of WhatsApp message template(s) they want to send to users.',
    'Generate crisp, warm, natural, human-sounding WhatsApp messages (no robotic corporate filler, no markdown headers). Light emoji use is welcome when appropriate (e.g. holiday/update promos).',
    'IMPORTANT FACT ABOUT PHANTOM: Once a user links their WhatsApp once, the bot stays connected on the server and automatically reconnects in the background even when the user\'s phone dies or goes offline — they do NOT need to open the website to keep it running.',
    'Rules:',
    '1. If the admin asks for multiple variations / plural "templates", generate 2 to 3 distinct options. Otherwise generate 1 strong template (or 2 if helpful when phrasing says "templates").',
    '2. Always use {name} for the user\'s name (and {email} only when relevant, like email verification or sign-in).',
    '3. Do NOT put any raw URL, old `/?tab=...` URL, or placeholder URL in `body` — the system automatically appends the verified short link (e.g. `/p`, `/g`, `/s`, `/a`, `/v`) based on your chosen `linkKey`, and WhatsApp automatically loads that page\'s preview picture, title, and description before sending.',
    '4. Always pick the MOST helpful `linkKey` from this exact catalog (use "none" only if the admin explicitly asks for no link):',
    linkCatalog,
    '- "none": No link attached.',
    '5. Keep each message concise and easy to read on WhatsApp (2 to 5 crisp lines, under ~85 words unless the admin asks for detailed steps).',
    '6. Output valid JSON strictly matching the provided schema.',
  ].join('\n');
}

export interface GeneratedTemplateResult extends GeneratedTemplateDraft {
  linkUrl: string;
  linkLabel: string;
}

export async function generateAdminTemplatesWithAi(params: {
  prompt: string;
  countHint?: number;
  baseUrl?: string | null;
}): Promise<GeneratedTemplateResult[]> {
  const promptText = String(params.prompt || '').trim();
  if (promptText.length < 3) {
    throw Object.assign(new Error('Describe the template you want to generate first.'), {
      statusCode: 400,
    });
  }

  const ai = getGeminiClient();
  const systemInstruction = buildGeneratorSystemInstruction();
  const userInput =
    params.countHint && params.countHint >= 1 && params.countHint <= 3
      ? `Generate ${Math.floor(params.countHint)} template option(s) for this request:\n${promptText}`
      : promptText;

  let lastErr: unknown;
  for (let i = 0; i < FAST_CHAT_MODELS.length; i += 1) {
    const candidate = FAST_CHAT_MODELS[i];
    const generationConfig = buildFastGenerationConfig(candidate);
    try {
      const interaction = await ai.interactions.create({
        model: candidate.model,
        input: userInput,
        system_instruction: systemInstruction,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: TEMPLATE_GENERATOR_SCHEMA as unknown as Record<string, unknown>,
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        lastErr = new Error('AI returned an empty response. Please try again.');
        continue;
      }

      const parsed = JSON.parse(rawJson) as { templates?: unknown[] };
      const list = Array.isArray(parsed.templates) ? parsed.templates : [];
      const results: GeneratedTemplateResult[] = [];

      for (const item of list.slice(0, 4)) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        const title = typeof r.title === 'string' ? r.title.trim().slice(0, 64) : '';
        const body =
          typeof r.body === 'string' ? stripTrailingAutoLink(r.body).trim().slice(0, 1800) : '';
        if (!title || !body) continue;
        const linkKey = sanitizeTemplateLinkKey(r.linkKey);
        const linkMeta = APP_DEEP_LINKS[linkKey] ?? APP_DEEP_LINKS.signin;
        results.push({
          title,
          category: sanitizeTemplateCategory(r.category),
          tone: sanitizeTemplateTone(r.tone),
          linkKey,
          linkReason:
            typeof r.linkReason === 'string' && r.linkReason.trim()
              ? r.linkReason.trim().slice(0, 140)
              : linkMeta.description,
          body,
          linkUrl: resolveAppLinkUrl(linkKey, params.baseUrl),
          linkLabel: linkMeta.label,
        });
      }

      if (results.length === 0) {
        lastErr = new Error('AI did not return a valid template. Try rephrasing your request.');
        continue;
      }

      return results;
    } catch (err) {
      lastErr = err;
      if (i < FAST_CHAT_MODELS.length - 1 && isFallbackableModelError(err)) {
        console.warn(
          '[PHANTOM][template-ai] fallback from',
          candidate.model,
          err instanceof Error ? err.message.slice(0, 140) : 'error'
        );
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('Could not generate templates right now. Please try again.');
}
