import type { VivMediaType } from '../utils/vivParser.ts';
import type { NewYearWishConfig } from '../utils/newYearWish.ts';
import type {
  AutoReactConfig,
  AutoReactLogEntry,
  WhatsAppGroupSummary,
} from '../utils/autoReact.ts';
import type {
  ChannelAutoReactConfig,
  ChannelAutoReactLogEntry,
  FollowedChannelSummary,
} from '../utils/channelAutoReact.ts';
import type { TagAllLogEntry } from '../utils/tagAll.ts';
import type {
  AntiDeleteConfig,
  AntiDeleteLogEntry,
} from '../utils/antiDelete.ts';
import type { SendStatusLogEntry } from '../utils/sendStatus.ts';
import type {
  AntiEditConfig,
  AntiEditLogEntry,
} from '../utils/antiEdit.ts';
import type {
  HiddenStatusState,
  PendingStatusItem,
  PendingStatusProgress,
  StatusAutomationConfig,
  StatusAutomationLogEntry,
} from '../utils/statusAutomation.ts';
import type {
  AutoReplyConfig,
  AutoReplyLogEntry,
} from '../utils/autoReply.ts';
import type { FakeTypingConfig } from '../utils/fakeTyping.ts';
import type { StickerLogEntry } from '../utils/stickers.ts';
import type {
  GreetingLogEntry,
  GroupGreetingsConfig,
} from '../utils/groupGreetings.ts';
import type { OfflineBackupSummary } from '../utils/offlineBackup.ts';
import type {
  GroupSecurityConfig,
  GroupSecurityLogEntry,
} from '../utils/groupSecurity.ts';
import type {
  ScheduledStatusItem,
  StatusPrivacySettings,
} from '../utils/statusScheduler.ts';
import type { MutedMemberRecord } from '../utils/groupMute.ts';
import type {
  LicenseConfig,
  SpamSettings,
  SpamStatusSnapshot,
} from '../utils/licenseConfig.ts';
import type { ConnectionFailureCategory } from '../utils/connectionRecovery.ts';

export type AppTabId =
  | 'dashboard'
  | 'pair'
  | 'groups'
  | 'notifications'
  | 'settings'
  | 'automation'
  | 'autoreply'
  | 'security'
  | 'vault'
  | 'channel_check'
  | 'broadcast'
  | 'users'
  | 'subscription'
  | 'affiliate'
  | 'guides'
  | 'admin'
  | 'company';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected'
  | 'error';

export type DeviceProfile = 'android' | 'ubuntu';

export interface DecryptedMediaRecord {
  id: string;
  timestamp: string;
  triggerWord: string;
  mediaType: VivMediaType;
  mimetype: string;
  filename: string;
  mediaUrl: string;
  sizeBytes: number;
  chatJid: string;
  chatLabel: string;
  senderJid: string;
  caption?: string;
  sourceMsgId?: string;
  dmStatus: 'sent' | 'failed' | 'skipped';
  deliveredTo?: string;
  dmError?: string;
  openedAt?: string;
}

export interface VivLogEntry {
  id: string;
  timestamp: string;
  status: 'decrypted' | 'ignored' | 'error';
  triggerWord?: string;
  triggerDeleted?: boolean;
  mediaType?: VivMediaType;
  sizeBytes?: number;
  chatJid: string;
  chatLabel?: string;
  senderJid: string;
  deliveredTo?: string;
  dmStatus?: 'sent' | 'failed' | 'skipped';
  dmError?: string;
  mediaUrl?: string;
  mimetype?: string;
  filename?: string;
  caption?: string;
  steps?: string[];
  detail: string;
}

export type SavedSessionStatus =
  | 'active'
  | 'reconnectable'
  | 'expired'
  | 'unverified';

export interface SavedSessionSummary {
  id: string;
  jid: string;
  name: string;
  phone: string;
  deviceProfile: DeviceProfile;
  lastConnectedAt: string | null;
  lastBackedUpAt: string;
  source: 'active' | 'archive';
  hasValidCreds: boolean;
  keyFileCount: number;
  status: SavedSessionStatus;
  statusDetail: string;
  canReconnectWithoutCode: boolean;
  pendingCommandsCount: number;
}

export interface WhatsAppStateSnapshot {
  status: WhatsAppConnectionStatus;
  socketLive: boolean;
  qrDataUrl: string | null;
  pairingCode: string | null;
  pairingTargetPhone: string | null;
  pairingConfirmedByServer: boolean;
  connectedUser: { jid: string; name: string } | null;
  hasSavedSession: boolean;
  hasEverConnected: boolean;
  savedSessions: SavedSessionSummary[];
  sessionsDiscovering: boolean;
  lastSessionDiscoveryAt: string | null;
  lastSessionDiscoveryError: string | null;
  removedFromPhone: boolean;
  lastConnectedAt: string | null;
  deviceProfile: DeviceProfile;
  browserProfile: string;
  storedMessageCount: number;
  vaultCount: number;
  lastError: string | null;
  vivAutoSendToDm?: boolean;
  listeningSince?: string | null;
  communityGroupStatus?: {
    status: 'idle' | 'checking' | 'joining' | 'joined' | 'skipped' | 'error';
    countdownSec: number | null;
    groupName: string | null;
    checkedAt?: string | null;
  };
  failureCategory?: ConnectionFailureCategory;
  disconnectReason?: string | null;
  retryAttempts?: number;
  nextRetryAt?: string | null;
  lastMessageProcessedAt?: string | null;
  lastRecoveryAt?: string | null;
  recoveryInProgress?: boolean;
  vivLogs: VivLogEntry[];
  decryptedMedia: DecryptedMediaRecord[];
  autoReactConfig: AutoReactConfig;
  groups: WhatsAppGroupSummary[];
  groupsLoading: boolean;
  groupsLastUpdatedAt: string | null;
  autoReactLogs: AutoReactLogEntry[];
  channels: FollowedChannelSummary[];
  channelsLoading: boolean;
  channelsLastError?: string | null;
  channelsLastUpdatedAt?: string | null;
  channelAutoReactConfig: ChannelAutoReactConfig;
  channelAutoReactLogs: ChannelAutoReactLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  antiDeleteConfig: AntiDeleteConfig;
  antiDeleteLogs: AntiDeleteLogEntry[];
  antiEditConfig: AntiEditConfig;
  antiEditLogs: AntiEditLogEntry[];
  statusAutomationConfig: StatusAutomationConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  statusHiddenState: HiddenStatusState;
  pendingStatuses: PendingStatusItem[];
  pendingStatusProcessing: PendingStatusProgress;
  autoReplyConfig: AutoReplyConfig;
  autoReplyLogs: AutoReplyLogEntry[];
  fakeTypingConfig: FakeTypingConfig;
  newYearWishConfig?: NewYearWishConfig;
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs: GreetingLogEntry[];
  groupSecurityConfig: GroupSecurityConfig;
  groupSecurityLogs: GroupSecurityLogEntry[];
  groupMutedMembers?: Record<string, MutedMemberRecord[]>;
  statusPrivacyConfig?: StatusPrivacySettings;
  scheduledStatuses: ScheduledStatusItem[];
  spamSettings: SpamSettings;
  spamStatus: SpamStatusSnapshot;
  licenseConfig: LicenseConfig;
  offlineBackup: OfflineBackupSummary;
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  waVersion: string | null;
  botUpdating: boolean;
  lastBotUpdateAt: string | null;
  lastBotUpdateSummary: string | null;
}

export function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour12: false });
  } catch {
    return iso;
  }
}

export function formatReadablePhone(jid: string | null | undefined): string {
  if (!jid) return 'Not linked';
  const raw = jid.split('@')[0]?.split(':')[0] ?? '';
  if (!raw) return jid;
  return /^\d+$/.test(raw) ? `+${raw}` : raw;
}

export function getUserInitials(name: string | null | undefined): string {
  if (!name || !name.trim()) return 'PH';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function getConnectionSummary(
  state: WhatsAppStateSnapshot,
  serverOnline: boolean
): { label: string; tone: 'connected' | 'pending' | 'error' | 'idle' } {
  if (!serverOnline) {
    return { label: 'Server Offline', tone: 'pending' };
  }
  if (state.status === 'connected' && state.socketLive) {
    return { label: 'Connected', tone: 'connected' };
  }
  if (state.status === 'connecting') {
    return {
      label: state.recoveryInProgress ? 'Recovering...' : 'Connecting...',
      tone: 'pending',
    };
  }
  if (state.status === 'qr') {
    return { label: 'Scan QR Code', tone: 'pending' };
  }
  if (state.status === 'pairing') {
    return { label: 'Enter Pairing Code', tone: 'pending' };
  }
  if (state.failureCategory === 'licence_expired') {
    return { label: 'Licence Expired', tone: 'error' };
  }
  if (
    state.failureCategory === 'auth_revoked' ||
    (state.removedFromPhone &&
      state.failureCategory !== 'none' &&
      state.failureCategory !== 'backup_unavailable' &&
      state.failureCategory !== 'network_interruption')
  ) {
    return { label: 'Unlinked — Re-pair Needed', tone: 'error' };
  }
  if (state.failureCategory === 'backup_unavailable') {
    return { label: 'Backup Unavailable', tone: 'error' };
  }
  if (state.failureCategory === 'connection_replaced') {
    return { label: 'Session Replaced', tone: 'pending' };
  }
  if (state.status === 'error') {
    return {
      label: state.failureCategory === 'wa_unavailable' ? 'WhatsApp Unavailable' : 'Connection Error',
      tone: 'error',
    };
  }
  if (state.hasSavedSession) {
    return {
      label:
        state.failureCategory === 'network_interruption'
          ? 'Network Interrupted'
          : 'Reconnecting Soon',
      tone: 'pending',
    };
  }
  return { label: 'Not Paired', tone: 'idle' };
}
