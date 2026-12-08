import type { MatrixCharset, MatrixConfig, MatrixPalette } from './matrixEngine';

export interface TerminalEntry {
  id: string;
  timestamp: string;
  kind: 'command' | 'output' | 'success' | 'warning' | 'error';
  text: string;
}

export interface BotScript {
  id: string;
  name: string;
  category: 'Security' | 'Network' | 'Dependencies' | 'Custom';
  description: string;
  command: string;
  steps: string[];
  isCustom?: boolean;
}

export interface EntropyReport {
  length: number;
  uniqueChars: number;
  bitsPerChar: number;
  totalBits: number;
  rating: 'Low' | 'Moderate' | 'Strong' | 'High-Entropy';
}

export interface JwtDecodeResult {
  valid: boolean;
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  error?: string;
}

export interface CommandEffect {
  entries: Omit<TerminalEntry, 'id' | 'timestamp'>[];
  clearTerminal?: boolean;
  matrixPatch?: Partial<MatrixConfig>;
  triggerScriptId?: string;
}

export const BUILTIN_BOT_SCRIPTS: BotScript[] = [
  {
    id: 'secret-scan',
    name: 'Secret & Token Scanner',
    category: 'Security',
    description:
      'Audits staged workspace files for hardcoded API keys, private tokens, and unignored environment files.',
    command: 'run secret-scan',
    steps: [
      'Indexing 42 tracked source files across src/ and config roots...',
      'Matching 18 credential signatures (JWT, Bearer, PEM, AWS, GCP)...',
      'Pass: src/App.tsx, src/utils/matrixEngine.ts, src/utils/botCommands.ts clean.',
      'Advisory: .env.example contains placeholder keys only — safe for repository.',
      'Scan complete: 0 leaked secrets found across 42 files.',
    ],
  },
  {
    id: 'dep-audit',
    name: 'Dependency Integrity Audit',
    category: 'Dependencies',
    description:
      'Verifies lockfile hashes, license compliance, and known CVE advisories across installed runtime packages.',
    command: 'run dep-audit',
    steps: [
      'Loading dependency graph (react@19.0.1, vite@8.3.0, tailwindcss@4.3.3)...',
      'Verifying SHA-512 integrity digests for 14 direct packages...',
      'Checking advisory database for critical/high severity CVEs...',
      'Audit complete: 0 critical vulnerabilities, 14 packages verified.',
    ],
  },
  {
    id: 'socket-probe',
    name: 'Dev Port & Socket Probe',
    category: 'Network',
    description:
      'Inspects local loopback service bindings, active WebSocket channels, and TLS handshake readiness.',
    command: 'run socket-probe',
    steps: [
      'Probing loopback interface 127.0.0.1 across common developer ports...',
      'Port 3000 [HTTP/Vite]: LISTENING · Latency 0.4ms · Active workspace',
      'Port 5432 [PostgreSQL]: CLOSED · No local daemon bound',
      'Port 6379 [Redis]: CLOSED · No local cache bound',
      'Probe complete: 1 active service detected on port 3000.',
    ],
  },
  {
    id: 'entropy-check',
    name: 'Payload Entropy Analyzer',
    category: 'Security',
    description:
      'Measures Shannon bit entropy across session identifiers and configuration payloads to detect weak secrets.',
    command: 'run entropy-check',
    steps: [
      'Sampling runtime configuration and token fixtures...',
      'Fixture A ("dev-secret-123"): 3.45 bits/char — Weak (dictionary pattern)',
      'Fixture B ("9f8e7d6c5b4a3210"): 3.88 bits/char — Moderate',
      'Fixture C ("k9#X!mP2$vL8qR4@zN"): 4.17 bits/char — Strong',
      'Analysis complete: 1 weak fixture flagged for rotation.',
    ],
  },
];

export function formatTimeStamp(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function toBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64(encoded: string): { ok: true; value: string } | { ok: false; error: string } {
  try {
    const cleaned = encoded.trim();
    if (!cleaned) return { ok: true, value: '' };
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { ok: true, value: new TextDecoder().decode(bytes) };
  } catch {
    return { ok: false, error: 'Invalid Base64 input string.' };
  }
}

export function toHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
}

export async function computeSha256(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function analyzeEntropy(input: string): EntropyReport {
  if (!input) {
    return {
      length: 0,
      uniqueChars: 0,
      bitsPerChar: 0,
      totalBits: 0,
      rating: 'Low',
    };
  }
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let shannon = 0;
  const len = input.length;
  for (const count of freq.values()) {
    const p = count / len;
    shannon -= p * Math.log2(p);
  }
  const bitsPerChar = Number(shannon.toFixed(2));
  const totalBits = Number((shannon * len).toFixed(1));
  let rating: EntropyReport['rating'] = 'Low';
  if (bitsPerChar >= 4.0 && len >= 12) rating = 'High-Entropy';
  else if (bitsPerChar >= 3.2 && len >= 8) rating = 'Strong';
  else if (bitsPerChar >= 2.2) rating = 'Moderate';

  return {
    length: len,
    uniqueChars: freq.size,
    bitsPerChar,
    totalBits,
    rating,
  };
}

export function decodeJwtPayload(token: string): JwtDecodeResult {
  const trimmed = token.trim();
  if (!trimmed) {
    return { valid: false, error: 'Paste a JWT token (header.payload.signature) to inspect.' };
  }
  const parts = trimmed.split('.');
  if (parts.length < 2 || parts.length > 3) {
    return { valid: false, error: 'JWT must contain 2 or 3 dot-separated segments.' };
  }
  try {
    const normalizeB64Url = (seg: string) => {
      const base = seg.replace(/-/g, '+').replace(/_/g, '/');
      const pad = base.length % 4 === 0 ? '' : '='.repeat(4 - (base.length % 4));
      return base + pad;
    };
    const headerRes = fromBase64(normalizeB64Url(parts[0]));
    const payloadRes = fromBase64(normalizeB64Url(parts[1]));
    if (!headerRes.ok || !payloadRes.ok) {
      return { valid: false, error: 'Failed to Base64Url-decode JWT segments.' };
    }
    const header = JSON.parse(headerRes.value) as Record<string, unknown>;
    const payload = JSON.parse(payloadRes.value) as Record<string, unknown>;
    return { valid: true, header, payload };
  } catch {
    return { valid: false, error: 'Decoded JWT header or payload is not valid JSON.' };
  }
}

export function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function executeBotCommand(
  rawInput: string,
  matrixConfig: MatrixConfig,
  customScripts: BotScript[] = []
): Promise<CommandEffect> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { entries: [] };
  }

  const spaceIdx = trimmed.indexOf(' ');
  const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  switch (cmd) {
    case 'help':
      return {
        entries: [
          {
            kind: 'output',
            text: [
              'Available CipherBot commands:',
              '  help                         Show this command reference',
              '  status                       Inspect active Matrix rain & bot state',
              '  hash <text>                  Compute SHA-256 digest of input text',
              '  encode <text>                Encode text to Base64 and Hex bytes',
              '  decode <base64>              Decode a Base64 string to UTF-8',
              '  entropy <text>               Compute Shannon bit entropy report',
              '  uuid                         Generate a cryptographically random UUID v4',
              '  run <script-id>              Run a bot script (secret-scan, dep-audit, socket-probe, entropy-check)',
              '  matrix speed <0.25-3.0>      Adjust Matrix code rain fall velocity',
              '  matrix density <0.25-1.0>    Adjust active code column density',
              '  matrix charset <mode>        Set charset: classic | code | hex | binary',
              '  matrix palette <name>        Set green tone: matrix | phosphor | emerald',
              '  matrix pause | resume        Pause or resume the live background',
              '  clear                        Clear terminal output history',
            ].join('\n'),
          },
        ],
      };

    case 'clear':
      return { entries: [], clearTerminal: true };

    case 'whoami':
      return {
        entries: [{ kind: 'output', text: 'operator@cipherbot-workstation (local sandbox)' }],
      };

    case 'status':
      return {
        entries: [
          {
            kind: 'output',
            text: [
              `Matrix Engine : ${matrixConfig.paused ? 'PAUSED' : 'RUNNING'}`,
              `Charset       : ${matrixConfig.charset}`,
              `Palette       : ${matrixConfig.palette}`,
              `Fall Speed    : ${matrixConfig.speed.toFixed(2)}x`,
              `Density       : ${Math.round(matrixConfig.density * 100)}%`,
              `Glyph Size    : ${matrixConfig.fontSize}px`,
              `Pointer Field : ${matrixConfig.interactivePointer ? 'Enabled' : 'Disabled'}`,
            ].join('\n'),
          },
        ],
      };

    case 'uuid':
      return {
        entries: [{ kind: 'success', text: `UUID v4: ${generateUuid()}` }],
      };

    case 'hash': {
      if (!arg) {
        return {
          entries: [{ kind: 'error', text: 'Usage: hash <text> — provide input text to hash.' }],
        };
      }
      const digest = await computeSha256(arg);
      return {
        entries: [{ kind: 'success', text: `SHA-256: ${digest}` }],
      };
    }

    case 'encode': {
      if (!arg) {
        return {
          entries: [{ kind: 'error', text: 'Usage: encode <text> — provide input text to encode.' }],
        };
      }
      return {
        entries: [
          {
            kind: 'success',
            text: `Base64: ${toBase64(arg)}\nHex   : ${toHex(arg)}`,
          },
        ],
      };
    }

    case 'decode': {
      if (!arg) {
        return {
          entries: [{ kind: 'error', text: 'Usage: decode <base64> — provide Base64 text to decode.' }],
        };
      }
      const res = fromBase64(arg);
      if (!res.ok) {
        return { entries: [{ kind: 'error', text: res.error }] };
      }
      return { entries: [{ kind: 'success', text: `UTF-8: ${res.value}` }] };
    }

    case 'entropy': {
      if (!arg) {
        return {
          entries: [{ kind: 'error', text: 'Usage: entropy <text> — provide string to measure.' }],
        };
      }
      const report = analyzeEntropy(arg);
      return {
        entries: [
          {
            kind: 'success',
            text: `Length: ${report.length} chars · Unique: ${report.uniqueChars} · Shannon: ${report.bitsPerChar} bits/char (${report.totalBits} total bits) · Rating: ${report.rating}`,
          },
        ],
      };
    }

    case 'run': {
      const target = arg.toLowerCase();
      const allScripts = [...BUILTIN_BOT_SCRIPTS, ...customScripts];
      const found = allScripts.find(
        (s) => s.id.toLowerCase() === target || s.name.toLowerCase() === target
      );
      if (!found) {
        return {
          entries: [
            {
              kind: 'error',
              text: `Unknown script "${arg || '(empty)'}". Available: ${allScripts
                .map((s) => s.id)
                .join(', ')}`,
            },
          ],
        };
      }
      return {
        entries: [{ kind: 'output', text: `Starting automation script: ${found.name}...` }],
        triggerScriptId: found.id,
      };
    }

    case 'matrix': {
      const [sub, val] = arg.split(/\s+/);
      const subCmd = (sub ?? '').toLowerCase();
      if (subCmd === 'pause') {
        return {
          matrixPatch: { paused: true },
          entries: [{ kind: 'warning', text: 'Matrix rain background paused.' }],
        };
      }
      if (subCmd === 'resume' || subCmd === 'play') {
        return {
          matrixPatch: { paused: false },
          entries: [{ kind: 'success', text: 'Matrix rain background resumed.' }],
        };
      }
      if (subCmd === 'speed') {
        const num = Number(val);
        if (!Number.isFinite(num) || num < 0.25 || num > 3.0) {
          return {
            entries: [{ kind: 'error', text: 'Speed must be between 0.25 and 3.0.' }],
          };
        }
        return {
          matrixPatch: { speed: num },
          entries: [{ kind: 'success', text: `Matrix fall speed set to ${num.toFixed(2)}x.` }],
        };
      }
      if (subCmd === 'density') {
        const num = Number(val);
        if (!Number.isFinite(num) || num < 0.25 || num > 1.0) {
          return {
            entries: [{ kind: 'error', text: 'Density must be between 0.25 and 1.0.' }],
          };
        }
        return {
          matrixPatch: { density: num },
          entries: [
            { kind: 'success', text: `Matrix stream density set to ${Math.round(num * 100)}%.` },
          ],
        };
      }
      if (subCmd === 'charset') {
        const mode = (val ?? '').toLowerCase() as MatrixCharset;
        if (!['classic', 'code', 'hex', 'binary'].includes(mode)) {
          return {
            entries: [
              { kind: 'error', text: 'Charset must be one of: classic, code, hex, binary.' },
            ],
          };
        }
        return {
          matrixPatch: { charset: mode },
          entries: [{ kind: 'success', text: `Matrix glyph charset switched to "${mode}".` }],
        };
      }
      if (subCmd === 'palette') {
        const pal = (val ?? '').toLowerCase() as MatrixPalette;
        if (!['matrix', 'phosphor', 'emerald'].includes(pal)) {
          return {
            entries: [
              { kind: 'error', text: 'Palette must be one of: matrix, phosphor, emerald.' },
            ],
          };
        }
        return {
          matrixPatch: { palette: pal },
          entries: [{ kind: 'success', text: `Matrix color palette switched to "${pal}".` }],
        };
      }
      return {
        entries: [
          {
            kind: 'error',
            text: 'Usage: matrix <speed|density|charset|palette|pause|resume> [value]',
          },
        ],
      };
    }

    default:
      return {
        entries: [
          {
            kind: 'error',
            text: `Unrecognized command "${cmd}". Type "help" to list supported developer bot commands.`,
          },
        ],
      };
  }
}
