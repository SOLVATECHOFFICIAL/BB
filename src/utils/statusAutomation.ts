export const STATUS_LIKE_EMOJI = '💚';

export interface StatusAutomationConfig {
  autoViewEnabled: boolean;
  autoLikeEnabled: boolean;
  likeEmoji: string;
}

export interface StatusAutomationLogEntry {
  id: string;
  timestamp: string;
  posterJid: string;
  posterName: string;
  statusType: string;
  viewed: boolean;
  liked: boolean;
  emoji?: string;
  error?: string;
}

export const DEFAULT_STATUS_AUTOMATION_CONFIG: StatusAutomationConfig = {
  autoViewEnabled: false,
  autoLikeEnabled: false,
  likeEmoji: STATUS_LIKE_EMOJI,
};

export function isStatusBroadcastJid(jid?: string | null): boolean {
  return jid === 'status@broadcast';
}

export function sanitizeStatusAutomationConfig(
  patch: Partial<StatusAutomationConfig>,
  current: StatusAutomationConfig = DEFAULT_STATUS_AUTOMATION_CONFIG
): StatusAutomationConfig {
  const autoViewEnabled =
    typeof patch.autoViewEnabled === 'boolean'
      ? patch.autoViewEnabled
      : current.autoViewEnabled;

  // Auto-Like Status is strictly gated under Auto-View Status:
  // turning Auto-View OFF always turns Auto-Like OFF too.
  const requestedAutoLike =
    typeof patch.autoLikeEnabled === 'boolean'
      ? patch.autoLikeEnabled
      : current.autoLikeEnabled;
  const autoLikeEnabled = autoViewEnabled ? requestedAutoLike : false;

  // Status Like is always WhatsApp's green heart (💚), never an emoji reaction picker.
  return {
    autoViewEnabled,
    autoLikeEnabled,
    likeEmoji: STATUS_LIKE_EMOJI,
  };
}
