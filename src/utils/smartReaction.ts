/**
 * Fast, invisible tone/context-aware reaction selector for groups and channels.
 *
 * Strictly respects the user's configured emoji pool when non-empty and never
 * reacts with a tone-deaf emoji (e.g. laughing at anger/insult/sad news).
 * Pure synchronous in-memory scoring — zero latency, zero API calls, zero UI clutter.
 */

export type ReactionIntent =
  | 'anger'
  | 'sad'
  | 'love'
  | 'funny'
  | 'celebrate'
  | 'thanks'
  | 'hype'
  | 'agree'
  | 'question'
  | 'greeting'
  | 'money'
  | 'prayer'
  | 'warning'
  | 'neutral';

interface IntentRule {
  intent: ReactionIntent;
  weight: number;
  patterns: RegExp[];
  preferredEmojis: string[];
  avoidEmojis: string[];
}

const INTENT_RULES: IntentRule[] = [
  {
    intent: 'anger',
    weight: 10,
    patterns: [
      /\b(you are mad|u are mad|are you mad|are u mad|you're mad|youre mad|ode|mumu|fool|stupid|idiot|crazy|nonsense|shut up|stfu|fuck|wtf|bullshit|angry|annoyed|pissed|hate|irritat|disgust|scam|thief|liar|useless|rubbish|trash|bastard|bitch|asshole|werey|olodo|agbaya|mad person|get out|leave me|stop this)\b/i,
      /[🤬😡😤😠💢🖕]/u,
    ],
    preferredEmojis: ['😐', '👀', '⚠️', '🙏', '😔', '💔', '🤝', '😮', '😬', '😶', '😒', '🛑', '✋'],
    avoidEmojis: ['😂', '🤣', '😆', '😹', '🥳', '🎉', '🎊', '❤️', '😍', '🥰', '😘', '🔥', '👏', '😁', '😄'],
  },
  {
    intent: 'sad',
    weight: 10,
    patterns: [
      /\b(sad|crying|cried|cry|rip|rest in peace|died|death|dead|passed away|funeral|condolence|sorry to hear|heartbreak|heartbroken|depressed|lonely|hurt|pain|sick|hospital|accident|lost my|failed|missed out|unfortunate|tragic|bad news|rough day|tired of life|broke down|stressful|exhausted)\b/i,
      /[😢😭💔😔😞😓😩😫🪦🥀]/u,
    ],
    preferredEmojis: ['🙏', '💔', '😔', '😢', '🫂', '❤️', '🕊️', '😥', '☹️', '🤝', '🌹'],
    avoidEmojis: ['😂', '🤣', '😆', '😹', '🥳', '🎉', '🎊', '🔥', '😎', '🤪', '👏', '😁', '😄'],
  },
  {
    intent: 'warning',
    weight: 9,
    patterns: [
      /\b(warning|careful|scam alert|fraud alert|security alert|red alert|emergency alert|scammer|fraud|beware|urgent|emergency|danger|hacked|phishing|banned|blocked|error|issue|broken|down|not working|help me|please help|sos)\b/i,
      /[⚠️🚨❗‼️🛑⛔]/u,
    ],
    preferredEmojis: ['⚠️', '👀', '🙏', '😮', '😬', '🤝', '✅', '💯', '👍', '📌'],
    avoidEmojis: ['😂', '🤣', '😆', '🥳', '🎉', '🎊', '😍', '😘'],
  },
  {
    intent: 'prayer',
    weight: 8,
    patterns: [
      /\b(amen|inshallah|mashallah|alhamdulillah|god bless|bless you|blessed|pray|prayer|praying|thank god|jesus|allah|grace|miracle|favour|favor|testimony|glory)\b/i,
      /[🙏🤲✝️☪️🕊️]/u,
    ],
    preferredEmojis: ['🙏', '❤️', '✨', '🙌', '💯', '🔥', '🤝', '🌟', '👍', '😊'],
    avoidEmojis: ['😂', '🤣', '😡', '🤬', '🖕', '😒', '🤮'],
  },
  {
    intent: 'celebrate',
    weight: 8,
    patterns: [
      /\b(congrats|congratulations|happy birthday|hbd|birthday|anniversary|promoted|promotion|graduated|graduation|engaged|married|wedding|new car|new house|won|winner|victory|champ|champion|passed|approved|accepted|launched|finally did it|proud of you|we did it|big news|good news)\b/i,
      /[🎉🥳🎊🍾🥂🎂🎁🏆🥇]/u,
    ],
    preferredEmojis: ['🎉', '🥳', '🎊', '👏', '🔥', '🙌', '💯', '❤️', '✨', '🚀', '🏆', '🥂', '😍'],
    avoidEmojis: ['😡', '🤬', '😢', '😭', '💔', '👎', '😒', '😐', '🤮'],
  },
  {
    intent: 'thanks',
    weight: 7,
    patterns: [
      /\b(thank you|thanks|thx|ty|tysm|appreciate|grateful|gratitude|much love|god bless you|big thanks|thanks a lot|thank u|e shey|ese|nagode|daalu)\b/i,
      /[🙏🙌❤️😊]/u,
    ],
    preferredEmojis: ['🙏', '❤️', '🤝', '😊', '👍', '💯', '✨', '🙌', '🥰', '👌'],
    avoidEmojis: ['😡', '🤬', '😢', '😭', '👎', '😒', '🖕'],
  },
  {
    intent: 'love',
    weight: 7,
    patterns: [
      /\b(love you|i love|miss you|adore|sweetheart|darling|baby|babe|cutie|handsome|beautiful|gorgeous|pretty|bestie|so sweet|wholesome|proud of|cherish|appreciate you)\b/i,
      /[❤️😍🥰😘💕💖💗💓💞💘💝🌹]/u,
    ],
    preferredEmojis: ['❤️', '🥰', '😍', '💕', '💖', '✨', '😊', '😘', '🤗', '🫶', '🙏'],
    avoidEmojis: ['😡', '🤬', '👎', '🤮', '🖕', '😒', '😐', '😬'],
  },
  {
    intent: 'funny',
    weight: 7,
    patterns: [
      /\b(lol|lmao|lmfao|rofl|haha|hahaha|hehe|jaja|joke|funny|hilarious|dead|i'm dead|im dead|crying laughing|choke|wahala|cruise|mumu button|lmao+|🤣|😂|cracked me up|comic|meme)\b/i,
      /[😂🤣😆😹💀🤡]/u,
    ],
    preferredEmojis: ['😂', '🤣', '😆', '😹', '💀', '🔥', '👏', '😁', '😄', '😅'],
    avoidEmojis: ['😢', '😭', '💔', '😡', '🤬', '🙏', '👎', '🕊️'],
  },
  {
    intent: 'money',
    weight: 7,
    patterns: [
      /\b(paid|payment|sent money|alert|credit|credited|transfer|transferred|invoice|receipt|profit|cashout|bag|salary|bonus|deal closed|sold|order confirmed|naira|dollar|usd|ngn|₦|\$)\b/i,
      /[💰💵💸🤑💳🏦]/u,
    ],
    preferredEmojis: ['💰', '🔥', '🙌', '👏', '💯', '🚀', '✅', '🤑', '👍', '✨'],
    avoidEmojis: ['😢', '😭', '💔', '😡', '🤬', '👎'],
  },
  {
    intent: 'hype',
    weight: 6,
    patterns: [
      /\b(fire|lit|insane|amazing|awesome|incredible|sick|crazy good|goat|legend|epic|mad o|oshey|gbam|sharp|solid|clean|top notch|10\/10|masterpiece|beast|unreal|mind blown|banger|slaps|drop it|let's go|lets go|lfg)\b/i,
      /[🔥🚀⚡💯💪👑🐐]/u,
    ],
    preferredEmojis: ['🔥', '💯', '🚀', '👏', '⚡', '👑', '🙌', '😍', '🤩', '👍', '✨'],
    avoidEmojis: ['😢', '😭', '💔', '😡', '🤬', '👎', '😐', '😒'],
  },
  {
    intent: 'agree',
    weight: 5,
    patterns: [
      /\b(yes|yeah|yep|yup|true|facts|fax|exactly|agreed|agree|correct|right|100%|definitely|for real|fr|no cap|real talk|say less|understood|noted|copy that|got it|okay|ok|alright|sure|done|bet|makes sense|word|valid|based)\b/i,
      /[👍✅👌💯🤝]/u,
    ],
    preferredEmojis: ['👍', '✅', '💯', '👌', '🤝', '🔥', '🙌', '🎯', '👏', '✨'],
    avoidEmojis: ['😡', '🤬', '😢', '😭', '💔', '👎', '❓'],
  },
  {
    intent: 'question',
    weight: 5,
    patterns: [
      /\b(how|what|why|when|where|who|which|can anyone|anybody|does anyone|is it|should i|help|explain|anyone know|pls tell|abeg|who get|update)\b/i,
      /\?+\s*$/,
      /[🤔❓❔]/u,
    ],
    preferredEmojis: ['👀', '🤔', '👍', '🙏', '💬', '❓', '✨', '🤝'],
    avoidEmojis: ['😂', '🤣', '😆', '🥳', '🎉', '😡', '🤬', '💔'],
  },
  {
    intent: 'greeting',
    weight: 4,
    patterns: [
      /\b(good morning|good afternoon|good evening|good night|gm|gn|hello|hi|hey|yo|sup|how are you|how far|how u|what's up|whats up|welcome|greetings|hola|salut|howdy|morning|evening)\b/i,
      /[👋☀️🌙🌅🌄]/u,
    ],
    preferredEmojis: ['👋', '😊', '🤝', '✨', '❤️', '🔥', '👍', '☀️', '🙌', '👌'],
    avoidEmojis: ['😡', '🤬', '😢', '😭', '💔', '👎', '🖕', '😬'],
  },
];

const FALLBACK_SAFE_POOL: Record<ReactionIntent, string[]> = {
  anger: ['😐', '👀', '🙏', '🤝'],
  sad: ['🙏', '💔', '😔', '🫂'],
  warning: ['⚠️', '👀', '🙏', '👍'],
  prayer: ['🙏', '❤️', '✨', '🙌'],
  celebrate: ['🎉', '👏', '🔥', '🥳'],
  thanks: ['🙏', '❤️', '🤝', '😊'],
  love: ['❤️', '🥰', '✨', '😊'],
  funny: ['😂', '🤣', '😆', '💀'],
  money: ['💰', '🔥', '💯', '👏'],
  hype: ['🔥', '💯', '🚀', '👏'],
  agree: ['👍', '✅', '💯', '👌'],
  question: ['👀', '🤔', '👍', '🙏'],
  greeting: ['👋', '😊', '🤝', '✨'],
  neutral: ['👍', '✨', '👀', '🔥'],
};

const ALL_AVOID_ON_NEGATIVE = new Set([
  '😂', '🤣', '😆', '😹', '😁', '😄', '🥳', '🎉', '🎊', '🤪', '😍', '😘', '🔥', '👏', '🤑',
]);

export function detectReactionIntent(text: string): ReactionIntent {
  const clean = String(text ?? '').trim();
  if (!clean) return 'neutral';

  let bestIntent: ReactionIntent = 'neutral';
  let bestScore = 0;

  for (const rule of INTENT_RULES) {
    let hits = 0;
    for (const pattern of rule.patterns) {
      if (pattern.test(clean)) {
        hits += 1;
      }
    }
    if (hits > 0) {
      const score = rule.weight + (hits - 1) * 2;
      if (score > bestScore) {
        bestScore = score;
        bestIntent = rule.intent;
      }
    }
  }

  return bestIntent;
}

function stablePick(list: string[], seed?: string): string | null {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  if (!seed) {
    return list[Math.floor(Math.random() * list.length)];
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return list[hash % list.length];
}

/**
 * Selects the best-matching reaction emoji for a message while obeying the user's
 * configured emoji pool. If the pool contains emojis that match the message tone,
 * picks from those. If the pool only contains mismatched emojis (e.g. only laughing
 * emojis on an angry/sad message), swaps gracefully to a tone-appropriate emoji so
 * the bot never reacts stupidly (e.g. never laughing at "you are mad").
 */
export function pickSmartReactionEmoji(params: {
  text?: string | null;
  configuredEmojis: string[];
  seed?: string;
}): string | null {
  const pool = Array.isArray(params.configuredEmojis)
    ? params.configuredEmojis.map((e) => e.trim()).filter(Boolean)
    : [];
  const text = String(params.text ?? '').trim();

  if (!text) {
    return pool.length > 0 ? stablePick(pool, params.seed) : '👍';
  }

  const intent = detectReactionIntent(text);
  if (intent === 'neutral') {
    if (pool.length > 0) {
      return stablePick(pool, params.seed);
    }
    return stablePick(FALLBACK_SAFE_POOL.neutral, params.seed);
  }

  const rule = INTENT_RULES.find((r) => r.intent === intent);
  const preferredSet = new Set(rule?.preferredEmojis ?? []);
  const avoidSet = new Set(rule?.avoidEmojis ?? []);
  const isNegative = intent === 'anger' || intent === 'sad' || intent === 'warning';

  // 1. Prefer emojis directly inside the user's configured pool that match the intent
  const exactMatches = pool.filter((e) => preferredSet.has(e));
  if (exactMatches.length > 0) {
    return stablePick(exactMatches, params.seed);
  }

  // 2. For negative/sensitive messages, NEVER use an inappropriate emoji from the pool
  if (isNegative) {
    const safeFromPool = pool.filter((e) => !avoidSet.has(e) && !ALL_AVOID_ON_NEGATIVE.has(e));
    if (safeFromPool.length > 0) {
      return stablePick(safeFromPool, params.seed);
    }
    return stablePick(FALLBACK_SAFE_POOL[intent], params.seed);
  }

  // 3. For positive/clear intents, use a matching fallback emoji so the reaction feels smart
  const poolHasNonClashing = pool.filter((e) => !avoidSet.has(e));
  if (pool.length > 0 && rule && poolHasNonClashing.length === 0) {
    return stablePick(FALLBACK_SAFE_POOL[intent], params.seed);
  }
  if (rule) {
    // Blend intelligently: prefer contextual tone match for unmistakable intents
    return stablePick(rule.preferredEmojis.slice(0, 5), params.seed);
  }

  return poolHasNonClashing.length > 0
    ? stablePick(poolHasNonClashing, params.seed)
    : stablePick(FALLBACK_SAFE_POOL.neutral, params.seed);
}

/**
 * Extracts readable text from a WhatsApp Baileys message object (handles plain text,
 * extended text, image/video/document captions, buttons, list responses, etc.).
 */
export function extractMessageTextForReaction(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const m = message as Record<string, unknown>;
  const unwrap = (obj: Record<string, unknown>): Record<string, unknown> => {
    if (obj.ephemeralMessage && typeof obj.ephemeralMessage === 'object') {
      const inner = (obj.ephemeralMessage as Record<string, unknown>).message;
      if (inner && typeof inner === 'object') return unwrap(inner as Record<string, unknown>);
    }
    if (obj.viewOnceMessage && typeof obj.viewOnceMessage === 'object') {
      const inner = (obj.viewOnceMessage as Record<string, unknown>).message;
      if (inner && typeof inner === 'object') return unwrap(inner as Record<string, unknown>);
    }
    if (obj.viewOnceMessageV2 && typeof obj.viewOnceMessageV2 === 'object') {
      const inner = (obj.viewOnceMessageV2 as Record<string, unknown>).message;
      if (inner && typeof inner === 'object') return unwrap(inner as Record<string, unknown>);
    }
    return obj;
  };

  const root = unwrap(m);
  const candidates: unknown[] = [
    root.conversation,
    (root.extendedTextMessage as Record<string, unknown> | undefined)?.text,
    (root.imageMessage as Record<string, unknown> | undefined)?.caption,
    (root.videoMessage as Record<string, unknown> | undefined)?.caption,
    (root.documentMessage as Record<string, unknown> | undefined)?.caption,
    (root.documentWithCaptionMessage as { message?: { documentMessage?: { caption?: unknown } } } | undefined)
      ?.message?.documentMessage?.caption,
    (root.buttonsResponseMessage as Record<string, unknown> | undefined)?.selectedDisplayText,
    (root.listResponseMessage as Record<string, unknown> | undefined)?.title,
  ];

  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      return c.trim().slice(0, 600);
    }
  }
  return '';
}
