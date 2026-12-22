import { Browsers, proto, type WAMessageKey, type WASocket } from '@whiskeysockets/baileys';

const HOOK_FLAG = Symbol.for('phantom.android-ua.hooked');
const VIEW_ONCE_STUB_TEXT = 'view_once_unavailable';

const isOff = (value: string | undefined): boolean =>
  ['0', 'false', 'off'].includes(String(value ?? '').toLowerCase());

export const ANDROID_UA_ENABLED = !isOff(process.env.WA_UA_ANDROID ?? '1');

interface AndroidIdentityStats {
  hooks: string[];
  loginPatched: number;
  lastLogin: number | null;
}

const stats: AndroidIdentityStats = {
  hooks: [],
  loginPatched: 0,
  lastLogin: null,
};

/**
 * Rewrites a LOGIN ClientPayload in place so WhatsApp treats the registered
 * linked session as an Android companion and fans out real View-Once media
 * instead of empty `view_once_unavailable_fanout` stubs.
 * Registration payloads (`devicePairingData` / `regData`) are never touched.
 */
function rewriteToAndroidLogin(obj: unknown): boolean {
  if (!ANDROID_UA_ENABLED || !obj || typeof obj !== 'object') return false;
  const payload = obj as Record<string, unknown>;
  const isReg = Boolean(payload.devicePairingData || payload.regData);
  const isLogin =
    !isReg && Boolean(payload.passive || payload.username || payload.device !== undefined);
  if (!isLogin || !payload.userAgent || typeof payload.userAgent !== 'object') {
    return false;
  }

  const ua = payload.userAgent as Record<string, unknown>;
  ua.platform = 0; // Platform.ANDROID
  ua.device = 'Android'; // stock Browsers.android() leaves 'Desktop' here
  ua.osVersion = '0.1';
  ua.osBuildNumber = '0.1';

  try {
    delete payload.webInfo;
  } catch {
    payload.webInfo = undefined;
  }
  return true;
}

function hookClientPayloadMethod(
  target: Record<string, unknown>,
  name: 'fromObject' | 'create' | 'encode'
): boolean {
  const orig = target[name];
  if (typeof orig !== 'function') return false;
  const origFn = orig as ((...args: unknown[]) => unknown) & { [HOOK_FLAG]?: boolean };
  if (origFn[HOOK_FLAG]) return true;

  const wrapped = function (this: unknown, ...args: unknown[]) {
    try {
      if (rewriteToAndroidLogin(args[0]) && name === 'encode') {
        stats.loginPatched += 1;
        stats.lastLogin = Date.now();
        console.log(
          '[PHANTOM][android-ua] login payload sent as ANDROID (device=Android, webInfo removed)'
        );
      }
    } catch (err) {
      console.log(
        `[PHANTOM][android-ua] ${name} hook error:`,
        err instanceof Error ? err.message : String(err)
      );
    }
    return origFn.apply(this, args);
  } as ((...args: unknown[]) => unknown) & { [HOOK_FLAG]?: boolean };

  wrapped[HOOK_FLAG] = true;
  try {
    target[name] = wrapped;
    return true;
  } catch {
    return false;
  }
}

let hooksInstalled = false;

/**
 * Installs idempotent runtime hooks on `proto.ClientPayload` (`fromObject`, `create`, `encode`).
 * Pure runtime — never modifies `node_modules`.
 */
export function installAndroidLoginHooks(): AndroidIdentityStats & { enabled: boolean } {
  if (!hooksInstalled) {
    hooksInstalled = true;
    const cp = proto?.ClientPayload as unknown as Record<string, unknown> | undefined;
    if (!cp) {
      console.log(
        '[PHANTOM][android-ua] proto.ClientPayload missing — Android login hook NOT installed'
      );
    } else {
      for (const name of ['fromObject', 'create', 'encode'] as const) {
        if (hookClientPayloadMethod(cp, name) && !stats.hooks.includes(name)) {
          stats.hooks.push(name);
        }
      }
      console.log(
        `[PHANTOM][android-ua] ready — hooks=[${stats.hooks.join(',')}] enabled=${ANDROID_UA_ENABLED}`
      );
    }
  }
  return getAndroidIdentityStatus();
}

export function getAndroidIdentityStatus(): AndroidIdentityStats & { enabled: boolean } {
  return {
    hooks: [...stats.hooks],
    loginPatched: stats.loginPatched,
    lastLogin: stats.lastLogin,
    enabled: ANDROID_UA_ENABLED,
  };
}

/**
 * Selects the optimal browser tuple per connection stage:
 * - While pairing (`!registered`): Ubuntu Chrome (WhatsApp & WhatsApp Business compatible)
 *   or Safari (macOS) for android pairing — avoids 400/516 pairing rejection.
 * - Once registered (and `WA_UA_ANDROID` enabled, default ON): ALWAYS switches to
 *   `Browsers.androidPhone('Chrome')` / `Browsers.android('Chrome')` so WhatsApp fans
 *   out real View-Once media instead of empty stubs (matching al-jin-whatsapp-bot).
 */
export function pickAndroidCompanionBrowser(
  registered: boolean,
  deviceProfile: 'android' | 'ubuntu'
): [string, string, string] {
  if (!registered) {
    if (deviceProfile === 'android' && ANDROID_UA_ENABLED) {
      if (typeof Browsers?.macOS === 'function') {
        return Browsers.macOS('Safari');
      }
      return ['Safari', 'Mac OS', '10.15.7'];
    }
    return Browsers.ubuntu('Chrome');
  }
  if (!ANDROID_UA_ENABLED) {
    return deviceProfile === 'android'
      ? Browsers.android('Chrome')
      : Browsers.ubuntu('Chrome');
  }
  const browsersAny = Browsers as unknown as {
    androidPhone?: (browser: string) => [string, string, string];
    android?: (browser: string) => [string, string, string];
  };
  if (typeof browsersAny?.androidPhone === 'function') {
    return browsersAny.androidPhone('Chrome');
  }
  if (typeof browsersAny?.android === 'function') {
    return browsersAny.android('Chrome');
  }
  return ['Chrome', 'Android', '15'];
}

/**
 * Forces `creds.platform = 'android'` on the live Baileys credentials object so
 * WhatsApp persists Android companion status across reconnects for every registered
 * session (matching al-jin-whatsapp-bot). Returns `true` if updated.
 */
export function forceAndroidPlatform(
  creds: { registered?: boolean; account?: unknown; platform?: string } | undefined | null,
  _deviceProfile?: 'android' | 'ubuntu'
): boolean {
  try {
    if (
      !ANDROID_UA_ENABLED ||
      !creds?.registered ||
      !creds?.account ||
      creds.platform === 'android'
    ) {
      return false;
    }
    creds.platform = 'android';
    return true;
  } catch {
    return false;
  }
}

interface RawWsStanza {
  attrs?: Record<string, unknown>;
  content?: unknown;
  tag?: string;
}

/**
 * Listens directly on the raw Baileys WebSocket for `view_once_unavailable_fanout`
 * notifications/stanzas that stock Baileys ignores. If nothing was upserted within
 * 1.5s, emits a synthetic stub message into `messages.upsert` so PHANTOM's
 * PDO/history recovery pipeline can attempt to pull the media from the primary phone.
 */
export function attachViewOnceFanoutHook(
  sock: WASocket,
  options: {
    alreadySeen?: (id: string) => boolean;
    log?: (message: string) => void;
  } = {}
): void {
  const { alreadySeen, log = () => {} } = options;
  const emitted = new Set<string>();

  const hasViewOnceMark = (node: RawWsStanza | null | undefined): boolean => {
    const str = (x: unknown) => String(x ?? '');
    if (str(node?.attrs?.type).includes('view_once')) return true;
    const kids = Array.isArray(node?.content) ? (node.content as RawWsStanza[]) : [];
    return kids.some(
      (child) =>
        str(child?.tag).includes('view_once') || str(child?.attrs?.type).includes('view_once')
    );
  };

  const handleStanza = (node: RawWsStanza | null | undefined) => {
    try {
      if (!node?.attrs || !hasViewOnceMark(node)) return;
      const rawId = node.attrs.id ?? node.attrs.message_id;
      const id =
        typeof rawId === 'string' && rawId.trim()
          ? rawId.trim()
          : `VO${Date.now().toString(36)}`;
      if (emitted.has(id)) return;
      emitted.add(id);
      if (emitted.size > 500) {
        const oldest = emitted.values().next().value;
        if (oldest) emitted.delete(oldest);
      }

      const rawFrom = node.attrs.from ?? node.attrs.chat ?? node.attrs.participant;
      const from = typeof rawFrom === 'string' && rawFrom.trim() ? rawFrom.trim() : '';
      if (!from) return;

      const participant =
        typeof node.attrs.participant === 'string' && node.attrs.participant.trim()
          ? node.attrs.participant.trim()
          : undefined;
      const pushName =
        typeof node.attrs.notify === 'string' && node.attrs.notify.trim()
          ? node.attrs.notify.trim()
          : undefined;
      const ts = Number(node.attrs.t) || Math.floor(Date.now() / 1000);

      setTimeout(() => {
        try {
          if (alreadySeen?.(id)) return;
          const stub = {
            key: {
              remoteJid: from,
              id,
              fromMe: false,
              participant,
              isViewOnce: true,
            },
            messageTimestamp: ts,
            messageStubType: 0,
            messageStubParameters: [VIEW_ONCE_STUB_TEXT],
            pushName,
          };
          (sock.ev as unknown as { emit: (ev: string, data: unknown) => void }).emit(
            'messages.upsert',
            { messages: [stub], type: 'notify' }
          );
          log(`view-once fan-out stub emitted for ${id}`);
        } catch (err) {
          log(`stub emit failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }, 1500);
    } catch {
      // Never let a malformed raw stanza interrupt the socket
    }
  };

  const ws = (sock as unknown as { ws?: { on?: (event: string, fn: (n: RawWsStanza) => void) => void } }).ws;
  if (!ws?.on) return;
  for (const ev of ['CB:notification', 'CB:ib', 'CB:message']) {
    try {
      ws.on(ev, handleStanza);
    } catch {
      // Ignore if event binding unavailable
    }
  }
}

const resendAttempted = new Set<string>();

/**
 * Requests the primary phone to resend a withheld View-Once message using
 * `requestPlaceholderResend` or raw `sendPeerDataOperationMessage` (type 4).
 */
export async function requestViewOnceResendDirect(
  sock: WASocket,
  key: WAMessageKey,
  log: (message: string) => void = () => {}
): Promise<boolean> {
  try {
    const id = key?.id;
    if (!sock || !id || !key?.remoteJid || resendAttempted.has(id)) return false;
    resendAttempted.add(id);
    if (resendAttempted.size > 500) {
      const oldest = resendAttempted.values().next().value;
      if (oldest) resendAttempted.delete(oldest);
    }

    const reqKey: WAMessageKey = {
      remoteJid: key.remoteJid,
      id,
      fromMe: Boolean(key.fromMe),
      ...(key.participant ? { participant: key.participant } : {}),
    };

    const sockAny = sock as unknown as {
      requestPlaceholderResend?: (k: WAMessageKey) => Promise<unknown>;
      sendPeerDataOperationMessage?: (msg: {
        peerDataOperationRequestType: number;
        placeholderMessageResendRequest: Array<{ messageKey: WAMessageKey }>;
      }) => Promise<unknown>;
    };

    if (typeof sockAny.requestPlaceholderResend === 'function') {
      await sockAny.requestPlaceholderResend(reqKey);
      log(`placeholder resend requested for ${id} (requestPlaceholderResend)`);
      return true;
    }

    if (typeof sockAny.sendPeerDataOperationMessage === 'function') {
      await sockAny.sendPeerDataOperationMessage({
        peerDataOperationRequestType: 4, // PLACEHOLDER_MESSAGE_RESEND
        placeholderMessageResendRequest: [{ messageKey: reqKey }],
      });
      log(`placeholder resend requested for ${id} (peerDataOperation)`);
      return true;
    }
  } catch (err) {
    log(`placeholder resend failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return false;
}
