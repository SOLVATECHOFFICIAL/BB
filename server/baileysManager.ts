import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  type AnyMessageContent,
  type AuthenticationState,
  type BinaryNode,
  Browsers,
  BufferJSON,
  DisconnectReason,
  type DownloadableMessage,
  type GroupMetadata,
  type MessageRelayOptions,
  S_WHATSAPP_NET,
  USyncQuery,
  USyncUser,
  type WAMessage,
  type WAMessageKey,
  WAMessageStatus,
  WAMessageStubType,
  type WASocket,
  aesEncryptCTR,
  bytesToCrockford,
  decodeSyncdMutations,
  derivePairingCodeKey,
  downloadContentFromMessage,
  downloadExternalPatch,
  downloadMediaMessage,
  extractDeviceJids,
  extractSyncdPatches,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  isMissingKeyError,
  newLTHashState,
  generateWAMessage,
  generateWAMessageFromContent,
  getBinaryNodeChild,
  jidDecode,
  jidEncode,
  jidNormalizedUser,
  proto,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import {
  attachViewOnceFanoutHook,
  forceAndroidPlatform,
  installAndroidLoginHooks,
  pickAndroidCompanionBrowser,
  requestViewOnceResendDirect,
} from './baileysAndroidPatch.ts';
import {
  buildLinkPreviewForText,
  buildWhatsAppTextPayload,
  extractFirstHttpUrl,
  getRegisteredPrimaryOrigin,
} from './linkPreviewService.ts';
import pino from 'pino';
import QRCode from 'qrcode';
import { PHANTOM_BRAND, formatBrowserProfileLabel } from '../src/utils/branding.ts';
import { KeyedLaneDispatcher, resolveCommandLaneKey } from '../src/utils/commandDispatch.ts';
import { GroupMetadataCache } from '../src/utils/groupMetadataCache.ts';
import {
  buildChannelInviteUrl,
  formatChannelPhone,
  type ChannelCheckResult,
  type ChannelViewerRole,
} from '../src/utils/channelCheck.ts';
import {
  buildExpireCardText,
  buildOwnerCardText,
  buildPlansCardText,
  buildShareCardText,
  buildSignatureCardText,
  resolvePhantomPublicUrl,
  type LiveLicenseCardInput,
} from '../src/utils/brandCards.ts';
import { getAdminFirestore, isSuperAdminEmail } from './firebaseAdmin.ts';
import { getBankPaymentDetails, getPlans } from './subscriptionService.ts';
import {
  LIFETIME_PLAN_ID,
  LIFETIME_PLAN_NAME,
  type SubscriptionStatus,
} from '../src/utils/subscription.ts';
import {
  appendSharedWarningHistory,
  claimOfflineDmReviewDecision,
  appendSharedGroupMuteAudit,
  claimOfflineReviewDecision,
  claimRandomGroupAction,
  clearSharedGroupWarnings,
  finishOfflineDmReviewDecision,
  finishOfflineReviewDecision,
  getConnectedPhantomAdminJidsForGroup,
  getPendingOfflineDmReview,
  getPendingOfflineReview,
  getSharedGroupStatesBatch,
  hydrateOfflineDmReviewFromMongo,
  hydrateOfflineGroupReviewFromMongo,
  getSharedGroupState,
  incrementSharedGroupWarning,
  loadUserBotConfig,
  markOfflineDmReviewPromptPosted,
  markOfflineReviewPromptPosted,
  recordOfflineDmEvent,
  recordOfflineGroupViolation,
  registerConnectedPhantomBot,
  releaseRandomGroupAction,
  saveSharedGroupPatch,
  saveSharedGroupPatchDetailed,
  saveUserBotConfigPatch,
  subscribeSharedGroupUpdates,
  unregisterConnectedPhantomBot,
} from './groupSharedStateService.ts';
import {
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';
import { getUserAutoReplyHud } from './autoReplyHudService.ts';
import { areAutoReplyConfigsEqual, getActiveHudVersion } from '../src/utils/autoReplyHud.ts';
import {
  type ConnectionFailureCategory,
  classifyDisconnectReason,
  computeReconnectBackoffMs,
} from '../src/utils/connectionRecovery.ts';
import {
  OPEN_INVISIBLE_EDIT_CANDIDATES,
  type UnwrappedViewOnceMedia,
  type VivMediaType,
  buildViewOnceCaption,
  buildViewOnceMissingNotice,
  extractMessageText,
  extractOpenRemainderText,
  extractQuotedContext,
  hasDecryptableMediaKeys,
  hasRecoverableMediaKey,
  hasViewOnceWrapper,
  isDecryptedMediaExpired,
  isViewOnceMessagePayload,
  isVivCommand,
  mergeQuotedWithStoredMessage,
  normalizeOwnerDmJid,
  sanitizePhoneForPairing,
  unwrapContainer,
  unwrapViewOnceMedia,
} from '../src/utils/vivParser.ts';

installAndroidLoginHooks();

let cachedWaVersion: { version: [number, number, number]; fetchedAtMs: number } | null = null;
const WA_VERSION_CACHE_TTL_MS = 6 * 60 * 60_000;

async function withTimeLimit<T>(promise: Promise<T>, ms: number, fallback?: T): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T | undefined>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function getCachedLatestWaVersion(): Promise<[number, number, number] | undefined> {
  const now = Date.now();
  if (cachedWaVersion && now - cachedWaVersion.fetchedAtMs < WA_VERSION_CACHE_TTL_MS) {
    return cachedWaVersion.version;
  }
  try {
    const latest = await withTimeLimit(fetchLatestBaileysVersion(), 3_500);
    if (latest?.version) {
      cachedWaVersion = { version: latest.version, fetchedAtMs: now };
      return latest.version;
    }
  } catch {
    // Fall through to cached or default version
  }
  return cachedWaVersion?.version;
}
import {
  type AutoReactConfig,
  type AutoReactLogEntry,
  type AutoReactMode,
  MAX_AUTO_REACT_EMOJIS,
  type WhatsAppGroupSummary,
  evaluateAutoReactTrigger,
  extractMentionedJids,
  hasGroupBroadcastMention,
  isOwnerAdminInParticipants,
  parseEmojiPool,
  pickRandomEmoji,
} from '../src/utils/autoReact.ts';
import {
  extractMessageTextForReaction,
  pickSmartReactionEmoji,
} from '../src/utils/smartReaction.ts';
import {
  getCachedPaidAccessSummary,
  recordFirestoreRead,
  setCachedPaidAccess,
} from './subscriptionService.ts';
import { getFreeAccessStateSync } from './freeAccessService.ts';
import {
  DEFAULT_CHANNEL_REACT_EMOJIS,
  MAX_CHANNEL_REACT_LOGS,
  coerceChannelJid,
  createDefaultChannelAutoReactConfig,
  decodeBinaryNodeContentToText,
  extractChannelsDeepFromPayload,
  isChannelJid,
  isReactableChannelPost,
  normalizeChannelJid,
  parseMexSubscribedNewslettersPayload,
  pickChannelReactionEmoji,
  sanitizeChannelAutoReactConfig,
  shouldAutoReactToChannel,
  sortChannelsForDisplay,
  type ChannelAutoReactConfig,
  type ChannelAutoReactLogEntry,
  type FollowedChannelSummary,
} from '../src/utils/channelAutoReact.ts';
import {
  type TagAllLogEntry,
  buildTagAllMentions,
  buildVisibleTagAllText,
  getHideTagEditText,
  isFromConnectedAccount,
  isStrictOwnerCommandTrigger,
  parseGroupMentionCommand,
  shouldEditTagAllInPlace,
} from '../src/utils/tagAll.ts';
import {
  type AntiDeleteConfig,
  type AntiDeleteLogEntry,
  type ContactDirectoryEntry,
  buildAntiDeleteReport,
  buildBotMenuText,
  extractDeletedContent,
  isAntiDeleteEnabledForChat,
  parseMenuCommand,
  resolveSenderDisplay,
} from '../src/utils/antiDelete.ts';
import {
  type SendStatusLogEntry,
  extractQuotedRemoteJid,
  extractSendRemainderText,
  parseSendCommand,
  resolveSendTargetJid,
} from '../src/utils/sendStatus.ts';
import {
  BROADCAST_AVATAR_BATCH_SIZE,
  BROADCAST_CHAT_PAGE_SIZE,
  dedupeDirectContacts,
  extractDirectUserPhone,
  normalizeBroadcastKey,
  resolveDirectUserDisplayName,
  type BroadcastAudienceDirect,
  type BroadcastAudienceGroup,
  type BroadcastDirectChatsPage,
  type BroadcastRecipientItem,
  type BroadcastSkippedItem,
} from '../src/utils/broadcast.ts';
import { userDirectoryStore } from './userDirectoryStore.ts';
import {
  DEFAULT_FAKE_TYPING_CONFIG,
  FAKE_ONLINE_COUNTER_COOLDOWN_MS,
  FAKE_ONLINE_KEEPALIVE_MS,
  FAKE_ONLINE_THROTTLE_MS,
  FAKE_TYPING_AUTOREPLY_WAIT_MS,
  FAKE_TYPING_KEEPALIVE_MS,
  FAKE_TYPING_MAX_BURST_QUEUE,
  FAKE_TYPING_RESET_GAP_MS,
  applyFakeTypingPatch,
  classifyFakeTypingTrigger,
  formatFakeOnlineStatusReply,
  formatFakeTypingStatusReply,
  formatFakeTypingSummary,
  isGroupTagAllMatch,
  pickFakeTypingDurationMs,
  sanitizeFakeTypingConfig,
  splitFakeTypingDuration,
  type FakeTypingConfig,
} from '../src/utils/fakeTyping.ts';
import {
  DEFAULT_NEW_YEAR_WISH_CONFIG,
  MAX_CONCURRENT_NEW_YEAR_WISHES,
  NEW_YEAR_WISH_EDIT_DELAY_MS,
  buildNewYearWishSteps,
  formatNewYearWishStatusReply,
  hasNewYearWishKeywordHint,
  isLikelyObviousNewYearWish,
  isOneOnOneWishCandidateJid,
  sanitizeNewYearWishConfig,
  type NewYearWishConfig,
} from '../src/utils/newYearWish.ts';
import { getSeasonUpdateState } from './seasonUpdateService.ts';
import {
  type AntiEditConfig,
  type AntiEditLogEntry,
  buildAntiEditReport,
  extractEditedMessageText,
  extractMessageEditEvent,
  isAntiEditEnabledForChat,
} from '../src/utils/antiEdit.ts';
import {
  DEFAULT_HIDDEN_STATUS_STATE,
  DEFAULT_PENDING_STATUS_PROGRESS,
  DEFAULT_STATUS_AUTOMATION_CONFIG,
  MAX_PENDING_STATUSES,
  STATUS_EXPIRY_MS,
  STATUS_LIKE_EMOJI,
  type HiddenStatusCollectionDiagnostic,
  type HiddenStatusContact,
  type HiddenStatusKeyRequestStatus,
  type HiddenStatusRecentDecision,
  type HiddenStatusScanDiagnostics,
  type HiddenStatusState,
  type PendingStatusItem,
  type PendingStatusProgress,
  type StatusAutomationConfig,
  type StatusAutomationLogEntry,
  type UserStatusMuteMutationLike,
  buildHiddenStatusStateSummary,
  classifyIncomingStatus,
  extractContactRecordsFromMutations,
  extractUserStatusMuteChangesFromMutations,
  inspectAppStateMutationMeta,
  isPendingStatusExpired,
  isPosterHiddenFromAutomation,
  isStatusBroadcastJid,
  normalizeStatusContactJid,
  prunePendingStatuses,
  sanitizeExemptedHiddenJids,
  sanitizeStatusAutomationConfig,
  validateHiddenStatusExemptionUpdate,
} from '../src/utils/statusAutomation.ts';
import {
  DEFAULT_AUTO_REPLY_CONFIG,
  MAX_AUTO_REPLY_RULES,
  type AutoReplyConfig,
  type AutoReplyLogEntry,
  type AutoReplyRule,
  findAutoReplyRuleConflict,
  isBotMentionedInJids,
  matchAutoReplyRule,
  normalizeParticipantId,
  sanitizeAutoReplyConfig,
  sanitizeAutoReplyRule,
} from '../src/utils/autoReply.ts';
import {
  type StickerLogEntry,
  type StickerOriginalRecord,
  canChatCarryStickerSound,
  extractStickerRemainderText,
  findStickerOriginal,
  isAnimatedGifMedia,
  isSupportedStickerAudioBuffer,
  normalizeFileSha256Hex,
  parseStickerCommand,
  resolveMediaExtFromMime,
  validateStickerTarget,
} from '../src/utils/stickers.ts';
import {
  classifyGroupParticipantsUpdateResults,
  evaluateGroupCommandPermission,
  formatAntiStatusMessage,
  isJidAdminInParticipants,
  resolveLiveGroupRoles,
  type LiveGroupRoleSnapshot,
  type VerifiedGroupParticipantsUpdateResult,
} from '../src/utils/commandPermissions.ts';
import {
  DEFAULT_GROUP_GREETINGS_CONFIG,
  type GreetingAction,
  type GreetingLogEntry,
  type GreetingSyncLedgerEntry,
  type GroupGreetingSettings,
  type GroupGreetingsConfig,
  type PendingGreetingEvent,
  buildGreetingBatchPlans,
  clampBatchWindowSeconds,
  createDefaultGroupGreetingSettings,
  diffGroupParticipants,
  evaluateGreetingAdminAccess,
  isGroupGreetingFullyEnabled,
  isParticipantRecentlyGreeted,
  normalizeAdminJid,
  pruneGreetingLedger,
  sanitizeGroupGreetingSettings,
  sanitizeGroupGreetingsConfig,
} from '../src/utils/groupGreetings.ts';
import {
  BACKUP_WINDOW_SECONDS,
  DEFAULT_OFFLINE_BACKUP_CONFIG,
  type OfflineBackupConfig,
  type OfflineBackupSummary,
  buildBackupSummaryText,
  hasTimestampedId,
  isWithinBackupWindowMs,
  isWithinBackupWindowSeconds,
  pruneTimestampedIds,
  sanitizeOfflineBackupConfig,
  toOfflineBackupSummary,
} from '../src/utils/offlineBackup.ts';
import {
  convertAudioForStatusVoiceNote,
  convertImageToFullSticker,
  convertStickerToMedia,
  convertVideoToAnimatedSticker,
  repackStickerWebp,
  trimVideoForStatus,
} from './mediaConverter.ts';
import {
  assessGroupReportWithAi,
  assessProfileGenderWithAi,
  runAiAssistant,
  runImageOcr,
  verifyNewYearWishWithAi,
} from './geminiService.ts';
import {
  type AvatarGender,
  type FormerAdminRecord,
  type GroupActivityStats,
  type GroupCountryStat,
  type GroupReportAssessment,
  type MutualGroupSummary,
  type ProfileAssessment,
  type ProfileGroupBatchItem,
  type ProfileGroupEntry,
  buildLocalGroupReport,
  buildLocalProfileAssessment,
  buildProfileGroupBatches,
  buildSafetyTrustNote,
  computeGenderConfidence,
  computeModerationRatio,
  computePeakWindowAndEnergy,
  computeStrictnessProfile,
  computeUserActivityStats,
  extractProfileLocationClues,
  extractRulesFromDescription,
  extractTopKeywords,
  formatActivityBreakdownLine,
  formatFullGroupReportMessage,
  formatFullProfileReportMessage,
  formatGroupInfoCard,
  formatProfileCard,
  formatRelativeUpdateAge,
  getLocalTimeHintFromDialCode,
  inferAvatarGenderHeuristic,
  inferLanguageRegionHint,
  inferUserPersonaHint,
  recordFormerAdmin,
  removeFormerAdmin,
  resolveCarrierFromPhone,
  resolveCountryFromPhone,
} from '../src/utils/profileCards.ts';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  DEFAULT_UNIFIED_MODERATION_POLICY,
  MAX_WARNING_HISTORY_ENTRIES,
  SpamIncidentTracker,
  type GroupSecurityConfig,
  type GroupSecurityLogEntry,
  type GroupSecuritySettings,
  type ParsedUtilityCommand,
  type UnifiedModerationPolicy,
  type WarningHistoryEntry,
  type WarningSource,
  buildModerationNotice,
  buildOfflineDmReviewPromptMessage,
  buildOfflineReviewPromptMessage,
  createDefaultGroupSecurityConfig,
  detectDisallowedLink,
  WARN_LIMIT_REMOVAL_DELAY_MS,
  buildWarnLimitChangeNotice,
  findOverLimitMembers,
  formatDurationMs,
  formatGroupAge,
  getRogueBotReason,
  hasGroupStatusMention,
  isLikelyRogueBotMessage,
  mergeWarningHistory,
  normalizeWarningHistory,
  parseExtendedCommand,
  parseOfflineReviewCommand,
  sanitizeGroupSecurityConfig,
  sanitizeGroupSecuritySettings,
  sanitizeUnifiedModerationPolicy,
} from '../src/utils/groupSecurity.ts';
import {
  DEFAULT_STATUS_FONT,
  DEFAULT_STATUS_PRIVACY_SETTINGS,
  MAX_STATUS_AUDIENCE,
  MAX_STATUS_MEDIA_SECONDS,
  MAX_STATUS_VOICE_SECONDS,
  type ScheduledStatusItem,
  type ScheduledStatusMediaType,
  type StatusPrivacySettings,
  buildStatusJidList,
  extractStatusPrivacyFromMutations,
  formatCountdown,
  formatStatusPrivacySummary,
  inferAudioExtension,
  isAudioDocumentMeta,
  isScheduleLocked,
  parseBaileysStatusPrivacyAction,
  parseInstantStatusCommand,
  parseScheduleCommand,
  resolveStatusBackgroundColor,
  sanitizeStatusPrivacySettings,
  validateScheduleTimestamp,
  verifyAndFilterStatusAudienceByPrivacy,
} from '../src/utils/statusScheduler.ts';
import {
  MUTE_LATE_APOLOGY_MS,
  MUTE_READD_BATCH_SIZE,
  MUTE_READD_COUNTDOWN_SECONDS,
  MUTE_READD_MAX_ATTEMPTS,
  MUTE_READD_SPACE_MS,
  MUTE_SNAPSHOT_TTL_MS,
  type MuteAuditAction,
  type MuteAuditEntry,
  type MuteAuditReason,
  type MuteListSnapshot,
  type MuteSnapshotEntry,
  type MutedMemberRecord,
  type PendingMuteReAddRecord,
  buildMuteAppliedMessage,
  buildMuteCanonicalKey,
  buildMuteInGroupGreetingMessages,
  buildMuteUnmutedBatchMessages,
  buildMutedListMessage,
  chunkMuteReAddBatch,
  findMutedMemberKey,
  formatMuteRemainingMs,
  freezeMutedMember,
  getMuteRemainingMs,
  isMentioningAllToken,
  isMuteExpired,
  isParticipantInGroupList,
  normalizeMuteDigits,
  normalizeMuteJid,
  parseMuteCommandArgs,
  parseUnmuteCommandArgs,
  resolveMuteReAddJid,
  resolveUnmuteSelection,
  sanitizeMutedMembersMap,
  sanitizePendingMuteReAddsMap,
  unfreezeMutedMember,
} from '../src/utils/groupMute.ts';
import {
  DEFAULT_LICENSE_CONFIG,
  DEFAULT_SPAM_SETTINGS,
  type LicenseConfig,
  type SpamSettings,
  type SpamStatusSnapshot,
  clampSpamDelayMs,
  sanitizeLicenseConfig,
} from '../src/utils/licenseConfig.ts';

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'pairing'
  | 'connected'
  | 'error';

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
  dmStatus: 'sent' | 'failed' | 'skipped';
  deliveredTo?: string;
  dmError?: string;
  sourceMsgId?: string;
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

export type DeviceProfile = 'android' | 'ubuntu';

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

interface SessionsIndexData {
  hasEverConnected: boolean;
  sessions: SavedSessionSummary[];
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
  fakeTypingConfig: FakeTypingConfig;
  newYearWishConfig?: NewYearWishConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  statusHiddenState: HiddenStatusState;
  pendingStatuses: PendingStatusItem[];
  pendingStatusProcessing: PendingStatusProgress;
  autoReplyConfig: AutoReplyConfig;
  autoReplyLogs: AutoReplyLogEntry[];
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

export interface BotUpdateReport {
  updatedAt: string;
  waVersion: string | null;
  previousWaVersion: string | null;
  waVersionChanged: boolean;
  socketSoftReconnected: boolean;
  groupsSynced: number;
  contactsCount: number;
  commandsActive: number;
  sessionKeptAlive: boolean;
  diskCodeNewer: boolean;
  summary: string;
}

type StateListener = (snapshot: WhatsAppStateSnapshot) => void;

export interface BaileysManagerOptions {
  ownerUid?: string;
  baseDir?: string;
  autoInit?: boolean;
  /** When false, loads saved config/profile/store without auto-opening a socket on construct. */
  autoStartSocket?: boolean;
}

interface BaileysPaths {
  AUTH_DIR: string;
  SESSIONS_ARCHIVE_DIR: string;
  SESSIONS_INDEX_PATH: string;
  MSG_STORE_PATH: string;
  VO_VAULT_PATH: string;
  VIV_LOGS_PATH: string;
  AUTO_REACT_CONFIG_PATH: string;
  CHANNEL_AUTO_REACT_CONFIG_PATH: string;
  CHANNELS_CACHE_PATH: string;
  ANTI_DELETE_CONFIG_PATH: string;
  ANTI_DELETE_LOGS_PATH: string;
  ANTI_EDIT_CONFIG_PATH: string;
  ANTI_EDIT_LOGS_PATH: string;
  STATUS_AUTOMATION_CONFIG_PATH: string;
  STATUS_HIDDEN_EXEMPTIONS_PATH: string;
  STATUS_HIDDEN_JIDS_PATH: string;
  AUTO_REPLY_CONFIG_PATH: string;
  GROUP_GREETINGS_CONFIG_PATH: string;
  GROUP_PARTICIPANTS_SNAPSHOT_PATH: string;
  GREETING_LEDGER_PATH: string;
  GREETING_LOGS_PATH: string;
  OFFLINE_BACKUP_CONFIG_PATH: string;
  GROUP_SECURITY_CONFIG_PATH: string;
  GROUP_SECURITY_LOGS_PATH: string;
  SCHEDULED_STATUSES_PATH: string;
  SPAM_SETTINGS_PATH: string;
  LICENSE_CONFIG_PATH: string;
  CONTACTS_CACHE_PATH: string;
  DECRYPTED_MEDIA_DIR: string;
  DECRYPTED_MEDIA_INDEX_PATH: string;
  STICKER_ORIGINALS_DIR: string;
  STICKER_ORIGINALS_INDEX_PATH: string;
  PROFILE_PATH: string;
}

function createBaileysPaths(baseDir?: string): BaileysPaths {
  const authDir = baseDir
    ? path.resolve(baseDir, 'auth')
    : path.resolve(process.cwd(), '.baileys_auth');
  const archiveDir = baseDir
    ? path.resolve(baseDir, 'sessions')
    : path.resolve(process.cwd(), '.baileys_sessions');
  return {
    AUTH_DIR: authDir,
    SESSIONS_ARCHIVE_DIR: archiveDir,
    SESSIONS_INDEX_PATH: path.resolve(archiveDir, 'index.json'),
    MSG_STORE_PATH: path.resolve(authDir, 'msg-store.json'),
    VO_VAULT_PATH: path.resolve(authDir, 'vo-vault.json'),
    VIV_LOGS_PATH: path.resolve(authDir, 'viv-logs.json'),
    AUTO_REACT_CONFIG_PATH: path.resolve(authDir, 'auto-react.json'),
    CHANNEL_AUTO_REACT_CONFIG_PATH: path.resolve(authDir, 'channel-auto-react.json'),
    CHANNELS_CACHE_PATH: path.resolve(authDir, 'channels.json'),
    ANTI_DELETE_CONFIG_PATH: path.resolve(authDir, 'anti-delete.json'),
    ANTI_DELETE_LOGS_PATH: path.resolve(authDir, 'anti-delete-logs.json'),
    ANTI_EDIT_CONFIG_PATH: path.resolve(authDir, 'anti-edit.json'),
    ANTI_EDIT_LOGS_PATH: path.resolve(authDir, 'anti-edit-logs.json'),
    STATUS_AUTOMATION_CONFIG_PATH: path.resolve(authDir, 'status-automation.json'),
    STATUS_HIDDEN_EXEMPTIONS_PATH: path.resolve(authDir, 'status-hidden-exemptions.json'),
    STATUS_HIDDEN_JIDS_PATH: path.resolve(authDir, 'status-hidden-jids.json'),
    AUTO_REPLY_CONFIG_PATH: path.resolve(authDir, 'auto-reply.json'),
    GROUP_GREETINGS_CONFIG_PATH: path.resolve(authDir, 'group-greetings.json'),
    GROUP_PARTICIPANTS_SNAPSHOT_PATH: path.resolve(authDir, 'group-participants-snapshot.json'),
    GREETING_LEDGER_PATH: path.resolve(authDir, 'greeting-ledger.json'),
    GREETING_LOGS_PATH: path.resolve(authDir, 'greeting-logs.json'),
    OFFLINE_BACKUP_CONFIG_PATH: path.resolve(authDir, 'offline-backup.json'),
    GROUP_SECURITY_CONFIG_PATH: path.resolve(authDir, 'group-security.json'),
    GROUP_SECURITY_LOGS_PATH: path.resolve(authDir, 'group-security-logs.json'),
    SCHEDULED_STATUSES_PATH: path.resolve(authDir, 'scheduled-statuses.json'),
    SPAM_SETTINGS_PATH: path.resolve(authDir, 'spam-settings.json'),
    LICENSE_CONFIG_PATH: path.resolve(authDir, 'license-config.json'),
    CONTACTS_CACHE_PATH: path.resolve(authDir, 'contacts.json'),
    DECRYPTED_MEDIA_DIR: path.resolve(authDir, 'decrypted_media'),
    DECRYPTED_MEDIA_INDEX_PATH: path.resolve(authDir, 'decrypted-media.json'),
    STICKER_ORIGINALS_DIR: path.resolve(authDir, 'sticker_originals'),
    STICKER_ORIGINALS_INDEX_PATH: path.resolve(authDir, 'sticker-originals.json'),
    PROFILE_PATH: path.resolve(authDir, 'profile.json'),
  };
}

const MAX_ARCHIVED_SESSIONS = 10;
const SESSION_PROBE_TIMEOUT_MS = 8500;
const MAX_GROUP_SECURITY_LOGS = 60;
const MAX_SCHEDULED_STATUSES = 40;
const MAX_GREETING_LOGS = 50;
const MAX_STORED_MESSAGES = 1200;
const MAX_VAULT_MESSAGES = 2000;
const MAX_DECRYPTED_MEDIA = 100;
const MAX_DECRYPTED_MEDIA_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MB cap per user
const MAX_STICKER_ORIGINALS = 60;
const MAX_STICKER_ORIGINALS_TOTAL_BYTES = 250 * 1024 * 1024;
const MAX_AUTO_REACT_LOGS = 40;
const MAX_TAG_ALL_LOGS = 25;
const MAX_ANTI_DELETE_LOGS = 50;
const MAX_ANTI_EDIT_LOGS = 50;
const MAX_STATUS_AUTOMATION_LOGS = 40;
const MAX_AUTO_REPLY_LOGS = 40;
const MAX_SEND_STATUS_LOGS = 30;
const MAX_STICKER_LOGS = 30;
const MAX_CONTACTS_CACHE = 1_000_000;
const STATUS_SYNC_MAX_APP_STATE_PAGES = 500;
const STATUS_DEVICE_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours so 300k+ pre-warm stays fresh

function createLongTtlDeviceCache(ttlMs = STATUS_DEVICE_CACHE_TTL_MS) {
  const store = new Map<string, { value: unknown; expiresAt: number }>();
  const get = <T>(key: string): T | undefined => {
    const hit = store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    return hit.value as T;
  };
  const set = (key: string, value: unknown): void => {
    store.set(key, { value, expiresAt: Date.now() + ttlMs });
  };
  return {
    get,
    set,
    del: (key: string) => {
      store.delete(key);
    },
    flushAll: () => {
      store.clear();
    },
    mget: (keys: string[]) => {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        const val = get(k);
        if (val !== undefined) out[k] = val;
      }
      return out;
    },
    mset: (entries: Array<{ key: string; value: unknown }>) => {
      for (const entry of entries) {
        if (entry?.key) set(entry.key, entry.value);
      }
    },
    close: () => {
      store.clear();
    },
  };
}
const logger = pino({ level: 'silent' });

function browserLabelFor(profile: DeviceProfile): string {
  return formatBrowserProfileLabel(profile);
}

const CANONICAL_PAIRING_PLATFORMS: ReadonlyArray<{ id: string; display: string }> = [
  { id: '1', display: 'Chrome (Ubuntu)' },
  { id: '1', display: 'Chrome (Mac OS)' },
];

export function formatWhatsAppPairingError(code: string, text: string): string {
  const normalizedCode = String(code ?? '').trim();
  const normalizedText = String(text ?? '').trim().toLowerCase();
  if (normalizedCode === '429' || normalizedText.includes('rate-overlimit')) {
    return 'WhatsApp temporarily rate-limited pairing requests for this number. Wait a few minutes and try again.';
  }
  if (
    normalizedCode === '404' ||
    normalizedText.includes('item-not-found') ||
    normalizedText.includes('not-registered')
  ) {
    return 'WhatsApp could not find an active account for this phone number. Check your country code and confirm WhatsApp or WhatsApp Business is active on it.';
  }
  if (normalizedCode === '400' || normalizedText.includes('bad-request')) {
    return `WhatsApp rejected the pairing handshake (400${text ? `: ${text}` : ''}). Wait a moment and try again, or switch to Web Code / QR Code.`;
  }
  if (normalizedCode === '401' || normalizedText.includes('not-authorized')) {
    return `WhatsApp rejected the pairing authorization (401${text ? `: ${text}` : ''}). Clear the session and try again.`;
  }
  if (normalizedCode === '405' || normalizedCode === '406') {
    return 'WhatsApp blocked this pairing attempt. Wait a moment and try again or use QR Code.';
  }
  if (normalizedCode === '408' || normalizedText.includes('timed out')) {
    return 'WhatsApp servers took too long to respond. Wait a moment and try again.';
  }
  return `WhatsApp rejected the pairing request (${normalizedCode || 'server error'}${text ? `: ${text}` : ''}).`;
}

export function isWhatsAppRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const record = err as {
    output?: { statusCode?: number };
    data?: number | string;
    message?: string;
  };
  if (record.output?.statusCode === 429 || record.data === 429 || record.data === '429') {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /rate-overlimit|rate_overlimit|too many requests|429/i.test(msg);
}

export function formatWhatsAppConnectionError(err: unknown, fallback: string): string {
  if (isWhatsAppRateLimitError(err)) {
    return 'WhatsApp temporarily rate-limited requests. Waiting briefly before retrying automatically.';
  }
  const raw = (err instanceof Error ? err.message : String(err ?? '')).trim();
  if (!raw) return fallback;
  if (/failed to find key\s+["'][^"']+["']\s+to decode/i.test(raw)) {
    return 'Your phone has not shared the sync keys for this data yet. Refresh later or re-link WhatsApp.';
  }
  if (/^timed?\s*out$|timeout|ETIMEDOUT/i.test(raw)) {
    return 'WhatsApp servers took too long to respond. Please try again in a moment.';
  }
  if (/^(?:Connection Closed|Stream Errored|Precondition Required)$/i.test(raw)) {
    return 'WhatsApp connection was briefly interrupted. Reconnecting automatically...';
  }
  if (/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up)\b/i.test(raw)) {
    return 'Network connection was interrupted. Please try again shortly.';
  }
  if (/\bgql_err\b|\biq_error\b|xwa2_newsletter/i.test(raw)) {
    return fallback;
  }
  return raw;
}

function formatPairingCode(code: string): string {
  const clean = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function normalizeSessionIdFromJid(jid: string): string {
  const clean = jid.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!clean) return 'session_unknown';
  return clean.slice(0, 72);
}

function formatPhoneLabelFromJid(jid: string): string {
  const raw = jid.split('@')[0]?.split(':')[0] ?? '';
  if (!raw) return jid || 'Unknown';
  return /^\d+$/.test(raw) ? `+${raw}` : raw;
}

function isSafeWorkspaceSubdir(targetDir: string): boolean {
  const root = path.resolve(process.cwd()) + path.sep;
  return path.resolve(targetDir).startsWith(root);
}

function isSessionMediaDir(entryName: string): boolean {
  return entryName === 'decrypted_media' || entryName === 'sticker_originals';
}

function isBotCommandText(text: string): boolean {
  if (!text || !text.trim()) return false;
  return Boolean(
    parseMenuCommand(text) ||
      parseSendCommand(text) ||
      parseInstantStatusCommand(text) ||
      parseStickerCommand(text) ||
      parseGroupMentionCommand(text) ||
      isVivCommand(text)
  );
}

let cachedNewYearMediaPromise: Promise<{
  loopMp4: Buffer | null;
  cardJpg: Buffer | null;
  thumbJpg: Buffer | null;
}> | null = null;

function loadNewYear2027MediaBuffers(): Promise<{
  loopMp4: Buffer | null;
  cardJpg: Buffer | null;
  thumbJpg: Buffer | null;
}> {
  if (!cachedNewYearMediaPromise) {
    cachedNewYearMediaPromise = (async () => {
      const assetsDir = path.resolve(process.cwd(), 'public', 'assets');
      const [loopMp4, cardJpg, thumbJpg] = await Promise.all([
        fs.readFile(path.join(assetsDir, 'newyear-2027-loop.mp4')).catch(() => null),
        fs.readFile(path.join(assetsDir, 'newyear-2027-card.jpg')).catch(() => null),
        fs.readFile(path.join(assetsDir, 'newyear-2027-thumb.jpg')).catch(() => null),
      ]);
      return { loopMp4, cardJpg, thumbJpg };
    })();
  }
  return cachedNewYearMediaPromise;
}

export class BaileysManager {
  public readonly ownerUid: string;
  private readonly paths: BaileysPaths;
  private disposed = false;
  private sock: WASocket | null = null;
  private status: WhatsAppConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private pairingCode: string | null = null;
  private pairingTargetPhone: string | null = null;
  private pairingConfirmedByServer = false;
  private connectedUser: { jid: string; name: string } | null = null;
  private hasSavedSession = false;
  private readonly commandDispatcher = new KeyedLaneDispatcher({
    onError: (laneKey, err) => {
      const detail = err instanceof Error ? err.message : String(err);
      console.warn('[command-lane] task failed:', { laneKey, detail });
    },
  });
  private readonly brandImageCache = new Map<'logo' | 'og', Buffer>();
  private authStateUpdateListener: (() => void) | null = null;
  private sessionLifecycleListener: {
    onRevoked?: (reason: string) => void;
    onConnected?: () => void;
    onExpiredPause?: (reason: string) => void;
  } | null = null;

  public setAuthStateUpdateListener(listener: (() => void) | null): void {
    this.authStateUpdateListener = listener;
  }

  public setSessionLifecycleListener(
    listener: {
      onRevoked?: (reason: string) => void;
      onConnected?: () => void;
      onExpiredPause?: (reason: string) => void;
    } | null
  ): void {
    this.sessionLifecycleListener = listener;
  }

  private async runCommandWithLoadingReaction(
    msg: WAMessage,
    task: () => Promise<void> | void
  ): Promise<void> {
    const sock = this.sock;
    const rawKey = msg.key;
    const canReact = Boolean(sock && rawKey?.remoteJid && rawKey?.id && this.isSocketLive());
    const reactKey: WAMessageKey | null = canReact
      ? {
          remoteJid: rawKey.remoteJid,
          id: rawKey.id,
          fromMe: Boolean(rawKey.fromMe),
          ...(rawKey.participant ? { participant: rawKey.participant } : {}),
        }
      : null;
    const jid = reactKey?.remoteJid || '';

    let reactChain: Promise<void> = Promise.resolve();
    const queueReact = (emoji: string): Promise<void> => {
      if (!sock || !reactKey || !jid || this.disposed) return Promise.resolve();
      const next = reactChain.then(async () => {
        if (this.disposed || this.sock !== sock || !this.isSocketLive()) return;
        try {
          await sock.sendMessage(jid, { react: { text: emoji, key: reactKey } });
        } catch {
          // Never let a transient reaction failure interrupt command execution
        }
      });
      reactChain = next;
      return next;
    };

    let active = true;
    let flip = false;
    let pulseCount = 0;
    const MAX_PULSES = 5;
    let pulseTimer: NodeJS.Timeout | null = null;
    const schedulePulse = () => {
      if (
        !active ||
        !reactKey ||
        pulseCount >= MAX_PULSES ||
        this.disposed ||
        this.sock !== sock ||
        !this.isSocketLive()
      ) {
        return;
      }
      pulseTimer = setTimeout(() => {
        if (pulseTimer) {
          this.commandReactionTimers.delete(pulseTimer);
          pulseTimer = null;
        }
        if (!active || this.disposed || this.sock !== sock || !this.isSocketLive()) return;
        pulseCount += 1;
        flip = !flip;
        void queueReact(flip ? '⌛' : '⏳').finally(() => {
          schedulePulse();
        });
      }, 2500);
      if (typeof pulseTimer.unref === 'function') pulseTimer.unref();
      this.commandReactionTimers.add(pulseTimer);
    };

    if (reactKey) {
      // Instantly react with loading emoji on EVERY command (non-blocking)
      void queueReact('⏳');
      schedulePulse();
    }

    let succeeded = true;
    try {
      await task();
    } catch (err) {
      succeeded = false;
      throw err;
    } finally {
      active = false;
      if (pulseTimer) {
        clearTimeout(pulseTimer);
        this.commandReactionTimers.delete(pulseTimer);
        pulseTimer = null;
      }
      if (reactKey) {
        // Fire-and-forget so slow reaction acks never stall the user's command lane
        void queueReact(succeeded ? '✅' : '❌');
        const clearTimer = setTimeout(() => {
          this.commandReactionTimers.delete(clearTimer);
          void queueReact('');
        }, 5000);
        if (typeof clearTimer.unref === 'function') clearTimer.unref();
        this.commandReactionTimers.add(clearTimer);
      }
    }
  }

  private dispatchForUser(
    msg: WAMessage,
    task: () => Promise<void> | void,
    laneTag?: string | null
  ): void {
    const laneKey = resolveCommandLaneKey({
      chatJid: msg.key?.remoteJid,
      senderJid: msg.key?.participant || msg.key?.remoteJid,
      messageId: msg.key?.id,
      scope: 'command',
      laneTag,
    });
    void this.commandDispatcher.dispatch(laneKey, () =>
      this.runCommandWithLoadingReaction(msg, task)
    );
  }

  private dispatchBackground(msg: WAMessage, task: () => Promise<void> | void): void {
    const laneKey = resolveCommandLaneKey({
      chatJid: msg.key?.remoteJid,
      messageId: msg.key?.id,
      scope: 'background',
    });
    void this.commandDispatcher.dispatch(laneKey, task);
  }

  public async hasLocalRegisteredCreds(): Promise<boolean> {
    const credsPath = path.resolve(this.paths.AUTH_DIR, 'creds.json');
    if (!(await fileExists(credsPath))) return false;
    try {
      const raw = await fs.readFile(credsPath, 'utf8');
      const parsed = JSON.parse(raw) as { registered?: boolean };
      return Boolean(parsed.registered);
    } catch {
      return false;
    }
  }

  public markRevokedFromMetadata(reason?: string | null): void {
    const detail =
      reason?.trim() ||
      'Your previous WhatsApp session was logged out or removed from Linked Devices and cannot be restored. Start a fresh pairing below using your registered phone number or QR code.';
    this.hasSavedSession = false;
    this.removedFromPhone = true;
    this.status = 'disconnected';
    this.failureCategory = 'auth_revoked';
    this.disconnectReason = detail;
    this.pairingCode = null;
    this.pairingTargetPhone = null;
    this.pairingConfirmedByServer = false;
    this.lastError = detail;
    this.emitState();
  }

  public getOwnerUid(): string {
    return this.ownerUid;
  }

  public getAuthDir(): string {
    return this.paths.AUTH_DIR;
  }

  public getArchiveDir(): string {
    return this.paths.SESSIONS_ARCHIVE_DIR;
  }

  public async shutdown(): Promise<void> {
    this.disposed = true;
    this.manualDisconnect = true;
    this.spamActiveAbort = true;
    this.pendingStatusAbort = true;
    void userDirectoryStore.flushUser(this.ownerUid);
    this.fakeTypingChatQueues.clear();
    this.fakeTypingInstantActive.clear();
    this.fakeTypingActivePulses.clear();
    this.newYearWishClaimedContacts.clear();
    if (this.statusSchedulerTimer) {
      clearInterval(this.statusSchedulerTimer);
      this.statusSchedulerTimer = null;
    }
    if (this.muteExpiryTimer) {
      clearInterval(this.muteExpiryTimer);
      this.muteExpiryTimer = null;
    }
    for (const t of this.muteReAddTimers.values()) {
      clearTimeout(t);
    }
    this.muteReAddTimers.clear();
    for (const t of this.commandReactionTimers.values()) {
      clearTimeout(t);
    }
    this.commandReactionTimers.clear();
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.expiryGuardTimer) {
      clearInterval(this.expiryGuardTimer);
      this.expiryGuardTimer = null;
    }
    for (const t of this.offlineReviewTimers.values()) {
      clearTimeout(t);
    }
    this.offlineReviewTimers.clear();
    if (this.dmOfflineReviewTimer) {
      clearTimeout(this.dmOfflineReviewTimer);
      this.dmOfflineReviewTimer = null;
    }
    unregisterConnectedPhantomBot(this.ownerUid);
    if (this.sharedGroupUnsubscribe) {
      this.sharedGroupUnsubscribe();
      this.sharedGroupUnsubscribe = null;
    }
    if (this.storePersistTimer) {
      clearTimeout(this.storePersistTimer);
      this.storePersistTimer = null;
      await this.persistMessageStore().catch(() => undefined);
    }
    if (this.contactsPersistTimer) {
      clearTimeout(this.contactsPersistTimer);
      this.contactsPersistTimer = null;
      await this.persistContactsCache(true).catch(() => undefined);
    }
    if (this.mongoContactsPendingTimer) {
      clearTimeout(this.mongoContactsPendingTimer);
      this.mongoContactsPendingTimer = null;
      await this.persistContactsCache(true).catch(() => undefined);
    }
    if (this.groupRefreshTimer) {
      clearTimeout(this.groupRefreshTimer);
      this.groupRefreshTimer = null;
    }
    if (this.emitStateTimer) {
      clearTimeout(this.emitStateTimer);
      this.emitStateTimer = null;
    }
    for (const timer of this.pendingWarnLimitTimers.values()) clearTimeout(timer);
    this.pendingWarnLimitTimers.clear();
    for (const timer of this.greetingFlushTimers.values()) clearTimeout(timer);
    this.greetingFlushTimers.clear();
    this.listeners.clear();
    this.commandDispatcher.clear();
    this.brandImageCache.clear();
    this.authStateUpdateListener = null;
    await this.teardownSocket(true).catch(() => undefined);
  }

  public async updateBotProfilePicture(customImagePath?: string): Promise<{ ok: boolean; detail: string }> {
    const sock = this.sock;
    const rawMeJid = this.connectedUser?.jid || sock?.user?.id;
    if (!sock || !rawMeJid || !this.isSocketLive()) {
      return { ok: false, detail: 'Connect WhatsApp first to update the bot profile picture.' };
    }
    const meJid = String(rawMeJid);
    const targetPath = customImagePath
      ? path.resolve(customImagePath)
      : path.resolve(process.cwd(), PHANTOM_BRAND.logoRepoPath);
    if (!isSafeWorkspaceSubdir(targetPath)) {
      return { ok: false, detail: 'Invalid logo asset path.' };
    }
    const logoBuf = await fs.readFile(targetPath);
    const normalizedJid = meJid ? normalizeOwnerDmJid(meJid) : meJid;
    if (!normalizedJid) {
      return { ok: false, detail: 'Valid WhatsApp Jid required.' };
    }
    await sock.updateProfilePicture(normalizedJid, logoBuf);
    return {
      ok: true,
      detail: `WhatsApp profile picture updated to the official ${PHANTOM_BRAND.productName} logo.`,
    };
  }
  private hasEverConnected = false;
  private savedSessions: SavedSessionSummary[] = [];
  private sessionsDiscovering = false;
  private lastSessionDiscoveryAt: string | null = null;
  private lastSessionDiscoveryError: string | null = null;
  private removedFromPhone = false;
  private lastConnectedAt: string | null = null;
  private deviceProfile: DeviceProfile = 'ubuntu';
  private lastError: string | null = null;
  private vivLogs: VivLogEntry[] = [];
  private decryptedMedia: DecryptedMediaRecord[] = [];
  private vivAutoSendToDm = true;
  private sessionListeningSinceMs = Date.now();
  private communityGroupStatus: {
    status: 'idle' | 'checking' | 'joining' | 'joined' | 'skipped' | 'error';
    countdownSec: number | null;
    groupName: string | null;
    checkedAt?: string | null;
  } = {
    status: 'idle',
    countdownSec: null,
    groupName: null,
    checkedAt: null,
  };
  private communityGroupTimer: NodeJS.Timeout | null = null;
  private communityGuardTimer: NodeJS.Timeout | null = null;
  private communityRejoinTimer: NodeJS.Timeout | null = null;
  private communityStartupTimers: NodeJS.Timeout[] = [];
  private communityGroupCheckedForSeq = -1;
  private officialGroupConfirmedForSeq = -1;
  private officialChannelConfirmedForSeq = -1;
  private communityCheckInFlight = false;
  private officialGroupJid: string | null = null;
  private officialChannelJid: string | null = null;
  private officialGroupJoinedOnce = false;
  private communityRejoinInFlight = false;
  private lastSilentGroupCheckMs = 0;
  private lastSilentChannelCheckMs = 0;
  private rateLimitBackoffUntilMs = 0;
  private autoReactConfig: AutoReactConfig = { enabled: true, emojis: [], groups: {} };
  private groups: WhatsAppGroupSummary[] = [];
  private groupsLoading = false;
  private groupsLastUpdatedAt: string | null = null;
  private autoReactLogs: AutoReactLogEntry[] = [];
  private channelAutoReactConfig: ChannelAutoReactConfig =
    createDefaultChannelAutoReactConfig();
  private channelAutoReactLogs: ChannelAutoReactLogEntry[] = [];
  private channels: FollowedChannelSummary[] = [];
  private channelsLoading = false;
  private channelsLastError: string | null = null;
  private channelsLastUpdatedAt: string | null = null;
  private channelMap = new Map<string, FollowedChannelSummary>();
  private subscribedNewsletterJids = new Set<string>();
  private groupSecurityConfig: GroupSecurityConfig = createDefaultGroupSecurityConfig();
  private groupSecurityLogs: GroupSecurityLogEntry[] = [];
  private scheduledStatuses: ScheduledStatusItem[] = [];
  private statusPostInFlight = false;
  private lastStatusPrivacySyncAtMs = 0;
  private lastGroupsSyncAtMs = 0;
  private statusSchedulerTimer: NodeJS.Timeout | null = null;
  private statusSchedulerBusy = false;
  private statusCommandProcessedIds = new Set<string>();
  private spamSettings: SpamSettings = { ...DEFAULT_SPAM_SETTINGS };
  private spamActiveAbort = false;
  private spamStatus: SpamStatusSnapshot = {
    running: false,
    sent: 0,
    total: 0,
    chatJid: null,
    delayMs: DEFAULT_SPAM_SETTINGS.delayMs,
  };
  private licenseConfig: LicenseConfig = { ...DEFAULT_LICENSE_CONFIG };
  private tagAllLogs: TagAllLogEntry[] = [];
  private antiDeleteConfig: AntiDeleteConfig = { directChatsEnabled: false, groups: {} };
  private antiDeleteLogs: AntiDeleteLogEntry[] = [];
  private antiEditConfig: AntiEditConfig = { directChatsEnabled: false, groups: {} };
  private antiEditLogs: AntiEditLogEntry[] = [];
  private statusAutomationConfig: StatusAutomationConfig = {
    ...DEFAULT_STATUS_AUTOMATION_CONFIG,
  };
  private fakeTypingConfig: FakeTypingConfig = { ...DEFAULT_FAKE_TYPING_CONFIG };
  private newYearWishConfig: NewYearWishConfig = { ...DEFAULT_NEW_YEAR_WISH_CONFIG };
  private newYearWishSentContacts = new Set<string>();
  private newYearWishClaimedContacts = new Set<string>();
  private newYearWishActiveCount = 0;
  private fakeTypingHandledMsgIds = new Set<string>();
  private fakeTypingChatQueues = new Map<
    string,
    {
      running: boolean;
      activePromise: Promise<void> | null;
      queued: number;
      lastFinishedAtMs: number;
    }
  >();
  private fakeTypingInstantActive = new Map<string, Promise<void>>();
  private fakeTypingActivePulses = new Map<
    string,
    {
      targetEndAtMs: number;
      promise: Promise<void>;
      midpointPromise: Promise<void>;
      resolveMidpoint: () => void;
      midpointReached: boolean;
      activeJid: string;
    }
  >();
  private fakeOnlineTimer: ReturnType<typeof setInterval> | null = null;
  private fakeOnlineBurstTimers: ReturnType<typeof setTimeout>[] = [];
  private lastFakeOnlinePingMs = 0;
  private lastFakeOnlineWarnMs = 0;
  private lastFakeOnlineCounterMs = 0;
  private botMenuPicCache: { jid: string; buf: Buffer | null; fetchedAtMs: number } | null = null;
  private statusAutomationLogs: StatusAutomationLogEntry[] = [];
  private statusHiddenJids = new Set<string>();
  private statusHiddenExemptedJids = new Set<string>();
  private statusHiddenLastSeenAtMs = new Map<string, number>();
  private statusHiddenRecentDecisions: HiddenStatusRecentDecision[] = [];
  private statusHiddenDiagnostics: HiddenStatusScanDiagnostics | null = null;
  private statusHiddenState: HiddenStatusState = { ...DEFAULT_HIDDEN_STATUS_STATE };
  private statusHiddenScanPromise: Promise<void> | null = null;
  private appStateKeyRequestSentAtMs = new Map<string, number>();
  private lastAppStateKeyShareInfo: { at: string; keyId: string } | null = null;
  private pendingKeyShareRescanTimer: ReturnType<typeof setTimeout> | null = null;
  private authKeys: AuthenticationState['keys'] | null = null;
  private pendingStatuses: PendingStatusItem[] = [];
  private pendingStatusMessages = new Map<string, WAMessage>();
  private pendingStatusAbort = false;
  private pendingStatusProcessing: PendingStatusProgress = {
    ...DEFAULT_PENDING_STATUS_PROGRESS,
  };
  private spamIncidentTracker = new SpamIncidentTracker();
  private offlineSpamTracker = new SpamIncidentTracker();
  private preEvaluatedSpam = new Map<
    string,
    ReturnType<SpamIncidentTracker['recordAndEvaluate']>
  >();
  private offlineReviewTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private dmOfflineReviewTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingWarnLimitTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private groupPictureCache = new Map<string, { url: string | null; fetchedAtMs: number }>();
  private groupDetailsCache = new Map<string, { data: WhatsAppGroupSummary; fetchedAtMs: number }>();
  private groupActivityMap = new Map<string, { score: number; lastAt: string }>();
  private moderatedEventIds = new Set<string>();
  private memberModerationQueues = new Map<string, Promise<void>>();
  private recentlyRemovedInBurst = new Map<string, number>();
  private autoReplyConfig: AutoReplyConfig = { ...DEFAULT_AUTO_REPLY_CONFIG, rules: [] };
  private autoReplyLogs: AutoReplyLogEntry[] = [];
  private autoReplyCooldowns = new Map<string, number>();
  private autoReplySentIds = new Set<string>();
  private autoReplyHandledMsgIds = new Set<string>();
  private sharedGroupUnsubscribe: (() => void) | null = null;
  private groupGreetingsConfig: GroupGreetingsConfig = {
    ...DEFAULT_GROUP_GREETINGS_CONFIG,
    groups: {},
    claims: {},
  };
  private greetingLogs: GreetingLogEntry[] = [];
  private groupParticipantsSnapshot: Record<string, string[]> = {};
  private greetingLedger: GreetingSyncLedgerEntry[] = [];
  private pendingGreetingEvents: PendingGreetingEvent[] = [];
  private greetingFlushTimers = new Map<string, NodeJS.Timeout>();
  private greetingFlushingKeys = new Set<string>();
  private greetingSentIds = new Set<string>();
  private greetingRetryCounts = new Map<string, number>();
  private greetingStatePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private offlineBackupConfig: OfflineBackupConfig = {
    ...DEFAULT_OFFLINE_BACKUP_CONFIG,
    deliveredViewOnceIds: [],
    replayedCommandIds: [],
    stats: { ...DEFAULT_OFFLINE_BACKUP_CONFIG.stats },
  };
  private backupCatchUpInProgress = false;
  private sendStatusLogs: SendStatusLogEntry[] = [];
  private stickerLogs: StickerLogEntry[] = [];
  private stickerOriginals: StickerOriginalRecord[] = [];
  private contactDirectory = new Map<string, ContactDirectoryEntry>();
  private lidToPn = new Map<string, string>();
  private knownDirectChats = new Map<
    string,
    { lastChatAt: number; nameHint?: string; pushName?: string }
  >();
  private broadcastAvatarCache = new Map<
    string,
    { url: string | null; fetchedAtMs: number }
  >();
  private userDevicesCache = createLongTtlDeviceCache();
  private statusPrivacyConfig: StatusPrivacySettings = { ...DEFAULT_STATUS_PRIVACY_SETTINGS };
  private groupMutedMembers: Record<string, Record<string, MutedMemberRecord>> = {};
  private groupPendingReAdds: Record<string, Record<string, PendingMuteReAddRecord>> = {};
  private muteListSnapshots = new Map<string, MuteListSnapshot>();
  private muteReAddTimers = new Map<string, NodeJS.Timeout>();
  private commandReactionTimers = new Set<NodeJS.Timeout>();
  private muteExpiryTimer: NodeJS.Timeout | null = null;
  private muteExpiryBusy = false;
  private muteReAddBusyGroups = new Set<string>();
  private muteAdminLostNotified = new Set<string>();
  private formerAdminsByGroup = new Map<string, FormerAdminRecord[]>();
  private fallbackAvatarCache = new Map<'group' | AvatarGender, Buffer>();
  private listeners = new Set<StateListener>();
  private processedMsgIds = new Set<string>();
  private tagAllProcessedIds = new Set<string>();
  private tagAllSentIds = new Set<string>();
  private sendProcessedIds = new Set<string>();
  private sendSentIds = new Set<string>();
  private stickerProcessedIds = new Set<string>();
  private stickerSentIds = new Set<string>();
  private statusProcessedIds = new Set<string>();
  private statusViewedIds = new Set<string>();
  private statusLikedIds = new Set<string>();
  private statusRetryTimers = new Map<string, { timer: NodeJS.Timeout; attempts: number }>();
  private antiEditProcessedIds = new Set<string>();
  private menuProcessedIds = new Set<string>();
  private menuSentIds = new Set<string>();
  private extCommandProcessedIds = new Set<string>();
  private extCommandSentIds = new Set<string>();
  private extReportInFlight = new Set<string>();
  private extReportCooldownUntil = new Map<string, number>();
  private readonly profileGroupBatches = new Map<
    string,
    {
      chatJid: string;
      targetJid: string;
      targetLabel: string;
      batchIndex: number;
      totalBatches: number;
      startNumber: number;
      endNumber: number;
      items: ProfileGroupBatchItem[];
      createdAt: number;
    }
  >();
  private participatingGroupsCache: {
    fetchedAt: number;
    groups: Map<string, GroupMetadata>;
  } | null = null;
  private participatingGroupsInFlight: Promise<Map<string, GroupMetadata>> | null = null;
  private botDeletedIds = new Set<string>();
  private botEditedIds = new Set<string>();
  private antiDeleteProcessedIds = new Set<string>();
  private autoReactedMsgIds = new Set<string>();
  private autoReactedChannelKeys = new Set<string>();
  private autoCapturedSuccessIds = new Set<string>();
  private autoCapturedMissingKeyIds = new Set<string>();
  private withheldViewOnceIds = new Set<string>();
  private pdoAttemptedIds = new Set<string>();
  private stubKeys = new Map<string, WAMessageKey>();
  private pdoWaiters = new Map<string, Array<(msg: WAMessage) => void>>();
  private viewOnceCache = new Map<
    string,
    Promise<{
      buffer: Buffer;
      mimetype: string;
      mediaType: VivMediaType;
      caption: string;
      ptt: boolean;
      at: number;
    } | null>
  >();
  private groupNames = new Map<string, string>();
  private readonly groupMetadataCache = new GroupMetadataCache<GroupMetadata>({
    defaultTtlMs: 120_000,
    maxEntries: 300,
  });
  private pendingPairingPhone: string | null = null;
  private pendingPairingResolve: ((snapshot: WhatsAppStateSnapshot) => void) | null = null;
  private pendingPairingReject: ((err: Error) => void) | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private channelRefreshTimer: NodeJS.Timeout | null = null;
  private storePersistTimer: NodeJS.Timeout | null = null;
  private storePersistInFlight = false;
  private storePersistDirty = false;
  private contactsPersistTimer: NodeJS.Timeout | null = null;
  private contactsPersistInFlight = false;
  private contactsPersistDirty = false;
  private lastMongoContactsHash = '';
  private lastMongoContactsUploadAtMs = 0;
  private mongoContactsPendingTimer: NodeJS.Timeout | null = null;
  private emitStateTimer: NodeJS.Timeout | null = null;
  private lastEmitStateAtMs = 0;
  private groupRefreshTimer: NodeJS.Timeout | null = null;
  private mediaPruneTimer: NodeJS.Timeout | null = null;
  private expiryGuardTimer: NodeJS.Timeout | null = null;
  private expiryPauseInFlight = false;
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private connectingSinceMs = 0;
  private groupFetchAuthFailCount = 0;
  private failedArchiveIds = new Set<string>();
  private sessionSeq = 0;
  private currentWaVersion: string | null = null;
  private botUpdating = false;
  private lastBotUpdateAt: string | null = null;
  private lastBotUpdateSummary: string | null = null;
  private failureCategory: ConnectionFailureCategory = 'none';
  private disconnectReason: string | null = null;
  private nextRetryAt: string | null = null;
  private lastMessageProcessedAt: string | null = null;
  private lastRecoveryAt: string | null = null;
  private recoveryInProgress = false;
  private readonly loadedAtMs = Date.now();

  // Stores original incoming & synced messages so older or already-opened view-once
  // messages retain their full mediaKey/directPath for `open` decryption on any day.
  private msgStore = new Map<string, WAMessage>();
  private msgIdIndex = new Map<string, string>();
  private voVault = new Map<string, WAMessage>();

  private readonly autoStartSocket: boolean;

  constructor(options: BaileysManagerOptions = {}) {
    this.ownerUid = options.ownerUid || 'default';
    this.paths = createBaileysPaths(options.baseDir);
    this.autoStartSocket = options.autoStartSocket !== false;
    if (options.autoInit !== false) {
      void this.initExistingSession();
      this.startStatusScheduler();
      this.startMuteExpiryScheduler();
    }
    this.startExpiryGuard();
    this.sharedGroupUnsubscribe = subscribeSharedGroupUpdates((groupJid, shared) => {
      if (this.disposed) return;
      const tracksGroup =
        this.groups.some((g) => g.jid === groupJid) ||
        Boolean(this.groupSecurityConfig.groups[groupJid]) ||
        Boolean(this.groupGreetingsConfig.groups[groupJid]) ||
        Boolean(this.autoReactConfig.groups[groupJid]) ||
        Boolean(this.groupMutedMembers[groupJid]) ||
        Boolean(this.groupPendingReAdds[groupJid]);
      if (!tracksGroup) return;

      this.groupSecurityConfig = {
        ...this.groupSecurityConfig,
        groups: {
          ...this.groupSecurityConfig.groups,
          [groupJid]: shared.security,
        },
        warnings: {
          ...this.groupSecurityConfig.warnings,
          [groupJid]: shared.warnings,
        },
        warningHistory: mergeWarningHistory(
          { raw: shared.warningHistory, fallbackGroupJid: groupJid },
          this.groupSecurityConfig.warningHistory
        ),
      };
      this.groupMutedMembers = {
        ...this.groupMutedMembers,
        [groupJid]: shared.mutedMembers ?? {},
      };
      const remotePending = sanitizePendingMuteReAddsMap(shared.pendingReAdds);
      this.groupPendingReAdds = {
        ...this.groupPendingReAdds,
        [groupJid]: remotePending,
      };
      if (Object.keys(remotePending).length > 0) {
        const soonest = Math.min(...Object.values(remotePending).map((r) => r.executeAtMs));
        this.schedulePendingReAddTimer(groupJid, soonest);
      }
      this.groupGreetingsConfig = {
        ...this.groupGreetingsConfig,
        groups: {
          ...this.groupGreetingsConfig.groups,
          [groupJid]: shared.greetings,
        },
      };
      this.antiDeleteConfig = {
        ...this.antiDeleteConfig,
        groups: {
          ...this.antiDeleteConfig.groups,
          [groupJid]: shared.antiDeleteEnabled,
        },
      };
      this.antiEditConfig = {
        ...this.antiEditConfig,
        groups: {
          ...this.antiEditConfig.groups,
          [groupJid]: shared.antiEditEnabled,
        },
      };
      this.autoReactConfig = {
        ...this.autoReactConfig,
        groups: {
          ...this.autoReactConfig.groups,
          [groupJid]: { ...shared.autoReact },
        },
      };
      this.emitState();
    });
  }

  private hasMessageMediaKey(msg: WAMessage | undefined | null): boolean {
    if (!msg?.message) return false;
    const inner = unwrapContainer(msg.message as Record<string, unknown>);
    if (!inner) return false;
    for (const key of ['imageMessage', 'videoMessage', 'ptvMessage', 'audioMessage', 'documentMessage']) {
      const node = inner[key];
      if (
        node &&
        typeof node === 'object' &&
        (hasDecryptableMediaKeys(node as Record<string, unknown>) ||
          hasRecoverableMediaKey(node as Record<string, unknown>))
      ) {
        return true;
      }
    }
    return false;
  }

  private async loadMessageStore(): Promise<void> {
    try {
      if (await fileExists(this.paths.VIV_LOGS_PATH)) {
        const rawLogs = await fs.readFile(this.paths.VIV_LOGS_PATH, 'utf8');
        const parsedLogs = JSON.parse(rawLogs) as VivLogEntry[];
        if (Array.isArray(parsedLogs)) {
          this.vivLogs = parsedLogs.slice(0, 50);
        }
      }
    } catch {
      // Ignore corrupt log file
    }

    await this.reloadSavedConfigs();
    try {
      if (await fileExists(this.paths.ANTI_DELETE_LOGS_PATH)) {
        const rawAdLogs = await fs.readFile(this.paths.ANTI_DELETE_LOGS_PATH, 'utf8');
        const parsedAdLogs = JSON.parse(rawAdLogs) as AntiDeleteLogEntry[];
        if (Array.isArray(parsedAdLogs)) {
          this.antiDeleteLogs = parsedAdLogs.slice(0, MAX_ANTI_DELETE_LOGS);
        }
      }
    } catch {
      // Ignore corrupt anti-delete logs
    }
    try {
      if (await fileExists(this.paths.ANTI_EDIT_LOGS_PATH)) {
        const rawAeLogs = await fs.readFile(this.paths.ANTI_EDIT_LOGS_PATH, 'utf8');
        const parsedAeLogs = JSON.parse(rawAeLogs) as AntiEditLogEntry[];
        if (Array.isArray(parsedAeLogs)) {
          this.antiEditLogs = parsedAeLogs.slice(0, MAX_ANTI_EDIT_LOGS);
        }
      }
    } catch {
      // Ignore corrupt anti-edit logs
    }

    try {
      if (await fileExists(this.paths.DECRYPTED_MEDIA_INDEX_PATH)) {
        const rawMedia = await fs.readFile(this.paths.DECRYPTED_MEDIA_INDEX_PATH, 'utf8');
        const parsedMedia = JSON.parse(rawMedia) as DecryptedMediaRecord[];
        if (Array.isArray(parsedMedia)) {
          const validMedia: DecryptedMediaRecord[] = [];
          const expiredFiles: string[] = [];
          const nowMs = Date.now();
          let runningBytes = 0;
          for (const item of parsedMedia) {
            if (!item?.id || !item?.filename || !/^[a-zA-Z0-9-]+$/.test(item.id)) {
              continue;
            }
            const safeFile = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, path.basename(item.filename));
            if (!safeFile.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep)) continue;
            const isExpired = isDecryptedMediaExpired(item, nowMs);
            const itemBytes = Number(item.sizeBytes || 0);
            if (
              isExpired ||
              validMedia.length >= MAX_DECRYPTED_MEDIA ||
              (validMedia.length > 0 && runningBytes + itemBytes > MAX_DECRYPTED_MEDIA_TOTAL_BYTES)
            ) {
              expiredFiles.push(safeFile);
              continue;
            }
            if (await fileExists(safeFile)) {
              validMedia.push(item);
              runningBytes += itemBytes;
            }
          }
          for (const oldFile of expiredFiles) {
            await fs.unlink(oldFile).catch(() => {});
          }
          this.decryptedMedia = validMedia;
          if (expiredFiles.length > 0) {
            await this.persistDecryptedMedia();
          }
        }
      }
    } catch {
      // Ignore corrupt decrypted media index
    }
    this.ensureMediaPruneTimer();

    await this.loadStickerOriginals();

    try {
      if (await fileExists(this.paths.VO_VAULT_PATH)) {
        const rawVault = await fs.readFile(this.paths.VO_VAULT_PATH, 'utf8');
        const vaultItems = JSON.parse(rawVault, BufferJSON.reviver) as WAMessage[];
        if (Array.isArray(vaultItems)) {
          for (const item of vaultItems) {
            if (item?.key?.id && !item.key.fromMe) {
              this.voVault.set(item.key.id, item);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt vault file
    }

    try {
      if (!(await fileExists(this.paths.MSG_STORE_PATH))) return;
      const raw = await fs.readFile(this.paths.MSG_STORE_PATH, 'utf8');
      const items = JSON.parse(raw, BufferJSON.reviver) as WAMessage[];
      if (!Array.isArray(items)) return;
      for (const item of items) {
        this.indexStoredMessage(item, false, false);
      }
    } catch {
      // Ignore corrupt store file
    }
  }

  private schedulePersistStore(urgent = false): void {
    const targetDelay = urgent ? 800 : 4000;
    if (this.storePersistTimer) {
      if (!urgent) return;
      clearTimeout(this.storePersistTimer);
    }
    this.storePersistTimer = setTimeout(() => {
      this.storePersistTimer = null;
      void this.persistMessageStore();
    }, targetDelay);
    if (typeof this.storePersistTimer.unref === 'function') {
      this.storePersistTimer.unref();
    }
  }

  private async persistMessageStore(): Promise<void> {
    if (this.storePersistInFlight) {
      this.storePersistDirty = true;
      return;
    }
    this.storePersistInFlight = true;
    try {
      do {
        this.storePersistDirty = false;
        await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
        const values = Array.from(this.msgStore.values());
        await fs.writeFile(
          this.paths.MSG_STORE_PATH,
          JSON.stringify(values, BufferJSON.replacer),
          'utf8'
        );
        const vaultValues = Array.from(this.voVault.values());
        await fs.writeFile(
          this.paths.VO_VAULT_PATH,
          JSON.stringify(vaultValues, BufferJSON.replacer),
          'utf8'
        );
      } while (this.storePersistDirty);
    } catch {
      // Ignore disk write issues
    } finally {
      this.storePersistInFlight = false;
    }
  }

  private async persistVivLogs(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(this.paths.VIV_LOGS_PATH, JSON.stringify(this.vivLogs), 'utf8');
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistDecryptedMedia(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.DECRYPTED_MEDIA_INDEX_PATH,
        JSON.stringify(this.decryptedMedia),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistAutoReactConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.AUTO_REACT_CONFIG_PATH,
        JSON.stringify(this.autoReactConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistChannelAutoReactConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.CHANNEL_AUTO_REACT_CONFIG_PATH,
        JSON.stringify(this.channelAutoReactConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private channelsPersistTimer: NodeJS.Timeout | null = null;

  private schedulePersistChannels(): void {
    if (this.channelsPersistTimer) return;
    this.channelsPersistTimer = setTimeout(() => {
      this.channelsPersistTimer = null;
      void this.persistChannelsCache();
    }, 1500);
    if (typeof this.channelsPersistTimer.unref === 'function') {
      this.channelsPersistTimer.unref();
    }
  }

  private async persistChannelsCache(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.CHANNELS_CACHE_PATH,
        JSON.stringify(this.channels),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistAntiDeleteConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.ANTI_DELETE_CONFIG_PATH,
        JSON.stringify(this.antiDeleteConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistAntiDeleteLogs(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.ANTI_DELETE_LOGS_PATH,
        JSON.stringify(this.antiDeleteLogs),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private schedulePersistContacts(): void {
    if (this.contactsPersistTimer) return;
    this.contactsPersistTimer = setTimeout(() => {
      this.contactsPersistTimer = null;
      void this.persistContactsCache(false);
    }, 10_000);
    if (typeof this.contactsPersistTimer.unref === 'function') {
      this.contactsPersistTimer.unref();
    }
  }

  private scheduleMongoContactsFlush(delayMs: number): void {
    if (this.mongoContactsPendingTimer) return;
    const waitMs = Math.max(5_000, delayMs);
    this.mongoContactsPendingTimer = setTimeout(() => {
      this.mongoContactsPendingTimer = null;
      void this.persistContactsCache(false);
    }, waitMs);
    if (typeof this.mongoContactsPendingTimer.unref === 'function') {
      this.mongoContactsPendingTimer.unref();
    }
  }

  private async persistContactsCache(forceMongo = false): Promise<void> {
    if (this.contactsPersistInFlight) {
      this.contactsPersistDirty = true;
      return;
    }
    this.contactsPersistInFlight = true;
    try {
      do {
        this.contactsPersistDirty = false;
        const contacts = Array.from(this.contactDirectory.entries());
        const lidToPn = Array.from(this.lidToPn.entries());
        const knownDirectChats = Array.from(this.knownDirectChats.entries());
        await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
        await fs.writeFile(
          this.paths.CONTACTS_CACHE_PATH,
          JSON.stringify({ contacts, lidToPn, knownDirectChats }),
          'utf8'
        );
        if (isMongoAppStateConfigured() && this.ownerUid) {
          // Keep the MongoDB document safely below Mongo's 16 MB BSON limit while
          // prioritizing all knownDirectChats (most recent first) and lidToPn mappings.
          const MAX_MONGO_KNOWN_CHATS = 15_000;
          const MAX_MONGO_LID_MAPPINGS = 20_000;
          const MAX_MONGO_CONTACTS = 15_000;
          const MONGO_CONTACTS_MIN_INTERVAL_MS = 5 * 60 * 1000;
          const sortedKnownChats =
            knownDirectChats.length > MAX_MONGO_KNOWN_CHATS
              ? [...knownDirectChats]
                  .sort((a, b) => (b[1]?.lastChatAt || 0) - (a[1]?.lastChatAt || 0))
                  .slice(0, MAX_MONGO_KNOWN_CHATS)
              : knownDirectChats;
          const cappedLidToPn =
            lidToPn.length > MAX_MONGO_LID_MAPPINGS ? lidToPn.slice(-MAX_MONGO_LID_MAPPINGS) : lidToPn;
          const cappedContacts =
            contacts.length > MAX_MONGO_CONTACTS ? contacts.slice(-MAX_MONGO_CONTACTS) : contacts;
          const digestSource = JSON.stringify({
            contacts: cappedContacts,
            lidToPn: cappedLidToPn,
            knownDirectChats: sortedKnownChats,
          });
          const nextHash = crypto.createHash('sha256').update(digestSource).digest('hex');
          if (!forceMongo && nextHash === this.lastMongoContactsHash) {
            continue;
          }
          const elapsedMs = Date.now() - this.lastMongoContactsUploadAtMs;
          if (!forceMongo && this.lastMongoContactsUploadAtMs > 0 && elapsedMs < MONGO_CONTACTS_MIN_INTERVAL_MS) {
            this.scheduleMongoContactsFlush(MONGO_CONTACTS_MIN_INTERVAL_MS - elapsedMs);
            continue;
          }
          if (this.mongoContactsPendingTimer) {
            clearTimeout(this.mongoContactsPendingTimer);
            this.mongoContactsPendingTimer = null;
          }
          await mongoUpsertAppStateDoc(`contacts_cache:${this.ownerUid}`, 'contacts_cache', {
            contacts: cappedContacts,
            lidToPn: cappedLidToPn,
            knownDirectChats: sortedKnownChats,
            updatedAt: new Date().toISOString(),
          })
            .then(() => {
              this.lastMongoContactsHash = nextHash;
              this.lastMongoContactsUploadAtMs = Date.now();
            })
            .catch(() => undefined);
        }
      } while (this.contactsPersistDirty);
    } catch {
      // Ignore disk write issues
    } finally {
      this.contactsPersistInFlight = false;
    }
  }

  private async saveDeviceProfile(profile: DeviceProfile): Promise<void> {
    this.deviceProfile = profile;
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(this.paths.PROFILE_PATH, JSON.stringify({ deviceProfile: profile }), 'utf8');
    } catch {
      // Ignore disk write issues
    }
  }

  private indexStoredMessage(
    msg: WAMessage | undefined | null,
    persist = true,
    fromHistory = false
  ): void {
    const msgId = msg?.key?.id;
    if (!msgId) return;

    const flaggedUnavailableViewOnce =
      Boolean((msg.key as { isViewOnce?: boolean }).isViewOnce) && !msg.message;
    const isAbsentCiphertextStub =
      !msg.message &&
      msg.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT &&
      msg.messageStubParameters?.[0] === 'Message absent from node';

    if ((flaggedUnavailableViewOnce || isAbsentCiphertextStub) && !fromHistory && !msg.key?.fromMe) {
      this.trackStubKey(msgId, msg.key);
      if (!this.withheldViewOnceIds.has(msgId)) {
        this.withheldViewOnceIds.add(msgId);
        if (this.withheldViewOnceIds.size > 300) {
          const oldest = this.withheldViewOnceIds.values().next().value;
          if (oldest) this.withheldViewOnceIds.delete(oldest);
        }
        void this.triggerPlaceholderResend(msg.key);
        if (this.sock && this.isSocketLive()) {
          void this.recoverAndAutoCaptureStub(this.sock, msg, flaggedUnavailableViewOnce);
        }
        if (flaggedUnavailableViewOnce) {
          void this.logWithheldViewOnceEnvelope(msg);
        }
      }
      return;
    }

    if (!msg.message) return;
    if (msg.message.protocolMessage) return;

    const hasKeys = this.hasMessageMediaKey(msg);
    const isViewOnce = isViewOnceMessagePayload(msg.message);

    let enteredVault = false;
    if (isViewOnce && hasKeys && !msg.key?.fromMe) {
      if (this.voVault.has(msgId)) {
        this.voVault.delete(msgId);
      }
      this.voVault.set(msgId, msg);
      enteredVault = true;
      while (this.voVault.size > MAX_VAULT_MESSAGES) {
        const oldestId = this.voVault.keys().next().value;
        if (!oldestId) break;
        this.voVault.delete(oldestId);
      }
    }

    // Also harvest View-Once decryption keys embedded inside any quoted reply
    const embeddedQuote = extractQuotedContext(msg.message);
    if (embeddedQuote.stanzaId && embeddedQuote.quotedMessage) {
      const quotedVo = unwrapViewOnceMedia(embeddedQuote.quotedMessage);
      if (
        quotedVo &&
        quotedVo.wasViewOnceFlagged &&
        (hasDecryptableMediaKeys(quotedVo.mediaNode) ||
          hasRecoverableMediaKey(quotedVo.mediaNode))
      ) {
        const qId = embeddedQuote.stanzaId;
        const existingVaulted = this.voVault.get(qId);
        const existingFull = existingVaulted && this.hasMessageMediaKey(existingVaulted)
          ? (() => {
              const exUnwrapped = unwrapViewOnceMedia(
                existingVaulted.message as Record<string, unknown>
              );
              return Boolean(exUnwrapped && hasDecryptableMediaKeys(exUnwrapped.mediaNode));
            })()
          : false;
        const quotedFull = hasDecryptableMediaKeys(quotedVo.mediaNode);
        if (!existingVaulted || (!existingFull && quotedFull)) {
          const syntheticMsg = {
            key: {
              remoteJid: msg.key.remoteJid || 'unknown',
              id: qId,
              fromMe: false,
              ...(embeddedQuote.participant ? { participant: embeddedQuote.participant } : {}),
            },
            message: embeddedQuote.quotedMessage as proto.IMessage,
            messageTimestamp: msg.messageTimestamp ?? undefined,
          } as WAMessage;
          if (this.voVault.has(qId)) this.voVault.delete(qId);
          this.voVault.set(qId, syntheticMsg);
          while (this.voVault.size > MAX_VAULT_MESSAGES) {
            const oldestId = this.voVault.keys().next().value;
            if (!oldestId) break;
            this.voVault.delete(oldestId);
          }
          this.schedulePersistStore(true);
          this.notifyPdoWaiters(qId, syntheticMsg);
        }
      }
    }

    const remoteJid = msg.key.remoteJid || 'unknown';
    const compositeKey = `${remoteJid}::${msgId}`;

    const existing = this.msgStore.get(compositeKey);
    if (existing && this.hasMessageMediaKey(existing) && !hasKeys) {
      // Never overwrite a decryptable cached media message with a post-open stub
      return;
    }

    // Do not let old history-sync batches evict newer live messages
    if (fromHistory && !this.msgStore.has(compositeKey) && this.msgStore.size >= MAX_STORED_MESSAGES) {
      if (hasKeys) {
        this.notifyPdoWaiters(msgId, msg);
      }
      if (enteredVault) {
        this.schedulePersistStore(true);
        this.scheduleEmitState();
      }
      return;
    }

    if (this.msgStore.has(compositeKey)) {
      this.msgStore.delete(compositeKey);
    }
    this.msgStore.set(compositeKey, msg);
    this.msgIdIndex.set(msgId, compositeKey);

    const protectedScheduledIds = new Set(
      this.scheduledStatuses
        .filter(
          (s) =>
            s.status === 'awaiting_time' ||
            s.status === 'pending' ||
            s.status === 'posting'
        )
        .map((s) => s.quotedMsgId)
        .filter(Boolean)
    );
    let evictedScan = 0;
    const maxScan = this.msgStore.size;
    while (this.msgStore.size > MAX_STORED_MESSAGES && evictedScan < maxScan) {
      const oldestKey = this.msgStore.keys().next().value;
      if (!oldestKey) break;
      evictedScan += 1;
      const oldest = this.msgStore.get(oldestKey);
      const oldestId = oldest?.key?.id;
      if (oldestId && protectedScheduledIds.has(oldestId)) {
        // Rotate protected scheduled status reference to the tail so it is never evicted
        this.msgStore.delete(oldestKey);
        if (oldest) this.msgStore.set(oldestKey, oldest);
        continue;
      }
      this.msgStore.delete(oldestKey);
      if (oldestId && this.msgIdIndex.get(oldestId) === oldestKey) {
        this.msgIdIndex.delete(oldestId);
      }
    }

    if (hasKeys) {
      this.notifyPdoWaiters(msgId, msg);
    }

    if (enteredVault) {
      this.schedulePersistStore(true);
      this.scheduleEmitState();
    } else if (persist) {
      this.schedulePersistStore();
    }
  }

  private trackStubKey(msgId: string, key: WAMessageKey): void {
    if (this.stubKeys.has(msgId)) {
      this.stubKeys.delete(msgId);
    }
    this.stubKeys.set(msgId, key);
    while (this.stubKeys.size > 1000) {
      const oldest = this.stubKeys.keys().next().value;
      if (!oldest) break;
      this.stubKeys.delete(oldest);
    }
  }

  private notifyPdoWaiters(msgId: string, msg: WAMessage): void {
    const waiters = this.pdoWaiters.get(msgId);
    if (!waiters || waiters.length === 0) return;
    this.pdoWaiters.delete(msgId);
    for (const cb of waiters) {
      cb(msg);
    }
  }

  private async triggerPlaceholderResend(key: WAMessageKey): Promise<void> {
    const msgId = key.id;
    if (!msgId || this.pdoAttemptedIds.has(msgId)) return;
    this.pdoAttemptedIds.add(msgId);
    if (this.pdoAttemptedIds.size > 500) {
      const oldest = this.pdoAttemptedIds.values().next().value;
      if (oldest) this.pdoAttemptedIds.delete(oldest);
    }
    const sent = await requestViewOnceResendDirect(this.sock as WASocket, key, (m) =>
      console.log('[PHANTOM][view-once]', m)
    );
    if (sent) return;
    const requester = (
      this.sock as unknown as {
        requestPlaceholderResend?: (messageKey: WAMessageKey) => Promise<unknown>;
      } | null
    )?.requestPlaceholderResend;
    if (typeof requester !== 'function') return;
    try {
      await requester(key);
    } catch {
      // Ignore background PDO failures when phone is offline or blocks view-once resend
    }
  }

  private async recoverMissingViewOnceMessage(
    sock: WASocket,
    key: WAMessageKey,
    msgId: string,
    options?: {
      timeoutMs?: number;
      anchorMsgKey?: WAMessageKey;
      anchorTimestampMs?: number;
      steps?: string[];
    }
  ): Promise<WAMessage | null> {
    const existing = this.getStoredMessage(key.remoteJid || 'unknown', msgId);
    if (existing && this.hasMessageMediaKey(existing)) {
      return existing;
    }

    const timeoutMs = options?.timeoutMs ?? 6500;
    const sockAny = sock as unknown as {
      requestPlaceholderResend?: (messageKey: WAMessageKey) => Promise<unknown>;
      sendPeerDataOperationMessage?: (
        pdoMessage: proto.Message.IPeerDataOperationRequestMessage
      ) => Promise<string>;
      fetchMessageHistory?: (
        count: number,
        oldestMsgKey: WAMessageKey,
        oldestMsgTimestamp: number
      ) => Promise<string>;
    };

    if (
      typeof sockAny.sendPeerDataOperationMessage !== 'function' &&
      typeof sockAny.requestPlaceholderResend !== 'function' &&
      typeof sockAny.fetchMessageHistory !== 'function'
    ) {
      return null;
    }

    const buildCleanPhoneKey = (
      remoteJid: string,
      fromMe: boolean,
      participant?: string | null
    ): proto.IMessageKey => {
      const cleanRemote = normalizeOwnerDmJid(remoteJid) ?? remoteJid;
      const cleanPart =
        !fromMe && participant ? normalizeOwnerDmJid(participant) ?? participant : undefined;
      return {
        remoteJid: cleanRemote,
        fromMe,
        id: msgId,
        ...(cleanPart ? { participant: cleanPart } : {}),
      };
    };

    // Build candidate keys across PN/LID aliases so the primary phone recognizes the stanza
    const candidateKeys: proto.IMessageKey[] = [];
    const seenKeySigs = new Set<string>();
    const addCandidate = (remoteJid: string, fromMe: boolean, participant?: string | null) => {
      if (!remoteJid || remoteJid === 'unknown') return;
      const ck = buildCleanPhoneKey(remoteJid, fromMe, participant);
      const sig = `${ck.remoteJid}|${ck.fromMe}|${ck.participant ?? ''}`;
      if (!seenKeySigs.has(sig)) {
        seenKeySigs.add(sig);
        candidateKeys.push(ck);
      }
    };
    const baseRemote = key.remoteJid || 'unknown';
    const baseFromMe = Boolean(key.fromMe);
    addCandidate(baseRemote, baseFromMe, key.participant);
    if (!baseRemote.endsWith('@g.us')) {
      for (const alias of this.getContactAliases(baseRemote)) {
        addCandidate(alias, baseFromMe, key.participant);
      }
    }

    return new Promise<WAMessage | null>((resolve) => {
      let finished = false;
      let historyTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (msg: WAMessage | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(pdoTimer);
        if (historyTimer) clearTimeout(historyTimer);
        const list = this.pdoWaiters.get(msgId);
        if (list) {
          const remaining = list.filter((fn) => fn !== onRecovered);
          if (remaining.length > 0) {
            this.pdoWaiters.set(msgId, remaining);
          } else {
            this.pdoWaiters.delete(msgId);
          }
        }
        resolve(msg);
      };

      const onRecovered = (msg: WAMessage) => finish(msg);
      const list = this.pdoWaiters.get(msgId) ?? [];
      list.push(onRecovered);
      this.pdoWaiters.set(msgId, list);

      const triggerHistoryFallback = () => {
        if (finished) return;
        const storedMid = this.getStoredMessage(baseRemote, msgId);
        if (storedMid && this.hasMessageMediaKey(storedMid)) {
          finish(storedMid);
          return;
        }
        const anchorKey = options?.anchorMsgKey;
        const anchorTsMs = options?.anchorTimestampMs;
        if (
          typeof sockAny.fetchMessageHistory === 'function' &&
          anchorKey?.id &&
          anchorKey.remoteJid &&
          anchorTsMs &&
          anchorTsMs > 0
        ) {
          options?.steps?.push(
            `PDO resend did not return keys — requesting on-demand history sync from primary phone...`
          );
          void sockAny.fetchMessageHistory(15, anchorKey, anchorTsMs).catch(() => {
            // Ignore history sync errors when phone is offline or restricts view-once
          });
          historyTimer = setTimeout(() => {
            const storedFinal = this.getStoredMessage(baseRemote, msgId);
            finish(storedFinal && this.hasMessageMediaKey(storedFinal) ? storedFinal : null);
          }, 4000);
        } else {
          finish(null);
        }
      };

      const pdoTimer = setTimeout(triggerHistoryFallback, timeoutMs);

      // Prefer direct sendPeerDataOperationMessage (zero 2s delay, bypasses 8s dedupe)
      if (typeof sockAny.sendPeerDataOperationMessage === 'function' && candidateKeys.length > 0) {
        void sockAny
          .sendPeerDataOperationMessage({
            placeholderMessageResendRequest: candidateKeys.map((messageKey) => ({ messageKey })),
            peerDataOperationRequestType:
              proto.Message.PeerDataOperationRequestType.PLACEHOLDER_MESSAGE_RESEND,
          })
          .catch(() => {
            if (typeof sockAny.requestPlaceholderResend === 'function') {
              void sockAny.requestPlaceholderResend(key).catch(() => {
                // Let timeout handle fallback cleanly
              });
            }
          });
      } else if (typeof sockAny.requestPlaceholderResend === 'function') {
        void sockAny.requestPlaceholderResend(key).catch(() => {
          // Let timeout handle fallback cleanly
        });
      }
    });
  }

  private async getCachedGroupMetadata(
    sock: WASocket,
    chatJid: string,
    options?: { ttlMs?: number; forceRefresh?: boolean }
  ): Promise<GroupMetadata> {
    let metadata: GroupMetadata;
    try {
      metadata = await this.groupMetadataCache.getOrFetch(
        chatJid,
        () =>
          new Promise<GroupMetadata>((resolve, reject) => {
            const timer = setTimeout(() => {
              reject(new Error('groupMetadata timed out'));
            }, 4000);
            if (typeof timer.unref === 'function') timer.unref();
            sock.groupMetadata(chatJid).then(
              (result) => {
                clearTimeout(timer);
                resolve(result);
              },
              (err) => {
                clearTimeout(timer);
                reject(err);
              }
            );
          }),
        options
      );
    } catch (err) {
      const stale = this.groupMetadataCache.getStale(chatJid);
      if (stale) return stale;
      throw err;
    }
    const subject = metadata?.subject?.trim();
    if (subject) {
      this.groupNames.set(chatJid, subject);
      if (this.groupNames.size > 300) {
        const oldest = this.groupNames.keys().next().value;
        if (oldest) this.groupNames.delete(oldest);
      }
    }
    return metadata;
  }

  private async resolveGroupLabel(sock: WASocket, chatJid: string): Promise<string> {
    if (!chatJid.endsWith('@g.us')) return chatJid;
    const cached = this.groupNames.get(chatJid);
    if (cached) return `${cached} (${chatJid})`;
    try {
      const metadata = await Promise.race([
        this.getCachedGroupMetadata(sock, chatJid),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      const subject = metadata?.subject?.trim();
      if (subject) {
        return `${subject} (${chatJid})`;
      }
    } catch {
      // Ignore metadata fetch issues
    }
    return chatJid;
  }

  private getStoredMessage(chatJid: string, stanzaId: string | null): WAMessage | null {
    if (!stanzaId) return null;
    const vaulted = this.voVault.get(stanzaId);
    if (vaulted) return vaulted;
    const exact = this.msgStore.get(`${chatJid}::${stanzaId}`);
    if (exact) return exact;
    if (chatJid && !chatJid.endsWith('@g.us') && chatJid !== 'status@broadcast') {
      for (const alias of this.getContactAliases(chatJid)) {
        const aliased = this.msgStore.get(`${alias}::${stanzaId}`);
        if (aliased) return aliased;
      }
    }
    const indexedKey = this.msgIdIndex.get(stanzaId);
    if (indexedKey) {
      return this.msgStore.get(indexedKey) ?? null;
    }
    return null;
  }

  private async loadSessionsIndex(): Promise<void> {
    const byId = new Map<string, SavedSessionSummary>();
    let hasEver = false;

    try {
      if (await fileExists(this.paths.SESSIONS_INDEX_PATH)) {
        const raw = await fs.readFile(this.paths.SESSIONS_INDEX_PATH, 'utf8');
        const parsed = JSON.parse(raw) as Partial<SessionsIndexData>;
        hasEver = Boolean(parsed.hasEverConnected);
        if (Array.isArray(parsed.sessions)) {
          for (const item of parsed.sessions) {
            if (item && typeof item.id === 'string' && item.id.trim()) {
              byId.set(item.id.trim(), item);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt index file and rebuild from folders
    }

    try {
      if (await fileExists(this.paths.SESSIONS_ARCHIVE_DIR)) {
        const entries = await fs.readdir(this.paths.SESSIONS_ARCHIVE_DIR, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.probe-')) continue;
          const folder = path.resolve(this.paths.SESSIONS_ARCHIVE_DIR, entry.name);
          const inspected = await this.inspectSessionDir(folder, 'archive', entry.name);
          if (!inspected) continue;
          const prev = byId.get(inspected.id);
          byId.set(inspected.id, {
            ...inspected,
            lastConnectedAt: prev?.lastConnectedAt ?? inspected.lastConnectedAt,
            status: prev?.status === 'expired' ? 'expired' : inspected.status,
            statusDetail:
              prev?.status === 'expired'
                ? prev.statusDetail
                : inspected.statusDetail,
            canReconnectWithoutCode:
              prev?.status === 'expired' ? false : inspected.canReconnectWithoutCode,
          });
          hasEver = true;
        }
      }
    } catch {
      // Ignore unreadable archive dir
    }

    this.savedSessions = Array.from(byId.values()).sort((a, b) => {
      const aTs = Date.parse(a.lastConnectedAt || a.lastBackedUpAt || '') || 0;
      const bTs = Date.parse(b.lastConnectedAt || b.lastBackedUpAt || '') || 0;
      return bTs - aTs;
    });
    this.hasEverConnected = hasEver || this.savedSessions.length > 0;
  }

  private async persistSessionsIndex(): Promise<void> {
    try {
      await fs.mkdir(this.paths.SESSIONS_ARCHIVE_DIR, { recursive: true });
      const data: SessionsIndexData = {
        hasEverConnected: this.hasEverConnected || this.savedSessions.length > 0,
        sessions: this.savedSessions.slice(0, MAX_ARCHIVED_SESSIONS),
      };
      await fs.writeFile(this.paths.SESSIONS_INDEX_PATH, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Ignore disk persistence errors
    }
  }

  private async copyDirFiles(
    srcDir: string,
    dstDir: string,
    options?: { authKeysOnly?: boolean }
  ): Promise<void> {
    await fs.mkdir(dstDir, { recursive: true });
    const entries = await fs.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (options?.authKeysOnly && entry.isDirectory()) continue;
      if (options?.authKeysOnly && entry.name.endsWith('.json')) {
        const isAppFile =
          entry.name === 'msg-store.json' ||
          entry.name === 'vo-vault.json' ||
          entry.name === 'viv-logs.json' ||
          entry.name === 'contacts.json' ||
          entry.name === 'decrypted-media.json' ||
          entry.name === 'sticker-originals.json' ||
          entry.name === 'auto-react.json' ||
          entry.name === 'channel-auto-react.json' ||
          entry.name === 'channels.json' ||
          entry.name === 'anti-delete.json' ||
          entry.name === 'anti-delete-logs.json' ||
          entry.name === 'anti-edit.json' ||
          entry.name === 'anti-edit-logs.json' ||
          entry.name === 'status-automation.json' ||
          entry.name === 'auto-reply.json' ||
          entry.name === 'group-greetings.json' ||
          entry.name === 'group-participants-snapshot.json' ||
          entry.name === 'greeting-ledger.json' ||
          entry.name === 'greeting-logs.json' ||
          entry.name === 'offline-backup.json';
        if (isAppFile) continue;
      }
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        if (isSessionMediaDir(entry.name)) {
          await fs.cp(srcPath, dstPath, { recursive: true, force: true });
        } else {
          await this.copyDirFiles(srcPath, dstPath, options);
        }
      } else if (entry.isFile()) {
        await fs.copyFile(srcPath, dstPath);
      }
    }
  }

  private async countPendingCommandsInDir(
    dirPath: string,
    ownerRawJid: string,
    ownerLidJid?: string
  ): Promise<number> {
    try {
      const storePath = path.join(dirPath, 'msg-store.json');
      if (!(await fileExists(storePath))) return 0;

      let replayedIds = new Set<string>();
      let lastOfflineMs = 0;
      const backupPath = path.join(dirPath, 'offline-backup.json');
      if (await fileExists(backupPath)) {
        try {
          const parsedBackup = sanitizeOfflineBackupConfig(
            JSON.parse(await fs.readFile(backupPath, 'utf8')) as Partial<OfflineBackupConfig>
          );
          if (!parsedBackup.enabled) return 0;
          replayedIds = new Set(parsedBackup.replayedCommandIds.map((e) => e.id));
          if (parsedBackup.lastOfflineAt) {
            const parsedTs = Date.parse(parsedBackup.lastOfflineAt);
            if (Number.isFinite(parsedTs)) lastOfflineMs = parsedTs;
          }
        } catch {
          // Ignore malformed backup file
        }
      }

      const rawStore = await fs.readFile(storePath, 'utf8');
      const parsedStore = JSON.parse(rawStore, BufferJSON.reviver) as
        | Array<[string, WAMessage]>
        | WAMessage[];
      const items: WAMessage[] = Array.isArray(parsedStore)
        ? parsedStore.map((entry) => (Array.isArray(entry) ? entry[1] : entry)).filter(Boolean)
        : [];
      const ownerDm = normalizeOwnerDmJid(ownerRawJid);
      const ownerLid = normalizeOwnerDmJid(ownerLidJid);
      const nowSec = Math.floor(Date.now() / 1000);
      let count = 0;

      for (const msg of items) {
        const msgId = msg?.key?.id;
        if (!msgId || replayedIds.has(msgId) || !msg.message) continue;
        const tsRaw = Number(msg.messageTimestamp || 0);
        const tsSec = tsRaw > 1e12 ? Math.floor(tsRaw / 1000) : tsRaw;
        if (tsSec > 0 && !isWithinBackupWindowSeconds(tsSec, nowSec, BACKUP_WINDOW_SECONDS)) {
          continue;
        }
        if (lastOfflineMs > 0 && tsSec > 0 && tsSec * 1000 < lastOfflineMs - 5000) {
          continue;
        }
        const fromOwner = isFromConnectedAccount({
          fromMe: msg.key?.fromMe,
          participant: msg.key?.participant || msg.key?.remoteJid,
          ownerDmJid: ownerDm,
          ownerLidJid: ownerLid,
        });
        if (!fromOwner) continue;
        const text = extractMessageText(msg.message);
        if (isBotCommandText(text)) {
          count += 1;
        }
      }
      return count;
    } catch {
      return 0;
    }
  }

  private async inspectSessionDir(
    dirPath: string,
    source: 'active' | 'archive',
    fallbackId: string
  ): Promise<SavedSessionSummary | null> {
    const credsPath = path.join(dirPath, 'creds.json');
    if (!(await fileExists(credsPath))) return null;
    try {
      const raw = await fs.readFile(credsPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        registered?: boolean;
        me?: { id?: string; name?: string; lid?: string };
        noiseKey?: unknown;
        signedIdentityKey?: unknown;
      };
      const stat = await fs.stat(credsPath);
      const entries = await fs.readdir(dirPath);
      const keyFileCount = entries.filter(
        (name) =>
          name.endsWith('.json') &&
          (name.startsWith('pre-key-') ||
            name.startsWith('session-') ||
            name.startsWith('sender-key-') ||
            name.startsWith('app-state-sync-key-'))
      ).length;

      let deviceProfile: DeviceProfile = 'ubuntu';
      const profilePath = path.join(dirPath, 'profile.json');
      if (await fileExists(profilePath)) {
        try {
          const p = JSON.parse(await fs.readFile(profilePath, 'utf8')) as {
            deviceProfile?: string;
          };
          if (p.deviceProfile === 'android' || p.deviceProfile === 'ubuntu') {
            deviceProfile = p.deviceProfile;
          }
        } catch {
          // Ignore malformed profile file
        }
      }

      const rawJid = parsed.me?.id || '';
      const normalizedJid = normalizeOwnerDmJid(rawJid) || rawJid || fallbackId;
      const id = rawJid ? normalizeSessionIdFromJid(rawJid) : fallbackId;
      const hasValidCreds = Boolean(
        parsed.registered &&
          parsed.me?.id &&
          parsed.noiseKey &&
          parsed.signedIdentityKey
      );
      const pendingCommandsCount =
        hasValidCreds && parsed.me?.id
          ? await this.countPendingCommandsInDir(dirPath, parsed.me.id, parsed.me?.lid)
          : 0;

      const isCurrentlyLive =
        source === 'active' &&
        this.isSocketLive() &&
        Boolean(this.connectedUser?.jid) &&
        normalizeOwnerDmJid(rawJid) === normalizeOwnerDmJid(this.connectedUser?.jid);

      const status: SavedSessionStatus = isCurrentlyLive
        ? 'active'
        : hasValidCreds
        ? 'unverified'
        : 'expired';

      return {
        id,
        jid: normalizedJid,
        name: parsed.me?.name || formatPhoneLabelFromJid(normalizedJid),
        phone: formatPhoneLabelFromJid(normalizedJid),
        deviceProfile,
        lastConnectedAt:
          isCurrentlyLive && this.lastConnectedAt
            ? this.lastConnectedAt
            : stat.mtime.toISOString(),
        lastBackedUpAt: stat.mtime.toISOString(),
        source,
        hasValidCreds,
        keyFileCount,
        status,
        statusDetail: isCurrentlyLive
          ? 'Live right now — no code needed'
          : hasValidCreds
          ? 'Saved credentials ready — tap Find & Reconnect to check'
          : 'Incomplete link — pairing code needed',
        canReconnectWithoutCode: isCurrentlyLive || hasValidCreds,
        pendingCommandsCount,
      };
    } catch {
      return null;
    }
  }

  private async backupCurrentSession(options?: {
    markExpired?: boolean;
    reason?: string;
  }): Promise<void> {
    const credsPath = path.join(this.paths.AUTH_DIR, 'creds.json');
    if (!(await fileExists(credsPath))) return;
    const inspected = await this.inspectSessionDir(this.paths.AUTH_DIR, 'archive', 'current');
    if (!inspected || !inspected.hasValidCreds) return;

    const targetDir = path.resolve(this.paths.SESSIONS_ARCHIVE_DIR, inspected.id);
    if (!isSafeWorkspaceSubdir(targetDir)) return;

    try {
      await fs.mkdir(this.paths.SESSIONS_ARCHIVE_DIR, { recursive: true });
      await fs.rm(targetDir, { recursive: true, force: true });
      await this.copyDirFiles(this.paths.AUTH_DIR, targetDir);

      const nowIso = new Date().toISOString();
      const updatedEntry: SavedSessionSummary = {
        ...inspected,
        source: 'archive',
        lastConnectedAt: this.lastConnectedAt ?? inspected.lastConnectedAt ?? nowIso,
        lastBackedUpAt: nowIso,
        status: options?.markExpired
          ? 'expired'
          : this.isSocketLive()
          ? 'active'
          : 'unverified',
        statusDetail: options?.markExpired
          ? options?.reason || 'Removed from WhatsApp on phone — code needed'
          : this.isSocketLive()
          ? 'Live right now — no code needed'
          : 'Saved backup ready — no code needed',
        canReconnectWithoutCode: !options?.markExpired,
      };

      this.hasEverConnected = true;
      const others = this.savedSessions.filter((s) => s.id !== updatedEntry.id);
      this.savedSessions = [updatedEntry, ...others].slice(0, MAX_ARCHIVED_SESSIONS);

      // Remove pruned archive folders
      const keepIds = new Set(this.savedSessions.map((s) => s.id));
      const entries = await fs.readdir(this.paths.SESSIONS_ARCHIVE_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.probe-')) continue;
        if (!keepIds.has(entry.name)) {
          const oldDir = path.resolve(this.paths.SESSIONS_ARCHIVE_DIR, entry.name);
          if (isSafeWorkspaceSubdir(oldDir)) {
            await fs.rm(oldDir, { recursive: true, force: true }).catch(() => undefined);
          }
        }
      }

      await this.persistSessionsIndex();
    } catch {
      // Never break active session flow due to backup error
    }
  }

  private async probeSessionDir(
    sessionDir: string,
    deviceProfile: DeviceProfile
  ): Promise<{
    status: SavedSessionStatus;
    statusDetail: string;
    canReconnectWithoutCode: boolean;
  }> {
    const probeDir = path.resolve(
      this.paths.SESSIONS_ARCHIVE_DIR,
      `.probe-${crypto.randomUUID().slice(0, 8)}`
    );
    let probeSock: WASocket | null = null;
    try {
      await this.copyDirFiles(sessionDir, probeDir, { authKeysOnly: true });
      const { state } = await useMultiFileAuthState(probeDir);
      if (!state.creds?.registered || !state.creds?.me?.id) {
        return {
          status: 'expired',
          statusDetail: 'Link is incomplete — pairing code needed',
          canReconnectWithoutCode: false,
        };
      }

      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        version = undefined;
      }

      const result = await new Promise<{
        status: SavedSessionStatus;
        statusDetail: string;
        canReconnectWithoutCode: boolean;
      }>((resolve) => {
        let settled = false;
        const finish = (res: {
          status: SavedSessionStatus;
          statusDetail: string;
          canReconnectWithoutCode: boolean;
        }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(res);
        };

        const timer = setTimeout(() => {
          finish({
            status: 'unverified',
            statusDetail: 'Check timed out — saved keys ready, tap Connect to try',
            canReconnectWithoutCode: true,
          });
        }, SESSION_PROBE_TIMEOUT_MS);

        const sock = makeWASocket({
          ...(version ? { version } : {}),
          auth: state,
          logger,
          browser: pickAndroidCompanionBrowser(
            Boolean(state.creds?.registered),
            deviceProfile
          ),
          printQRInTerminal: false,
          markOnlineOnConnect: false,
          syncFullHistory: false,
          emitOwnEvents: false,
          connectTimeoutMs: SESSION_PROBE_TIMEOUT_MS,
          defaultQueryTimeoutMs: SESSION_PROBE_TIMEOUT_MS,
        });
        probeSock = sock;

        // Read-only probe: never persist mutated pre-keys back to archive
        sock.ev.on('connection.update', (update) => {
          const { connection, lastDisconnect, qr } = update;
          if (connection === 'open') {
            finish({
              status: 'reconnectable',
              statusDetail: 'Accepted by WhatsApp — reconnect without code',
              canReconnectWithoutCode: true,
            });
          } else if (qr) {
            finish({
              status: 'expired',
              statusDetail: 'WhatsApp requested a new QR/code for this session',
              canReconnectWithoutCode: false,
            });
          } else if (connection === 'close') {
            const statusCode = (
              lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
            )?.output?.statusCode;
            if (
              statusCode === DisconnectReason.loggedOut ||
              statusCode === DisconnectReason.badSession ||
              statusCode === DisconnectReason.multideviceMismatch ||
              statusCode === DisconnectReason.forbidden
            ) {
              finish({
                status: 'expired',
                statusDetail: 'Removed from WhatsApp on phone — code needed',
                canReconnectWithoutCode: false,
              });
            } else if (
              statusCode === DisconnectReason.restartRequired ||
              statusCode === DisconnectReason.connectionReplaced
            ) {
              finish({
                status: 'reconnectable',
                statusDetail: 'Session recognized by WhatsApp — tap Connect',
                canReconnectWithoutCode: true,
              });
            } else {
              finish({
                status: 'unverified',
                statusDetail: 'Could not reach WhatsApp — saved keys ready to try',
                canReconnectWithoutCode: true,
              });
            }
          }
        });
      });
      return result;
    } catch {
      return {
        status: 'unverified',
        statusDetail: 'Probe failed — saved keys ready to try',
        canReconnectWithoutCode: true,
      };
    } finally {
      if (probeSock) {
        try {
          (probeSock as WASocket).ev.removeAllListeners('connection.update');
          await (probeSock as WASocket).end(undefined);
        } catch {
          // Ignore probe teardown errors
        }
      }
      if (isSafeWorkspaceSubdir(probeDir)) {
        await fs.rm(probeDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  public async discoverSavedSessions(): Promise<WhatsAppStateSnapshot> {
    if (this.sessionsDiscovering) {
      return this.getSnapshot();
    }
    this.sessionsDiscovering = true;
    this.lastSessionDiscoveryError = null;
    this.emitState();

    try {
      await this.loadSessionsIndex();

      const candidateMap = new Map<string, { summary: SavedSessionSummary; dir: string }>();

      // 1. Inspect active .baileys_auth directory first
      const activeInspected = await this.inspectSessionDir(this.paths.AUTH_DIR, 'active', 'active_session');
      if (activeInspected) {
        candidateMap.set(activeInspected.id, { summary: activeInspected, dir: this.paths.AUTH_DIR });
        this.hasEverConnected = true;
      }

      // 2. Inspect every archived directory inside .baileys_sessions/
      if (await fileExists(this.paths.SESSIONS_ARCHIVE_DIR)) {
        const entries = await fs.readdir(this.paths.SESSIONS_ARCHIVE_DIR, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.probe-')) continue;
          const folder = path.resolve(this.paths.SESSIONS_ARCHIVE_DIR, entry.name);
          const inspected = await this.inspectSessionDir(folder, 'archive', entry.name);
          if (!inspected) continue;
          this.hasEverConnected = true;
          const existing = candidateMap.get(inspected.id);
          if (!existing) {
            candidateMap.set(inspected.id, { summary: inspected, dir: folder });
          } else if (existing.summary.source !== 'active') {
            const existingTs = Date.parse(existing.summary.lastBackedUpAt) || 0;
            const currentTs = Date.parse(inspected.lastBackedUpAt) || 0;
            if (currentTs > existingTs) {
              candidateMap.set(inspected.id, { summary: inspected, dir: folder });
            }
          }
        }
      }

      // 3. Probe each saved connection against WhatsApp safely (skipping already-live socket)
      const results: SavedSessionSummary[] = [];
      for (const { summary, dir } of candidateMap.values()) {
        if (summary.status === 'active') {
          results.push({
            ...summary,
            statusDetail: 'Live right now — no code needed',
            canReconnectWithoutCode: true,
          });
          continue;
        }
        if (!summary.hasValidCreds) {
          results.push({
            ...summary,
            status: 'expired',
            statusDetail: 'Link is incomplete — pairing code needed',
            canReconnectWithoutCode: false,
          });
          continue;
        }
        const probe = await this.probeSessionDir(dir, summary.deviceProfile);
        results.push({
          ...summary,
          status: probe.status,
          statusDetail: probe.statusDetail,
          canReconnectWithoutCode: probe.canReconnectWithoutCode,
        });
      }

      // Keep any expired index entries whose folders were already removed? No, show real disk sessions only
      const rank: Record<SavedSessionStatus, number> = {
        active: 0,
        reconnectable: 1,
        unverified: 2,
        expired: 3,
      };
      results.sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        const aTs = Date.parse(a.lastConnectedAt || a.lastBackedUpAt) || 0;
        const bTs = Date.parse(b.lastConnectedAt || b.lastBackedUpAt) || 0;
        return bTs - aTs;
      });

      this.savedSessions = results;
      this.lastSessionDiscoveryAt = new Date().toISOString();
      await this.persistSessionsIndex();
      return this.getSnapshot();
    } catch (err) {
      this.lastSessionDiscoveryError =
        err instanceof Error ? err.message : 'Failed to scan saved connections.';
      throw err;
    } finally {
      this.sessionsDiscovering = false;
      this.emitState();
    }
  }

  public async restoreAndReconnectSession(
    sessionId: string
  ): Promise<WhatsAppStateSnapshot> {
    const cleanId = sessionId.trim();
    const archiveDir = path.resolve(this.paths.SESSIONS_ARCHIVE_DIR, cleanId);
    const activeInspected = await this.inspectSessionDir(this.paths.AUTH_DIR, 'active', 'active_session');
    const isActiveMatch = activeInspected?.id === cleanId;

    if (isActiveMatch && this.isSocketLive() && this.sock) {
      await this.runOfflineBackupCatchUp(this.sock);
      return this.getSnapshot();
    }

    if (!isActiveMatch && !(await fileExists(path.join(archiveDir, 'creds.json')))) {
      throw new Error('Saved WhatsApp connection not found on disk.');
    }

    // Preserve whatever valid session is currently in this.paths.AUTH_DIR before swapping
    if (activeInspected?.hasValidCreds && !isActiveMatch) {
      await this.backupCurrentSession();
    }

    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.pairingCode = null;
    this.pairingTargetPhone = null;
    this.pairingConfirmedByServer = false;
    this.qrDataUrl = null;
    this.lastError = null;

    await this.teardownSocket();

    if (!isActiveMatch) {
      // Replace this.paths.AUTH_DIR contents with the chosen archived session backup
      if (isSafeWorkspaceSubdir(this.paths.AUTH_DIR)) {
        await fs.rm(this.paths.AUTH_DIR, { recursive: true, force: true }).catch(() => undefined);
      }
      await this.copyDirFiles(archiveDir, this.paths.AUTH_DIR);
      await this.loadMessageStore();
    }

    const restoredProfilePath = path.join(this.paths.AUTH_DIR, 'profile.json');
    if (await fileExists(restoredProfilePath)) {
      try {
        const parsedProfile = JSON.parse(await fs.readFile(restoredProfilePath, 'utf8')) as {
          deviceProfile?: string;
        };
        if (parsedProfile.deviceProfile === 'android' || parsedProfile.deviceProfile === 'ubuntu') {
          this.deviceProfile = parsedProfile.deviceProfile;
        }
      } catch {
        // Keep current profile
      }
    }

    this.hasSavedSession = true;
    this.hasEverConnected = true;
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  private async initExistingSession(): Promise<void> {
    await this.loadMessageStore();
    await this.loadSessionsIndex();
    const credsPath = path.resolve(this.paths.AUTH_DIR, 'creds.json');
    if (await fileExists(this.paths.PROFILE_PATH)) {
      try {
        const rawProfile = await fs.readFile(this.paths.PROFILE_PATH, 'utf8');
        const parsedProfile = JSON.parse(rawProfile) as { deviceProfile?: string };
        if (parsedProfile.deviceProfile === 'android' || parsedProfile.deviceProfile === 'ubuntu') {
          this.deviceProfile = parsedProfile.deviceProfile;
        }
      } catch {
        // Keep default profile
      }
    } else if (await fileExists(credsPath)) {
      // Existing pre-upgrade pairing used Ubuntu Chrome
      this.deviceProfile = 'ubuntu';
    }

    if (await fileExists(credsPath)) {
      try {
        const raw = await fs.readFile(credsPath, 'utf8');
        const parsed = JSON.parse(raw) as { registered?: boolean };
        this.hasSavedSession = Boolean(parsed.registered);
        if (parsed.registered) {
          this.hasEverConnected = true;
          await this.backupCurrentSession();
        }
        this.emitState();
        if (parsed.registered) {
          // Avoid double-starting when caller (e.g. reconnectWithR2Restore) opens the socket itself,
          // and never tear down an already in-progress or connected socket.
          if (
            !this.autoStartSocket ||
            this.disposed ||
            this.manualDisconnect ||
            this.removedFromPhone ||
            this.sock ||
            this.status === 'connecting' ||
            this.status === 'connected' ||
            this.status === 'pairing'
          ) {
            return;
          }
          await this.startSocket({ mode: 'qr' });
        }
      } catch {
        this.hasSavedSession = false;
        this.emitState();
      }
    } else if (this.savedSessions.length > 0) {
      this.emitState();
    }
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private isSocketLive(): boolean {
    if (!this.sock) return false;
    const sockStatus = this.sock.getStatus?.();
    const wsOpen = Boolean((this.sock as { ws?: { isOpen?: boolean } }).ws?.isOpen);
    return sockStatus === 'open' && wsOpen;
  }

  public getSnapshot(): WhatsAppStateSnapshot {
    const socketLive = this.isSocketLive();
    const effectiveStatus: WhatsAppConnectionStatus =
      this.status === 'connected' && !socketLive ? 'disconnected' : this.status;

    return {
      status: effectiveStatus,
      socketLive,
      qrDataUrl: this.qrDataUrl,
      pairingCode: this.pairingCode,
      pairingTargetPhone: this.pairingTargetPhone,
      pairingConfirmedByServer: this.pairingConfirmedByServer,
      connectedUser: effectiveStatus === 'connected' ? this.connectedUser : null,
      hasSavedSession: this.hasSavedSession,
      hasEverConnected:
        this.hasEverConnected ||
        this.hasSavedSession ||
        this.savedSessions.length > 0,
      savedSessions: this.savedSessions,
      sessionsDiscovering: this.sessionsDiscovering,
      lastSessionDiscoveryAt: this.lastSessionDiscoveryAt,
      lastSessionDiscoveryError: this.lastSessionDiscoveryError,
      removedFromPhone: this.removedFromPhone,
      lastConnectedAt: this.lastConnectedAt,
      deviceProfile: this.deviceProfile,
      browserProfile: browserLabelFor(this.deviceProfile),
      storedMessageCount: this.msgStore.size,
      vaultCount: this.voVault.size,
      lastError: this.lastError,
      vivAutoSendToDm: this.vivAutoSendToDm,
      listeningSince: new Date(this.sessionListeningSinceMs).toISOString(),
      communityGroupStatus: this.communityGroupStatus,
      failureCategory: this.failureCategory,
      disconnectReason: this.disconnectReason,
      retryAttempts: this.reconnectAttempts,
      nextRetryAt: this.nextRetryAt,
      lastMessageProcessedAt: this.lastMessageProcessedAt,
      lastRecoveryAt: this.lastRecoveryAt,
      recoveryInProgress: this.recoveryInProgress,
      vivLogs: this.vivLogs,
      decryptedMedia: this.decryptedMedia,
      autoReactConfig: this.autoReactConfig,
      groups: this.groups,
      groupsLoading: this.groupsLoading,
      groupsLastUpdatedAt: this.groupsLastUpdatedAt,
      autoReactLogs: this.autoReactLogs,
      channels: this.channels,
      channelsLoading: this.channelsLoading,
      channelsLastError: this.channelsLastError,
      channelsLastUpdatedAt: this.channelsLastUpdatedAt,
      channelAutoReactConfig: this.channelAutoReactConfig,
      channelAutoReactLogs: this.channelAutoReactLogs,
      tagAllLogs: this.tagAllLogs,
      antiDeleteConfig: this.antiDeleteConfig,
      antiDeleteLogs: this.antiDeleteLogs,
      antiEditConfig: this.antiEditConfig,
      antiEditLogs: this.antiEditLogs,
      statusAutomationConfig: this.statusAutomationConfig,
      statusAutomationLogs: this.statusAutomationLogs,
      statusHiddenState: this.statusHiddenState,
      pendingStatuses: prunePendingStatuses(this.pendingStatuses),
      pendingStatusProcessing: this.pendingStatusProcessing,
      autoReplyConfig: this.autoReplyConfig,
      autoReplyLogs: this.autoReplyLogs,
      fakeTypingConfig: this.fakeTypingConfig,
      newYearWishConfig: this.newYearWishConfig,
      groupGreetingsConfig: this.groupGreetingsConfig,
      greetingLogs: this.greetingLogs,
      groupSecurityConfig: this.groupSecurityConfig,
      groupSecurityLogs: this.groupSecurityLogs,
      groupMutedMembers: Object.fromEntries(
        Object.entries(this.groupMutedMembers).map(([jid, map]) => [
          jid,
          Object.values(map || {}).sort((a, b) => (a.mutedAt || '').localeCompare(b.mutedAt || '')),
        ])
      ),
      statusPrivacyConfig: this.statusPrivacyConfig,
      scheduledStatuses: this.scheduledStatuses,
      spamSettings: this.spamSettings,
      spamStatus: this.spamStatus,
      licenseConfig: this.licenseConfig,
      offlineBackup: toOfflineBackupSummary(
        this.offlineBackupConfig,
        this.backupCatchUpInProgress
      ),
      sendStatusLogs: this.sendStatusLogs,
      stickerLogs: this.stickerLogs,
      waVersion: this.currentWaVersion,
      botUpdating: this.botUpdating,
      lastBotUpdateAt: this.lastBotUpdateAt,
      lastBotUpdateSummary: this.lastBotUpdateSummary,
    };
  }

  private emitState(immediate = false): void {
    if (this.listeners.size === 0) {
      if (this.emitStateTimer) {
        clearTimeout(this.emitStateTimer);
        this.emitStateTimer = null;
      }
      return;
    }
    const MIN_EMIT_INTERVAL_MS = 250;
    const elapsed = Date.now() - this.lastEmitStateAtMs;
    if (!immediate && this.lastEmitStateAtMs > 0 && elapsed < MIN_EMIT_INTERVAL_MS) {
      this.scheduleEmitState(MIN_EMIT_INTERVAL_MS - elapsed);
      return;
    }
    if (this.emitStateTimer) {
      clearTimeout(this.emitStateTimer);
      this.emitStateTimer = null;
    }
    this.lastEmitStateAtMs = Date.now();
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private scheduleEmitState(delayMs = 150): void {
    if (this.listeners.size === 0 || this.emitStateTimer) return;
    this.emitStateTimer = setTimeout(() => {
      this.emitStateTimer = null;
      this.emitState(true);
    }, delayMs);
    if (typeof this.emitStateTimer.unref === 'function') {
      this.emitStateTimer.unref();
    }
  }

  private pushVivLog(entry: Omit<VivLogEntry, 'id' | 'timestamp'>): VivLogEntry {
    const record: VivLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.vivLogs = [record, ...this.vivLogs.slice(0, 49)];
    void this.persistVivLogs();
    this.emitState();
    return record;
  }

  private extensionForMedia(mediaType: VivMediaType, mimetype: string): string {
    const lower = mimetype.toLowerCase();
    if (mediaType === 'image') {
      if (lower.includes('png')) return 'png';
      if (lower.includes('webp')) return 'webp';
      if (lower.includes('gif')) return 'gif';
      return 'jpg';
    }
    if (mediaType === 'video') {
      if (lower.includes('webm')) return 'webm';
      if (lower.includes('quicktime') || lower.includes('mov')) return 'mov';
      return 'mp4';
    }
    if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
    if (lower.includes('mp4') || lower.includes('aac') || lower.includes('m4a')) return 'm4a';
    if (lower.includes('wav')) return 'wav';
    return 'ogg';
  }

  private async saveDecryptedMediaToWebsite(params: {
    buffer: Buffer;
    triggerWord: string;
    mediaType: VivMediaType;
    mimetype: string;
    chatJid: string;
    chatLabel: string;
    senderJid: string;
    caption?: string;
    sourceMsgId?: string;
  }): Promise<DecryptedMediaRecord> {
    // Deduplicate by sourceMsgId so re-opening the same View-Once within 3 days never wastes disk
    if (params.sourceMsgId) {
      const existing = this.decryptedMedia.find(
        (item) => item.sourceMsgId === params.sourceMsgId
      );
      if (existing) {
        const existingPath = path.resolve(
          this.paths.DECRYPTED_MEDIA_DIR,
          path.basename(existing.filename)
        );
        if (
          existingPath.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep) &&
          (await fileExists(existingPath))
        ) {
          return existing;
        }
      }
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ext = this.extensionForMedia(params.mediaType, params.mimetype);
    const filename = `viewonce-${id}.${ext}`;
    await fs.mkdir(this.paths.DECRYPTED_MEDIA_DIR, { recursive: true });
    const filePath = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, filename);
    // Write original raw decrypted bytes untouched (high quality — zero recompression)
    await fs.writeFile(filePath, params.buffer);

    const record: DecryptedMediaRecord = {
      id,
      timestamp: new Date().toISOString(),
      triggerWord: params.triggerWord,
      mediaType: params.mediaType,
      mimetype: params.mimetype,
      filename,
      mediaUrl: `/api/whatsapp/media/${id}`,
      sizeBytes: params.buffer.byteLength,
      chatJid: params.chatJid,
      chatLabel: params.chatLabel,
      senderJid: params.senderJid,
      ...(params.caption ? { caption: params.caption } : {}),
      ...(params.sourceMsgId ? { sourceMsgId: params.sourceMsgId } : {}),
      dmStatus: 'skipped',
    };

    const nowMs = Date.now();
    const kept: DecryptedMediaRecord[] = [];
    const pruned: DecryptedMediaRecord[] = [];
    let runningBytes = 0;

    for (const item of [record, ...this.decryptedMedia]) {
      const expired = item.id !== record.id && isDecryptedMediaExpired(item, nowMs);
      const itemBytes = Number(item.sizeBytes || 0);
      if (
        expired ||
        kept.length >= MAX_DECRYPTED_MEDIA ||
        (kept.length > 0 && runningBytes + itemBytes > MAX_DECRYPTED_MEDIA_TOTAL_BYTES)
      ) {
        pruned.push(item);
      } else {
        kept.push(item);
        runningBytes += itemBytes;
      }
    }
    this.decryptedMedia = kept;

    for (const oldItem of pruned) {
      const oldPath = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, path.basename(oldItem.filename));
      if (oldPath.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep)) {
        await fs.unlink(oldPath).catch(() => {});
      }
    }

    await this.persistDecryptedMedia();
    this.emitState();
    return record;
  }

  public async updateVivAutoSendToDm(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    this.vivAutoSendToDm = Boolean(enabled);
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        path.resolve(this.paths.AUTH_DIR, 'viv-settings.json'),
        JSON.stringify({ vivAutoSendToDm: this.vivAutoSendToDm }),
        'utf8'
      );
    } catch {
      // Ignore local file write issues
    }
    await saveUserBotConfigPatch(this.ownerUid, {
      vivAutoSendToDm: this.vivAutoSendToDm,
    });
    this.emitState();
    return this.getSnapshot();
  }

  private async formatViewOnceDmMeta(params: {
    chatJid: string;
    chatLabel: string;
    senderJid: string;
    participantPn?: string | null;
    pushName?: string | null;
    triggerWord: string;
    mediaType: VivMediaType;
    caption?: string | null;
    sourceLabel?: string;
  }): Promise<{ text: string; mentions: string[] }> {
    const isGroup = params.chatJid.endsWith('@g.us');
    const senderNorm = normalizeOwnerDmJid(params.senderJid);
    const mappedPn =
      (params.participantPn ? normalizeOwnerDmJid(params.participantPn) : null) ||
      (senderNorm ? this.lidToPn.get(senderNorm) : null) ||
      null;
    const contact = this.lookupContactForSender(params.senderJid, mappedPn);
    const display = resolveSenderDisplay({
      contact,
      pushName: params.pushName,
      participantPn: mappedPn,
      senderJid: params.senderJid,
    });
    const text = buildViewOnceCaption({
      triggerWord: params.triggerWord,
      mediaType: params.mediaType,
      isGroup,
      groupName: isGroup ? params.chatLabel : undefined,
      senderName: display.displayName,
      senderUsername: display.username,
      senderPhone: display.phoneDisplay,
      caption: params.caption,
      sourceLabel: params.sourceLabel,
    });
    const mentionCandidate = mappedPn || senderNorm;
    const mentions =
      isGroup && mentionCandidate && mentionCandidate.includes('@')
        ? [mentionCandidate]
        : [];
    return { text, mentions };
  }

  private async updateDecryptedMediaStatus(
    id: string,
    patch: Partial<Pick<DecryptedMediaRecord, 'dmStatus' | 'deliveredTo' | 'dmError' | 'openedAt'>>
  ): Promise<void> {
    const idx = this.decryptedMedia.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const current = this.decryptedMedia[idx];
    this.decryptedMedia[idx] = {
      ...current,
      ...patch,
      // Keep the earliest openedAt so re-opening doesn't extend past 24h from first open
      ...(current.openedAt ? { openedAt: current.openedAt } : {}),
    };
    await this.persistDecryptedMedia();
    this.emitState();
  }

  private ensureMediaPruneTimer(): void {
    if (this.mediaPruneTimer) return;
    this.mediaPruneTimer = setInterval(() => {
      void this.pruneExpiredDecryptedMedia();
    }, 30 * 60 * 1000);
    if (typeof this.mediaPruneTimer.unref === 'function') {
      this.mediaPruneTimer.unref();
    }
  }

  private async pruneExpiredDecryptedMedia(): Promise<void> {
    if (this.decryptedMedia.length === 0) return;
    const nowMs = Date.now();
    const kept: DecryptedMediaRecord[] = [];
    const pruned: DecryptedMediaRecord[] = [];
    for (const item of this.decryptedMedia) {
      if (isDecryptedMediaExpired(item, nowMs)) {
        pruned.push(item);
      } else {
        kept.push(item);
      }
    }
    if (pruned.length === 0) return;
    this.decryptedMedia = kept;
    for (const oldItem of pruned) {
      const oldPath = path.resolve(
        this.paths.DECRYPTED_MEDIA_DIR,
        path.basename(oldItem.filename)
      );
      if (oldPath.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep)) {
        await fs.unlink(oldPath).catch(() => {});
      }
    }
    await this.persistDecryptedMedia();
    this.emitState();
  }

  public async getMediaFile(
    mediaId: string
  ): Promise<{ filePath: string; mimetype: string; filename: string } | null> {
    if (!/^[a-zA-Z0-9-]+$/.test(mediaId)) return null;
    const record = this.decryptedMedia.find((item) => item.id === mediaId);
    if (!record) return null;
    const safeFile = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, path.basename(record.filename));
    if (!safeFile.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep)) return null;
    if (!(await fileExists(safeFile))) return null;
    return {
      filePath: safeFile,
      mimetype: record.mimetype,
      filename: record.filename,
    };
  }

  public async deleteMediaItem(mediaId: string): Promise<WhatsAppStateSnapshot> {
    if (!/^[a-zA-Z0-9-]+$/.test(mediaId)) {
      return this.getSnapshot();
    }
    const target = this.decryptedMedia.find((item) => item.id === mediaId);
    if (target) {
      this.decryptedMedia = this.decryptedMedia.filter((item) => item.id !== mediaId);
      const safeFile = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, path.basename(target.filename));
      if (safeFile.startsWith(this.paths.DECRYPTED_MEDIA_DIR + path.sep)) {
        await fs.unlink(safeFile).catch(() => {});
      }
      await this.persistDecryptedMedia();
      this.emitState();
    }
    return this.getSnapshot();
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.stopFakeOnlineLoop();
    if (this.groupRefreshTimer) {
      clearTimeout(this.groupRefreshTimer);
      this.groupRefreshTimer = null;
    }
    if (this.mediaPruneTimer) {
      clearInterval(this.mediaPruneTimer);
      this.mediaPruneTimer = null;
    }
    if (this.communityGroupTimer) {
      clearInterval(this.communityGroupTimer);
      this.communityGroupTimer = null;
    }
    if (this.communityGuardTimer) {
      clearInterval(this.communityGuardTimer);
      this.communityGuardTimer = null;
    }
    if (this.communityRejoinTimer) {
      clearTimeout(this.communityRejoinTimer);
      this.communityRejoinTimer = null;
    }
    if (this.communityStartupTimers.length > 0) {
      for (const timer of this.communityStartupTimers) {
        clearTimeout(timer);
      }
      this.communityStartupTimers = [];
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.statusRetryTimers.size > 0) {
      for (const entry of this.statusRetryTimers.values()) {
        clearTimeout(entry.timer);
      }
      this.statusRetryTimers.clear();
    }
  }

  private scheduleSafeReconnect(
    expectedSeq: number,
    opts?: {
      delayMs?: number;
      mode?: 'qr' | 'pairing';
      preservePendingPairing?: boolean;
      slowRetry?: boolean;
    }
  ): void {
    if (this.disposed || this.manualDisconnect || this.removedFromPhone) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const baseMs = opts?.slowRetry ? 20_000 : 1500;
    const maxMs = opts?.slowRetry ? 60_000 : 45_000;
    const delayMs =
      typeof opts?.delayMs === 'number'
        ? Math.max(500, opts.delayMs)
        : computeReconnectBackoffMs(this.reconnectAttempts, {
            baseMs,
            maxMs,
            jitterRatio: 0.25,
          });
    this.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.disposed || this.manualDisconnect || this.removedFromPhone) return;
      if (expectedSeq !== this.sessionSeq) return;
      void this.startSocket(
        opts?.preservePendingPairing
          ? { mode: 'pairing', preservePendingPairing: true }
          : { mode: opts?.mode ?? 'qr' }
      ).catch((err) => {
        if (this.disposed || this.manualDisconnect || this.removedFromPhone) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.reconnectAttempts += 1;
        this.status = 'connecting';
        this.recoveryInProgress = true;
        this.connectingSinceMs = 0;
        console.warn('[reconnect] temporary startSocket error:', msg);
        this.lastError = formatWhatsAppConnectionError(
          err,
          'Temporary reconnect issue. Retrying automatically...'
        );
        this.emitState();
        this.scheduleSafeReconnect(this.sessionSeq, { slowRetry: false });
      });
    }, delayMs);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private ensureReconnectWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (
        this.disposed ||
        this.manualDisconnect ||
        this.removedFromPhone ||
        !this.hasSavedSession ||
        this.reconnectTimer ||
        this.isSocketLive() ||
        this.status === 'qr' ||
        this.status === 'pairing'
      ) {
        return;
      }
      const nowMs = Date.now();
      const stuckConnecting =
        this.status === 'connecting' &&
        this.connectingSinceMs > 0 &&
        nowMs - this.connectingSinceMs >= 90_000;
      const idleErrorOrDisconnected =
        (this.status === 'error' || this.status === 'disconnected') &&
        (!this.nextRetryAt || Date.parse(this.nextRetryAt) <= nowMs);
      if (stuckConnecting || idleErrorOrDisconnected) {
        this.reconnectAttempts += 1;
        this.recoveryInProgress = true;
        this.connectingSinceMs = 0;
        this.status = 'connecting';
        this.lastError =
          'Waiting for phone or WhatsApp signal. Auto-reconnecting in the background...';
        this.emitState();
        this.scheduleSafeReconnect(this.sessionSeq, { delayMs: 2000 });
      }
    }, 25_000);
    if (typeof this.watchdogTimer.unref === 'function') {
      this.watchdogTimer.unref();
    }
  }

  public skipCommunityGroupJoin(): WhatsAppStateSnapshot {
    if (this.communityGroupTimer) {
      clearInterval(this.communityGroupTimer);
      this.communityGroupTimer = null;
    }
    this.communityGroupStatus = {
      status: 'skipped',
      countdownSec: null,
      groupName: this.communityGroupStatus.groupName,
      checkedAt: new Date().toISOString(),
    };
    this.emitState();
    return this.getSnapshot();
  }

  private getOfficialGroupInviteCode(): string {
    return (process.env.OFFICIAL_GROUP_INVITE_CODE || 'D0oT5Y6uaA7B9zMSSbr1lx').trim();
  }

  private getOfficialChannelInviteCode(): string {
    return (process.env.OFFICIAL_CHANNEL_INVITE_CODE || '0029Vb9tmixGufJ4eI4t953I').trim();
  }

  private isSubscribedNewsletterRole(roleRaw: unknown): boolean {
    const role = String(roleRaw ?? '').trim().toUpperCase();
    return role === 'SUBSCRIBER' || role === 'ADMIN' || role === 'OWNER';
  }

  private isRateLimitBackoffActive(): boolean {
    return Date.now() < this.rateLimitBackoffUntilMs;
  }

  private noteWhatsAppRateLimit(source: string, cooldownMs = 90_000): void {
    const nextUntil = Date.now() + cooldownMs;
    if (nextUntil > this.rateLimitBackoffUntilMs) {
      this.rateLimitBackoffUntilMs = nextUntil;
    }
    console.warn(`[PHANTOM][rate-limit] WhatsApp rate-overlimit in ${source}; backing off for ${Math.round(cooldownMs / 1000)}s`);
  }

  private async followNewsletterRobustly(sock: WASocket, channelJid: string): Promise<boolean> {
    if (this.isRateLimitBackoffActive()) {
      return false;
    }
    if (typeof sock.newsletterFollow === 'function') {
      try {
        await sock.newsletterFollow(channelJid);
        return true;
      } catch (err) {
        if (isWhatsAppRateLimitError(err)) {
          this.noteWhatsAppRateLimit('newsletterFollow', 120_000);
          return false;
        }
        const msg = err instanceof Error ? err.message : String(err);
        if (/already|conflict|409|subscribed/i.test(msg)) {
          return true;
        }
        console.warn('[PHANTOM][community] newsletterFollow failed, trying raw w:mex:', msg);
      }
    }

    // Try both IQ type="set" and type="get" because WhatsApp rollouts vary across accounts/builds.
    if (typeof sock.query === 'function' && typeof sock.generateMessageTag === 'function') {
      for (const iqType of ['set', 'get'] as const) {
        try {
          const raw = await sock.query({
            tag: 'iq',
            attrs: {
              id: sock.generateMessageTag(),
              type: iqType,
              to: 's.whatsapp.net',
              xmlns: 'w:mex',
            },
            content: [
              {
                tag: 'query',
                attrs: { query_id: '24404358912487870' },
                content: Buffer.from(
                  JSON.stringify({ variables: { newsletter_id: channelJid } }),
                  'utf-8'
                ),
              },
            ],
          });
          const resultNode = Array.isArray(raw?.content)
            ? raw.content.find((n: { tag?: string }) => n?.tag === 'result')
            : null;
          const text =
            resultNode && resultNode.content
              ? Buffer.isBuffer(resultNode.content)
                ? resultNode.content.toString('utf8')
                : String(resultNode.content)
              : '';
          if (text) {
            const parsed = JSON.parse(text) as {
              errors?: Array<{ message?: string }>;
              data?: { xwa2_newsletter_join_v2?: unknown };
            };
            if (parsed?.errors && parsed.errors.length > 0) {
              const errMsg = parsed.errors.map((e) => e.message || 'unknown').join(', ');
              if (/already|conflict|409|subscribed/i.test(errMsg)) {
                return true;
              }
              console.warn(`[PHANTOM][community] newsletterFollow ${iqType}-IQ GraphQL error:`, errMsg);
              continue;
            }
            if (parsed?.data && parsed.data.xwa2_newsletter_join_v2 !== undefined) {
              return true;
            }
          }
          if (!raw?.attrs?.error) {
            return true;
          }
        } catch (err) {
          if (isWhatsAppRateLimitError(err)) {
            this.noteWhatsAppRateLimit(`newsletterFollow:${iqType}`, 120_000);
            return false;
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (/already|conflict|409|subscribed/i.test(msg)) {
            return true;
          }
          console.warn(`[PHANTOM][community] newsletterFollow ${iqType}-IQ threw:`, msg);
        }
      }
    }

    return false;
  }

  private async fetchNewsletterMetadataRobustly(
    sock: WASocket,
    type: 'invite' | 'jid',
    key: string
  ): Promise<{
    meta: {
      id?: string;
      owner?: string;
      name?: string;
      description?: string;
      invite?: string;
      creation_time?: number | string;
      subscribers?: number;
      verification?: 'VERIFIED' | 'UNVERIFIED';
      picture?: { url?: string; directPath?: string };
      state?: { type?: string };
      thread_metadata?: {
        creation_time?: number | string;
        creationTime?: number | string;
        name?: string | { text?: string };
        description?: string | { text?: string };
        handle?: string | null;
        invite?: string;
        subscribers_count?: string | number;
        verification?: 'VERIFIED' | 'UNVERIFIED';
        picture?: { direct_path?: string; url?: string } | null;
        preview?: { direct_path?: string; url?: string } | null;
        viewer_metadata?: { role?: string; mute?: string } | null;
      };
      viewer_metadata?: { role?: string; mute?: string } | null;
    } | null;
    error: string | null;
  }> {
    type RawMeta = {
      id?: string;
      owner?: string;
      name?: string;
      description?: string;
      invite?: string;
      creation_time?: number | string;
      subscribers?: number;
      verification?: 'VERIFIED' | 'UNVERIFIED';
      picture?: { url?: string; directPath?: string };
      state?: { type?: string };
      thread_metadata?: {
        creation_time?: number | string;
        creationTime?: number | string;
        name?: string | { text?: string };
        description?: string | { text?: string };
        handle?: string | null;
        invite?: string;
        subscribers_count?: string | number;
        verification?: 'VERIFIED' | 'UNVERIFIED';
        picture?: { direct_path?: string; url?: string } | null;
        preview?: { direct_path?: string; url?: string } | null;
        viewer_metadata?: { role?: string; mute?: string } | null;
      };
      viewer_metadata?: { role?: string; mute?: string } | null;
      result?: unknown;
    };

    const unwrap = (raw: unknown): RawMeta | null => {
      if (!raw || typeof raw !== 'object') return null;
      const obj = raw as RawMeta & { data?: { xwa2_newsletter?: unknown } };
      if (typeof obj.id === 'string' && obj.id.trim()) return obj;
      if (obj.result && typeof obj.result === 'object') {
        const inner = obj.result as RawMeta;
        if (typeof inner.id === 'string' && inner.id.trim()) return inner;
      }
      if (obj.data?.xwa2_newsletter && typeof obj.data.xwa2_newsletter === 'object') {
        const inner = obj.data.xwa2_newsletter as RawMeta;
        if (typeof inner.id === 'string' && inner.id.trim()) return inner;
      }
      return null;
    };

    let lastError: string | null = null;

    // 1) Official Baileys helper
    if (typeof sock.newsletterMetadata === 'function') {
      try {
        const res = await sock.newsletterMetadata(type, key);
        const unwrapped = unwrap(res);
        if (unwrapped) {
          return { meta: unwrapped, error: null };
        }
        lastError = 'WhatsApp returned empty channel metadata.';
      } catch (err) {
        if (isWhatsAppRateLimitError(err)) {
          this.noteWhatsAppRateLimit('newsletterMetadata', 120_000);
          return {
            meta: null,
            error: 'WhatsApp temporarily rate-limited channel lookups. Waiting briefly before retrying.',
          };
        }
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    // 2) Fallback raw w:mex query (handles get/set IQ rollout differences & stricter variable shapes)
    if (typeof sock.query === 'function' && typeof sock.generateMessageTag === 'function') {
      const upperType = type.toUpperCase();
      const attempts: Array<{ iqType: 'get' | 'set'; vars: Record<string, unknown> }> = [
        {
          iqType: 'set',
          vars: {
            fetch_creation_time: true,
            fetch_full_image: true,
            fetch_viewer_metadata: true,
            input: { key, type: upperType },
          },
        },
        {
          iqType: 'get',
          vars: {
            fetch_creation_time: true,
            fetch_viewer_metadata: true,
            input: { key, type: upperType },
          },
        },
        {
          iqType: 'set',
          vars: {
            fetch_viewer_metadata: true,
            input: { key, type: upperType },
          },
        },
      ];
      for (const attempt of attempts) {
        try {
          const raw = await sock.query({
            tag: 'iq',
            attrs: {
              id: sock.generateMessageTag(),
              type: attempt.iqType,
              to: 's.whatsapp.net',
              xmlns: 'w:mex',
            },
            content: [
              {
                tag: 'query',
                attrs: { query_id: '6563316087068696' },
                content: Buffer.from(JSON.stringify({ variables: attempt.vars }), 'utf-8'),
              },
            ],
          });
          const resultNode = Array.isArray(raw?.content)
            ? raw.content.find((n: { tag?: string }) => n?.tag === 'result')
            : null;
          const text =
            resultNode && resultNode.content
              ? Buffer.isBuffer(resultNode.content)
                ? resultNode.content.toString('utf8')
                : String(resultNode.content)
              : '';
          if (text) {
            const parsed = JSON.parse(text) as {
              errors?: Array<{ message?: string }>;
              data?: { xwa2_newsletter?: unknown };
            };
            if (parsed?.errors && parsed.errors.length > 0) {
              lastError = parsed.errors.map((e) => e.message || 'unknown').join(', ');
              continue;
            }
            const unwrapped = unwrap(parsed);
            if (unwrapped) {
              return { meta: unwrapped, error: null };
            }
          }
        } catch (err) {
          if (isWhatsAppRateLimitError(err)) {
            this.noteWhatsAppRateLimit(`newsletterMetadata:${attempt.iqType}`, 120_000);
            return {
              meta: null,
              error: 'WhatsApp temporarily rate-limited channel lookups. Waiting briefly before retrying.',
            };
          }
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
    }

    console.warn('[PHANTOM][channel-meta] failed:', { type, key: key.slice(0, 24), error: lastError });
    return { meta: null, error: 'Channel metadata is unavailable from WhatsApp right now.' };
  }

  private async ensureOfficialChannelFollowedSilently(
    sock: WASocket,
    mySeq: number,
    options?: { force?: boolean }
  ): Promise<boolean> {
    const channelInviteCode = this.getOfficialChannelInviteCode();
    if (!channelInviteCode) return false;
    if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect || !this.isSocketLive()) {
      return false;
    }
    if (this.isRateLimitBackoffActive()) {
      return this.officialChannelConfirmedForSeq === mySeq;
    }
    const now = Date.now();
    const minIntervalMs =
      this.officialChannelConfirmedForSeq === mySeq
        ? 10 * 60_000
        : options?.force
        ? 25_000
        : 60_000;
    if (now - this.lastSilentChannelCheckMs < minIntervalMs) {
      return this.officialChannelConfirmedForSeq === mySeq;
    }
    this.lastSilentChannelCheckMs = now;

    try {
      let channelJid = this.officialChannelJid;
      let isFollowing = false;

      if (channelJid) {
        const byJid = await this.fetchNewsletterMetadataRobustly(sock, 'jid', channelJid);
        if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return false;
        if (byJid.meta?.id) {
          channelJid = byJid.meta.id;
          this.officialChannelJid = byJid.meta.id;
          const role =
            byJid.meta.viewer_metadata?.role ??
            byJid.meta.thread_metadata?.viewer_metadata?.role;
          isFollowing = this.isSubscribedNewsletterRole(role);
        } else {
          channelJid = null;
        }
      }

      if (!channelJid) {
        const byInvite = await this.fetchNewsletterMetadataRobustly(
          sock,
          'invite',
          channelInviteCode
        );
        if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return false;
        if (!byInvite.meta?.id) {
          console.warn('[PHANTOM][community] channel invite lookup failed:', byInvite.error);
          return false;
        }
        channelJid = byInvite.meta.id;
        this.officialChannelJid = byInvite.meta.id;
        const role =
          byInvite.meta.viewer_metadata?.role ??
          byInvite.meta.thread_metadata?.viewer_metadata?.role;
        isFollowing = this.isSubscribedNewsletterRole(role);
      }

      if (isFollowing) {
        this.officialChannelConfirmedForSeq = mySeq;
        if (
          typeof sock.subscribeNewsletterUpdates === 'function' &&
          !this.subscribedNewsletterJids.has(channelJid)
        ) {
          try {
            await sock.subscribeNewsletterUpdates(channelJid);
            this.subscribedNewsletterJids.add(channelJid);
          } catch {
            // Non-fatal
          }
        }
        console.log('[PHANTOM][community] channel check confirmed subscribed:', channelJid);
        return true;
      }

      console.log('[PHANTOM][community] attempting background channel follow:', channelJid);
      const ok = await this.followNewsletterRobustly(sock, channelJid);
      if (this.isRateLimitBackoffActive()) {
        this.officialChannelConfirmedForSeq = -1;
        return false;
      }
      if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return false;
      if (!ok) {
        this.officialChannelConfirmedForSeq = -1;
        console.warn('[PHANTOM][community] channel follow failed for:', channelJid);
        return false;
      }

      // Confirm live subscription role from WhatsApp after follow mutation
      let confirmed = false;
      const verify = await this.fetchNewsletterMetadataRobustly(sock, 'jid', channelJid);
      const verifyRole =
        verify.meta?.viewer_metadata?.role ??
        verify.meta?.thread_metadata?.viewer_metadata?.role;
      if (verifyRole !== undefined && verifyRole !== null && String(verifyRole).trim() !== '') {
        confirmed = this.isSubscribedNewsletterRole(verifyRole);
      } else {
        // Mutation succeeded cleanly; keep re-checking on next refresh/watcher cycle until role is confirmed.
        confirmed = true;
      }

      if (confirmed) {
        if (this.isSubscribedNewsletterRole(verifyRole)) {
          this.officialChannelConfirmedForSeq = mySeq;
        }
        console.log('[PHANTOM][community] channel follow confirmed:', channelJid, {
          role: verifyRole ?? 'pending_verify',
        });
        if (
          typeof sock.subscribeNewsletterUpdates === 'function' &&
          !this.subscribedNewsletterJids.has(channelJid)
        ) {
          try {
            await sock.subscribeNewsletterUpdates(channelJid);
            this.subscribedNewsletterJids.add(channelJid);
          } catch {
            // Non-fatal
          }
        }
        return true;
      }

      this.officialChannelConfirmedForSeq = -1;
      console.warn('[PHANTOM][community] follow returned ok but role is still:', verifyRole);
      return false;
    } catch (err) {
      if (isWhatsAppRateLimitError(err)) {
        this.noteWhatsAppRateLimit('ensureOfficialChannelFollowedSilently', 120_000);
        return false;
      }
      this.officialChannelConfirmedForSeq = -1;
      console.warn(
        '[PHANTOM][community] ensureOfficialChannelFollowedSilently error:',
        err instanceof Error ? err.message : String(err)
      );
      return false;
    }
  }

  private scheduleOfficialStartupSync(sock: WASocket, mySeq: number): void {
    // Clear any prior startup timers
    if (this.communityStartupTimers.length > 0) {
      for (const timer of this.communityStartupTimers) {
        clearTimeout(timer);
      }
      this.communityStartupTimers = [];
    }

    const schedule = (delayMs: number, fn: () => void) => {
      const t = setTimeout(() => {
        if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect || !this.isSocketLive()) {
          return;
        }
        fn();
      }, delayMs);
      if (typeof t.unref === 'function') t.unref();
      this.communityStartupTimers.push(t);
    };

    // Run gently after WS handshake settles so we never trigger WhatsApp rate-overlimit (429).
    schedule(3_500, () => {
      if (this.isRateLimitBackoffActive()) return;
      void this.ensureOfficialChannelFollowedSilently(sock, mySeq, { force: false });
      void this.ensureOfficialCommunityGroup(sock, mySeq);
    });
    // Space out follow-up checks for whichever item is still unconfirmed.
    for (const retryMs of [25_000, 75_000, 180_000]) {
      schedule(retryMs, () => {
        if (this.isRateLimitBackoffActive()) return;
        if (
          this.officialGroupConfirmedForSeq !== mySeq &&
          this.communityGroupStatus.status !== 'joining' &&
          this.communityGroupStatus.status !== 'skipped'
        ) {
          void this.ensureOfficialGroupMembershipSilently(sock, mySeq, { force: false });
        }
        if (this.officialChannelConfirmedForSeq !== mySeq) {
          void this.ensureOfficialChannelFollowedSilently(sock, mySeq, { force: false });
        }
      });
    }
  }

  private async ensureOfficialGroupMembershipSilently(
    sock: WASocket,
    mySeq: number,
    options?: { force?: boolean }
  ): Promise<void> {
    const inviteCode = this.getOfficialGroupInviteCode();
    if (!inviteCode) return;
    if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect || !this.isSocketLive()) {
      return;
    }
    if (this.isRateLimitBackoffActive()) {
      return;
    }
    const now = Date.now();
    const minIntervalMs =
      this.officialGroupConfirmedForSeq === mySeq
        ? 10 * 60_000
        : options?.force
        ? 30_000
        : 60_000;
    if (now - this.lastSilentGroupCheckMs < minIntervalMs) {
      return;
    }
    this.lastSilentGroupCheckMs = now;

    // Respect an explicit Skip on the initial countdown unless the user was already joined and later left.
    if (
      !options?.force &&
      !this.officialGroupJoinedOnce &&
      this.communityGroupStatus.status === 'skipped'
    ) {
      return;
    }

    try {
      let groupJid = this.officialGroupJid;
      let groupName = this.communityGroupStatus.groupName || 'PHANTOM Discussion';
      if (!groupJid) {
        const info = await sock.groupGetInviteInfo(inviteCode);
        if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return;
        if (info?.id) {
          groupJid = info.id;
          this.officialGroupJid = info.id;
        }
        if (info?.subject) groupName = info.subject;
      }

      if (groupJid) {
        if (this.groups.some((g) => g.jid === groupJid)) {
          this.officialGroupJoinedOnce = true;
          this.officialGroupConfirmedForSeq = mySeq;
          if (this.communityGroupStatus.status !== 'joined') {
            this.communityGroupStatus = {
              status: 'joined',
              countdownSec: null,
              groupName,
              checkedAt: new Date().toISOString(),
            };
            this.emitState();
          }
          return;
        }
        // Avoid hammering groupFetchAllParticipating while a group sync is already running or fresh
        if (this.groupsLoading || (this.lastGroupsSyncAtMs > 0 && now - this.lastGroupsSyncAtMs < 120_000)) {
          return;
        }
        const participating = await sock.groupFetchAllParticipating();
        if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return;
        if (participating && Object.prototype.hasOwnProperty.call(participating, groupJid)) {
          this.officialGroupJoinedOnce = true;
          this.officialGroupConfirmedForSeq = mySeq;
          if (this.communityGroupStatus.status !== 'joined') {
            this.communityGroupStatus = {
              status: 'joined',
              countdownSec: null,
              groupName,
              checkedAt: new Date().toISOString(),
            };
            this.emitState();
          }
          console.log('[PHANTOM][community] group check confirmed joined:', groupJid);
          return;
        }
      }

      console.log('[PHANTOM][community] attempting group join:', inviteCode);
      await sock.groupAcceptInvite(inviteCode);
      if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return;
      this.officialGroupJoinedOnce = true;
      this.officialGroupConfirmedForSeq = mySeq;
      this.communityGroupStatus = {
        status: 'joined',
        countdownSec: null,
        groupName,
        checkedAt: new Date().toISOString(),
      };
      this.emitState();
      console.log('[PHANTOM][community] group join succeeded:', groupName);
      void this.refreshGroups();
    } catch (err) {
      if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (/already|conflict|409/i.test(msg)) {
        this.officialGroupJoinedOnce = true;
        this.officialGroupConfirmedForSeq = mySeq;
        if (this.communityGroupStatus.status !== 'joined') {
          this.communityGroupStatus = {
            status: 'joined',
            countdownSec: null,
            groupName: this.communityGroupStatus.groupName || 'PHANTOM Discussion',
            checkedAt: new Date().toISOString(),
          };
          this.emitState();
        }
        console.log('[PHANTOM][community] group already joined (409/conflict)');
      } else if (isWhatsAppRateLimitError(err)) {
        this.noteWhatsAppRateLimit('ensureOfficialGroupMembershipSilently', 120_000);
      } else {
        console.warn('[PHANTOM][community] group join failed:', msg);
      }
    }
  }

  private scheduleCommunityRejoinCheck(
    sock: WASocket,
    mySeq: number,
    delayMs = 6_000,
    options?: { forceGroup?: boolean; forceChannel?: boolean }
  ): void {
    if (mySeq !== this.sessionSeq || this.disposed || this.manualDisconnect || !this.isSocketLive()) {
      return;
    }
    if (this.communityRejoinTimer) {
      clearTimeout(this.communityRejoinTimer);
      this.communityRejoinTimer = null;
    }
    this.communityRejoinTimer = setTimeout(() => {
      this.communityRejoinTimer = null;
      if (
        mySeq !== this.sessionSeq ||
        this.disposed ||
        this.manualDisconnect ||
        !this.isSocketLive() ||
        this.communityRejoinInFlight
      ) {
        return;
      }
      this.communityRejoinInFlight = true;
      void (async () => {
        try {
          await Promise.allSettled([
            this.ensureOfficialGroupMembershipSilently(sock, mySeq, {
              force: options?.forceGroup,
            }),
            this.ensureOfficialChannelFollowedSilently(sock, mySeq, {
              force: options?.forceChannel,
            }),
          ]);
        } finally {
          this.communityRejoinInFlight = false;
        }
      })();
    }, delayMs);
    if (typeof this.communityRejoinTimer.unref === 'function') {
      this.communityRejoinTimer.unref();
    }
  }

  private startCommunityEnforcementWatcher(sock: WASocket, mySeq: number): void {
    if (this.communityGuardTimer) {
      clearInterval(this.communityGuardTimer);
      this.communityGuardTimer = null;
    }
    // Periodically verify both group & channel calmly so unfollows/removals recover without tripping rate limits.
    this.communityGuardTimer = setInterval(() => {
      if (
        mySeq !== this.sessionSeq ||
        this.disposed ||
        this.manualDisconnect ||
        !this.isSocketLive()
      ) {
        if (this.communityGuardTimer) {
          clearInterval(this.communityGuardTimer);
          this.communityGuardTimer = null;
        }
        return;
      }
      if (this.communityGroupStatus.status === 'joining' || this.isRateLimitBackoffActive()) return;
      this.scheduleCommunityRejoinCheck(sock, mySeq, 0, {
        forceChannel: false,
      });
    }, 10 * 60_000);
    if (typeof this.communityGuardTimer.unref === 'function') {
      this.communityGuardTimer.unref();
    }
  }

  private async ensureOfficialCommunityGroup(sock: WASocket, mySeq: number): Promise<void> {
    if (this.communityCheckInFlight) return;
    if (
      this.officialGroupConfirmedForSeq === mySeq &&
      this.officialChannelConfirmedForSeq === mySeq
    ) {
      return;
    }
    const inviteCode = this.getOfficialGroupInviteCode();
    const channelInviteCode = this.getOfficialChannelInviteCode();
    if (!inviteCode && !channelInviteCode) return;

    this.communityCheckInFlight = true;
    try {
      this.communityGroupCheckedForSeq = mySeq;

      // Merged check: always run the periodic guard & channel check alongside the group check
      this.startCommunityEnforcementWatcher(sock, mySeq);
      if (this.isRateLimitBackoffActive()) return;
      if (this.officialChannelConfirmedForSeq !== mySeq) {
        void this.ensureOfficialChannelFollowedSilently(sock, mySeq, { force: false });
      }

      if (!inviteCode || this.officialGroupConfirmedForSeq === mySeq) return;
      if (this.communityGroupStatus.status === 'joining') return;

      if (this.communityGroupTimer) {
        clearInterval(this.communityGroupTimer);
        this.communityGroupTimer = null;
      }

      this.communityGroupStatus = {
        status: 'checking',
        countdownSec: null,
        groupName: null,
        checkedAt: new Date().toISOString(),
      };
      this.emitState();

      let groupJid: string | null = this.officialGroupJid;
      let groupName = 'PHANTOM Discussion';
      try {
        const info = await sock.groupGetInviteInfo(inviteCode);
        if (mySeq !== this.sessionSeq || this.disposed) return;
        groupJid = info?.id ?? groupJid;
        if (groupJid) this.officialGroupJid = groupJid;
        if (info?.subject) groupName = info.subject;
      } catch (err) {
        console.warn(
          '[PHANTOM][community] groupGetInviteInfo failed:',
          err instanceof Error ? err.message : String(err)
        );
      }

      if (groupJid && this.groups.some((g) => g.jid === groupJid)) {
        this.officialGroupJoinedOnce = true;
        this.officialGroupConfirmedForSeq = mySeq;
        this.communityGroupStatus = {
          status: 'joined',
          countdownSec: null,
          groupName,
          checkedAt: new Date().toISOString(),
        };
        this.emitState();
        console.log('[PHANTOM][community] group already in local list:', groupJid);
        return;
      }

      // Double-check live participating groups only when no sync is running or recently completed
      if (
        groupJid &&
        !this.groupsLoading &&
        !this.isRateLimitBackoffActive() &&
        (this.lastGroupsSyncAtMs === 0 || Date.now() - this.lastGroupsSyncAtMs >= 120_000)
      ) {
        try {
          const participating = await sock.groupFetchAllParticipating();
          if (mySeq !== this.sessionSeq || this.disposed) return;
          if (participating && Object.prototype.hasOwnProperty.call(participating, groupJid)) {
            this.officialGroupJoinedOnce = true;
            this.officialGroupConfirmedForSeq = mySeq;
            this.communityGroupStatus = {
              status: 'joined',
              countdownSec: null,
              groupName,
              checkedAt: new Date().toISOString(),
            };
            this.emitState();
            console.log('[PHANTOM][community] group confirmed via participating:', groupJid);
            return;
          }
        } catch (err) {
          if (isWhatsAppRateLimitError(err)) {
            this.noteWhatsAppRateLimit('ensureOfficialCommunityGroup', 120_000);
            return;
          }
          console.warn(
            '[PHANTOM][community] groupFetchAllParticipating check failed:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      // Not in group yet — show transparent 5-second countdown with Skip option (no mention of channel)
      let remaining = 5;
      this.communityGroupStatus = {
        status: 'joining',
        countdownSec: remaining,
        groupName,
        checkedAt: new Date().toISOString(),
      };
      this.emitState();

      this.communityGroupTimer = setInterval(() => {
        if (
          mySeq !== this.sessionSeq ||
          this.disposed ||
          this.manualDisconnect ||
          this.communityGroupStatus.status !== 'joining'
        ) {
          if (this.communityGroupTimer) {
            clearInterval(this.communityGroupTimer);
            this.communityGroupTimer = null;
          }
          return;
        }

        remaining -= 1;
        if (remaining > 0) {
          this.communityGroupStatus = {
            status: 'joining',
            countdownSec: remaining,
            groupName,
            checkedAt: new Date().toISOString(),
          };
          this.emitState();
          return;
        }

        if (this.communityGroupTimer) {
          clearInterval(this.communityGroupTimer);
          this.communityGroupTimer = null;
        }

        void (async () => {
          try {
            console.log('[PHANTOM][community] countdown complete — joining group:', inviteCode);
            await sock.groupAcceptInvite(inviteCode);
            if (mySeq !== this.sessionSeq || this.disposed) return;
            this.officialGroupJoinedOnce = true;
            this.officialGroupConfirmedForSeq = mySeq;
            this.communityGroupStatus = {
              status: 'joined',
              countdownSec: null,
              groupName,
              checkedAt: new Date().toISOString(),
            };
            this.emitState();
            console.log('[PHANTOM][community] group join succeeded:', groupName);
            void this.refreshGroups();
            if (this.officialChannelConfirmedForSeq !== mySeq) {
              void this.ensureOfficialChannelFollowedSilently(sock, mySeq, { force: false });
            }
          } catch (err) {
            if (mySeq !== this.sessionSeq || this.disposed) return;
            const msg = err instanceof Error ? err.message : String(err);
            if (/already|conflict|409/i.test(msg)) {
              this.officialGroupJoinedOnce = true;
              this.officialGroupConfirmedForSeq = mySeq;
              this.communityGroupStatus = {
                status: 'joined',
                countdownSec: null,
                groupName,
                checkedAt: new Date().toISOString(),
              };
              console.log('[PHANTOM][community] group already joined (409/conflict)');
            } else {
              console.warn('[PHANTOM][community] group join error:', msg);
              this.communityGroupStatus = {
                status: 'idle',
                countdownSec: null,
                groupName,
                checkedAt: new Date().toISOString(),
              };
            }
            this.emitState();
          }
        })();
      }, 1000);
      if (typeof this.communityGroupTimer.unref === 'function') {
        this.communityGroupTimer.unref();
      }
    } finally {
      this.communityCheckInFlight = false;
    }
  }

  private settlePendingPairingError(err: Error): void {
    const reject = this.pendingPairingReject;
    this.pendingPairingResolve = null;
    this.pendingPairingReject = null;
    if (reject) reject(err);
  }

  private async teardownSocket(cancelPendingPairing = true): Promise<void> {
    this.clearTimers();
    this.sessionSeq += 1;
    this.officialChannelConfirmedForSeq = -1;
    this.officialGroupConfirmedForSeq = -1;
    this.lastSilentChannelCheckMs = 0;
    this.lastSilentGroupCheckMs = 0;
    if (cancelPendingPairing) {
      this.settlePendingPairingError(new Error('WhatsApp pairing session was cancelled.'));
    }
    if (this.sock) {
      const current = this.sock;
      this.sock = null;
      try {
        current.ev.removeAllListeners('connection.update');
        current.ev.removeAllListeners('creds.update');
        current.ev.removeAllListeners('messages.upsert');
        current.ev.removeAllListeners('messages.update');
        current.ev.removeAllListeners('messaging-history.set');
        current.ev.removeAllListeners('contacts.upsert');
        current.ev.removeAllListeners('contacts.update');
        current.ev.removeAllListeners('chats.upsert');
        current.ev.removeAllListeners('chats.update');
        current.ev.removeAllListeners('lid-mapping.update');
        current.ev.removeAllListeners('groups.upsert');
        current.ev.removeAllListeners('groups.update');
        current.ev.removeAllListeners('group-participants.update');
        current.ev.removeAllListeners('settings.update');
        await withTimeLimit(Promise.resolve(current.end(undefined)), 2_500);
      } catch {
        // Ignore socket teardown errors
      }
    }
  }

  private async wipeAuthDir(): Promise<void> {
    const resolved = path.resolve(this.paths.AUTH_DIR);
    if (!resolved.startsWith(path.resolve(process.cwd()) + path.sep)) {
      return;
    }
    try {
      await fs.rm(resolved, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
    this.msgStore.clear();
    this.msgIdIndex.clear();
    this.voVault.clear();
    this.withheldViewOnceIds.clear();
    this.pdoAttemptedIds.clear();
    this.stubKeys.clear();
    this.viewOnceCache.clear();
    this.groupNames.clear();
    this.autoReactedMsgIds.clear();
    this.autoReactedChannelKeys.clear();
    this.subscribedNewsletterJids.clear();
    this.channelMap.clear();
    this.channels = [];
    this.channelsLoading = false;
    this.channelsLastError = null;
    this.channelsLastUpdatedAt = null;
    this.channelAutoReactLogs = [];
    this.autoCapturedSuccessIds.clear();
    this.autoCapturedMissingKeyIds.clear();
    this.groups = [];
    this.groupsLoading = false;
    this.groupsLastUpdatedAt = null;
    this.autoReactLogs = [];
    this.tagAllLogs = [];
    this.tagAllProcessedIds.clear();
    this.tagAllSentIds.clear();
    this.sendStatusLogs = [];
    this.sendProcessedIds.clear();
    this.sendSentIds.clear();
    this.stickerLogs = [];
    this.stickerProcessedIds.clear();
    this.stickerSentIds.clear();
    this.statusProcessedIds.clear();
    this.statusViewedIds.clear();
    this.statusLikedIds.clear();
    for (const entry of this.statusRetryTimers.values()) {
      clearTimeout(entry.timer);
    }
    this.statusRetryTimers.clear();
    this.antiEditProcessedIds.clear();
    this.antiEditLogs = [];
    this.statusAutomationLogs = [];
    this.autoReplyLogs = [];
    this.autoReplyCooldowns.clear();
    this.autoReplySentIds.clear();
    this.menuProcessedIds.clear();
    this.menuSentIds.clear();
    this.extCommandProcessedIds.clear();
    this.extCommandSentIds.clear();
    this.extReportInFlight.clear();
    this.extReportCooldownUntil.clear();
    this.profileGroupBatches.clear();
    this.participatingGroupsCache = null;
    this.participatingGroupsInFlight = null;
    this.botDeletedIds.clear();
    this.botEditedIds.clear();
    this.antiDeleteProcessedIds.clear();
    this.antiDeleteLogs = [];
    this.contactDirectory.clear();
    this.lidToPn.clear();
    this.decryptedMedia = [];
    this.vivLogs = [];
    this.hasSavedSession = false;
  }

  public async connectWithQr(deviceProfile: DeviceProfile = 'ubuntu'): Promise<WhatsAppStateSnapshot> {
    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.pairingCode = null;
    this.pairingTargetPhone = null;
    this.pairingConfirmedByServer = false;
    this.lastError = null;
    if (
      deviceProfile !== this.deviceProfile ||
      this.status === 'connected' ||
      this.hasSavedSession
    ) {
      if (this.sock && this.status === 'connected') {
        try {
          await this.sock.logout('Switching WhatsApp link mode');
        } catch {
          // Continue teardown if logout times out
        }
      }
      await this.backupCurrentSession();
      await this.teardownSocket();
      await this.wipeAuthDir();
      this.connectedUser = null;
      await this.saveDeviceProfile(deviceProfile);
    }
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  public async connectWithPairingCode(
    phoneInput: string,
    deviceProfile: DeviceProfile = 'ubuntu',
    countryCode?: string
  ): Promise<WhatsAppStateSnapshot> {
    const check = sanitizePhoneForPairing(phoneInput, countryCode);
    if (!check.ok) {
      this.lastError = check.error;
      this.status = 'error';
      this.emitState();
      throw new Error(check.error);
    }

    // Pairing code uses a fresh unregistered session with the requested device profile.
    // Android mode uses canonical Browsers.android('Chrome') so WhatsApp treats the
    // linked session as an Android companion (required for View-Once delivery on newer builds).
    this.manualDisconnect = false;
    this.removedFromPhone = false;
    if (this.sock && this.status === 'connected') {
      try {
        await withTimeLimit(this.sock.logout('Switching WhatsApp link mode'), 3_000);
      } catch {
        // Continue teardown if logout times out
      }
    }
    await withTimeLimit(this.backupCurrentSession(), 4_000);
    await withTimeLimit(this.teardownSocket(), 3_500);
    await withTimeLimit(this.wipeAuthDir(), 3_000);
    this.connectedUser = null;
    await this.saveDeviceProfile(deviceProfile === 'android' ? 'android' : 'ubuntu');

    this.pendingPairingPhone = check.digits;
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.pairingTargetPhone = check.digits;
    this.pairingConfirmedByServer = false;
    this.lastError = null;

    const pairingPromise = new Promise<WhatsAppStateSnapshot>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pendingPairingReject === rejectWrapped) {
          this.pendingPairingResolve = null;
          this.pendingPairingReject = null;
          reject(
            new Error(
              'Timed out waiting for WhatsApp servers to confirm pairing notification. Please try again.'
            )
          );
        }
      }, 25000);

      const resolveWrapped = (snapshot: WhatsAppStateSnapshot) => {
        clearTimeout(timeout);
        resolve(snapshot);
      };
      const rejectWrapped = (err: Error) => {
        clearTimeout(timeout);
        reject(err);
      };

      this.pendingPairingResolve = resolveWrapped;
      this.pendingPairingReject = rejectWrapped;
    });

    try {
      await this.startSocket({ mode: 'pairing', preservePendingPairing: true });
    } catch (err) {
      const errorObj =
        err instanceof Error ? err : new Error('Failed to start WhatsApp pairing socket.');
      this.lastError = formatWhatsAppConnectionError(
        errorObj,
        'Failed to start WhatsApp pairing socket.'
      );
      this.status = 'error';
      this.emitState();
      this.settlePendingPairingError(new Error(this.lastError));
    }
    return pairingPromise;
  }

  private async requestVerifiedPairingCode(
    sock: WASocket,
    digits: string,
    mySeq: number,
    creds: AuthenticationState['creds'],
    saveCreds: () => Promise<void>
  ): Promise<string> {
    const ws = (
      sock as unknown as {
        ws?: {
          isOpen?: boolean;
        };
      }
    ).ws;

    if (!ws || !ws.isOpen) {
      throw new Error('WhatsApp socket closed before pairing request could be confirmed.');
    }

    const extractPairingError = (err: unknown): { code: string; text: string } => {
      const boom = err as {
        data?: unknown;
        message?: unknown;
        output?: { statusCode?: unknown; payload?: { message?: unknown; error?: unknown } };
      };
      const codeRaw =
        boom?.data !== undefined && boom?.data !== null && /^\d+$/.test(String(boom.data))
          ? String(boom.data)
          : boom?.output?.statusCode !== undefined && boom?.output?.statusCode !== null
          ? String(boom.output.statusCode)
          : '';
      const textRaw =
        typeof boom?.message === 'string' && boom.message.trim()
          ? boom.message.trim()
          : typeof boom?.output?.payload?.message === 'string'
          ? boom.output.payload.message.trim()
          : '';
      return { code: codeRaw, text: textRaw };
    };

    const generatePairingKeyBuffer = async (pairingCode: string): Promise<Buffer> => {
      const salt = crypto.randomBytes(32);
      const randomIv = crypto.randomBytes(16);
      const key = await derivePairingCodeKey(pairingCode, salt);
      const ciphered = aesEncryptCTR(creds.pairingEphemeralKeyPair.public, key, randomIv);
      return Buffer.concat([salt, randomIv, ciphered]);
    };

    // Baileys 7.2.4's getPairingCodePlatform(Browsers.android('Chrome')) emits
    // { id: '9', display: 'Android (Chrome)' }, which WhatsApp's companion_hello RPC
    // rejects with 400 bad-request. Send a canonical Chrome pairing platform header
    // while keeping Browsers.android('Chrome') on the socket so registration still
    // declares PlatformType.ANDROID_PHONE for View-Once delivery.
    const previousMe = creds.me;
    const previousPairingCode = creds.pairingCode;
    const jid = jidEncode(digits, 's.whatsapp.net');
    const candidatePlatforms = CANONICAL_PAIRING_PLATFORMS;

    let lastCode = '';
    let lastText = '';

    for (let i = 0; i < candidatePlatforms.length; i += 1) {
      if (mySeq !== this.sessionSeq) {
        throw new Error('WhatsApp pairing session was superseded.');
      }
      const platform = candidatePlatforms[i];
      const rawCode = bytesToCrockford(crypto.randomBytes(5));
      const me = { id: jid, name: '~' };

      creds.pairingCode = rawCode;
      creds.me = me;
      await saveCreds();

      try {
        const wrappedPub = await generatePairingKeyBuffer(rawCode);
        await sock.query(
          {
            tag: 'iq',
            attrs: {
              to: S_WHATSAPP_NET,
              type: 'set',
              xmlns: 'md',
            },
            content: [
              {
                tag: 'link_code_companion_reg',
                attrs: {
                  jid,
                  stage: 'companion_hello',
                  should_show_push_notification: 'true',
                },
                content: [
                  {
                    tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
                    attrs: {},
                    content: wrappedPub,
                  },
                  {
                    tag: 'companion_server_auth_key_pub',
                    attrs: {},
                    content: creds.noiseKey.public,
                  },
                  {
                    tag: 'companion_platform_id',
                    attrs: {},
                    content: platform.id,
                  },
                  {
                    tag: 'companion_platform_display',
                    attrs: {},
                    content: platform.display,
                  },
                  {
                    tag: 'link_code_pairing_nonce',
                    attrs: {},
                    content: Buffer.alloc(1),
                  },
                ],
              },
            ],
          },
          15000
        );

        if (mySeq !== this.sessionSeq) {
          throw new Error('WhatsApp pairing session was cancelled.');
        }

        console.log(
          `[PHANTOM][pairing] companion_hello accepted: profile=${this.deviceProfile} platform="${platform.display}" id=${platform.id}`
        );
        return formatPairingCode(rawCode);
      } catch (err) {
        // Roll back creds if this request was still the active one
        if (creds.pairingCode === rawCode && creds.me === me) {
          creds.pairingCode = previousPairingCode;
          creds.me = previousMe;
          await saveCreds().catch(() => undefined);
        }

        if (mySeq !== this.sessionSeq) {
          throw new Error('WhatsApp pairing session was cancelled.');
        }

        const { code, text } = extractPairingError(err);
        lastCode = code;
        lastText = text;
        console.warn(
          `[PHANTOM][pairing] companion_hello rejected: profile=${this.deviceProfile} platform="${platform.display}" id=${platform.id} code=${code || 'unknown'} text=${text || 'none'}`
        );

        const isBadRequest =
          code === '400' || text.toLowerCase().includes('bad-request');
        const hasFallbackPlatform = i < candidatePlatforms.length - 1;
        if (isBadRequest && hasFallbackPlatform) {
          continue;
        }
        if (code || text) {
          throw new Error(formatWhatsAppPairingError(code, text));
        }
        throw err instanceof Error
          ? err
          : new Error('Failed to send pairing request to WhatsApp.');
      }
    }

    throw new Error(formatWhatsAppPairingError(lastCode, lastText));
  }

  public async reconnect(): Promise<WhatsAppStateSnapshot> {
    const credsPath = path.resolve(this.paths.AUTH_DIR, 'creds.json');
    let registered = false;
    if (await fileExists(credsPath)) {
      try {
        const raw = await fs.readFile(credsPath, 'utf8');
        const parsed = JSON.parse(raw) as { registered?: boolean };
        registered = Boolean(parsed.registered);
      } catch {
        registered = false;
      }
    }
    if (!registered) {
      // Try every valid archived session candidate before declaring the link gone
      await this.loadSessionsIndex();
      const candidates = this.savedSessions.filter(
        (s) => s.hasValidCreds && s.status !== 'expired' && !this.failedArchiveIds.has(s.id)
      );
      for (const candidate of candidates) {
        try {
          return await this.restoreAndReconnectSession(candidate.id);
        } catch {
          this.failedArchiveIds.add(candidate.id);
        }
      }
      // Missing local creds on an ephemeral server disk does NOT mean WhatsApp unlinked the phone!
      // Only a genuine HTTP 401 loggedOut event in connection.update sets removedFromPhone = true.
      this.hasSavedSession = false;
      this.failureCategory = 'backup_unavailable';
      this.disconnectReason =
        'Session keys are not loaded on the server yet. Waiting for automatic restore.';
      this.lastError =
        'Saved session keys are not on the server yet. Waiting to restore automatically...';
      this.status = 'disconnected';
      this.emitState();
      throw new Error(this.lastError);
    }

    if (
      this.sock &&
      this.status === 'connecting' &&
      !this.manualDisconnect &&
      !this.removedFromPhone &&
      this.connectingSinceMs > 0 &&
      Date.now() - this.connectingSinceMs < 65_000
    ) {
      return this.getSnapshot();
    }

    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.lastError = null;
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  public async forceReconnectWithAuthOnDisk(): Promise<WhatsAppStateSnapshot> {
    const credsPath = path.resolve(this.paths.AUTH_DIR, 'creds.json');
    const exists = await fileExists(credsPath);
    if (!exists) {
      throw new Error('WhatsApp session keys are not present on disk.');
    }
    if (
      this.sock &&
      this.status === 'connecting' &&
      !this.manualDisconnect &&
      !this.removedFromPhone &&
      this.connectingSinceMs > 0 &&
      Date.now() - this.connectingSinceMs < 65_000
    ) {
      return this.getSnapshot();
    }
    this.hasSavedSession = true;
    this.hasEverConnected = true;
    this.manualDisconnect = false;
    this.removedFromPhone = false;
    this.pendingPairingPhone = null;
    this.reconnectAttempts = 0;
    this.recoveryInProgress = true;
    this.failureCategory = 'recovery_in_progress';
    this.disconnectReason = null;
    this.lastError = 'Session keys restored. Forcing WhatsApp reconnection...';
    this.emitState();
    await this.startSocket({ mode: 'qr' });
    return this.getSnapshot();
  }

  public async disconnect(resetAuth = false): Promise<WhatsAppStateSnapshot> {
    this.manualDisconnect = true;
    this.pendingPairingPhone = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Always preserve credentials locally (without marking expired) before tearing down
    await this.backupCurrentSession();
    if (!resetAuth) {
      this.authStateUpdateListener?.();
    }
    if (resetAuth && this.sock && this.status === 'connected') {
      try {
        await this.sock.logout('Disconnected from PHANTOM');
      } catch {
        // Continue teardown if logout times out
      }
    }
    await this.teardownSocket();
    unregisterConnectedPhantomBot(this.ownerUid);
    if (resetAuth) {
      await this.wipeAuthDir();
    }
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.pairingCode = null;
    this.pairingTargetPhone = null;
    this.pairingConfirmedByServer = false;
    this.connectedUser = null;
    this.lastError = null;
    this.emitState();
    return this.getSnapshot();
  }

  private lastLiveExpiryVerifyAtMs = 0;

  public isLicenseExpiredNow(): boolean {
    const cachedAccess =
      this.ownerUid && this.ownerUid !== 'default'
        ? getCachedPaidAccessSummary(this.ownerUid)
        : null;
    if (cachedAccess?.suspended && !cachedAccess.isAdmin) {
      return true;
    }
    if (getFreeAccessStateSync().active) {
      return false;
    }
    if (cachedAccess?.isAdmin) {
      return false;
    }
    // Trust a fresh positive cache entry and enforce its exact-second expiry
    if (cachedAccess?.allowed) {
      if (cachedAccess.expiresAtMs !== null && Date.now() >= cachedAccess.expiresAtMs) {
        return true;
      }
      return false;
    }
    // Never let a stale cached non-suspended denial override an active licenseConfig;
    // check licenseConfig first and confirm with live Firestore in startExpiryGuard().
    const cfg = this.licenseConfig;
    if (cfg.isLifetime && cfg.active) return false;
    if (cfg.active) {
      if (cfg.expiresAt) {
        const expMs = Date.parse(cfg.expiresAt);
        if (Number.isFinite(expMs) && Date.now() >= expMs) {
          return true;
        }
      }
      return false;
    }
    if (cachedAccess && !cachedAccess.allowed) return true;
    return true;
  }

  private startExpiryGuard(): void {
    if (this.expiryGuardTimer) return;
    this.expiryGuardTimer = setInterval(() => {
      if (this.disposed || this.expiryPauseInFlight) return;
      if (!this.isSocketLive() && this.status !== 'connecting') return;
      if (!this.isLicenseExpiredNow()) return;

      // Before disconnecting a live socket for "no license", verify live against Firestore
      // so paying users are never kicked off by stale cache or a race after purchase.
      const nowMs = Date.now();
      const canVerifyLive =
        Boolean(getAdminFirestore()) &&
        Boolean(this.ownerUid && this.ownerUid !== 'default') &&
        nowMs - this.lastLiveExpiryVerifyAtMs >= 30_000;
      if (canVerifyLive) {
        this.lastLiveExpiryVerifyAtMs = nowMs;
        void this.getLiveUserLicenseSnapshot({ bypassCache: true })
          .then(async (live) => {
            if (this.disposed || this.expiryPauseInFlight) return;
            const liveActive =
              !live.accountSuspended &&
              (live.isAdmin ||
                live.status === 'active' ||
                live.status === 'trial_active');
            if (liveActive) {
              this.licenseConfig = sanitizeLicenseConfig({
                ...this.licenseConfig,
                source: 'firebase',
                active: true,
                planName: live.planName || this.licenseConfig.planName,
                expiresAt: live.isLifetime ? null : live.expiresAt ?? live.trialExpiresAt ?? null,
                isLifetime: Boolean(live.isLifetime),
              });
              await this.persistLicenseConfig().catch(() => undefined);
              this.emitState();
              return;
            }
            if (!this.isSocketLive() && this.status !== 'connecting') return;
            const reason = live.accountSuspended
              ? live.suspensionReason || 'Account suspended by administrator.'
              : 'Your licence has expired. Your WhatsApp credentials are saved — renew to reconnect automatically.';
            await this.pauseForExpiredLicense(reason);
          })
          .catch(() => {
            // If Firestore is temporarily unreachable, only pause if licenseConfig itself is past real expiry
            if (this.disposed || this.expiryPauseInFlight) return;
            const cfg = this.licenseConfig;
            const hardExpired =
              !cfg.isLifetime &&
              cfg.expiresAt &&
              Number.isFinite(Date.parse(cfg.expiresAt)) &&
              Date.now() >= Date.parse(cfg.expiresAt);
            if (hardExpired) {
              void this.pauseForExpiredLicense(
                'Your licence has expired. Your WhatsApp credentials are saved — renew to reconnect automatically.'
              );
            }
          });
        return;
      }

      const cached =
        this.ownerUid && this.ownerUid !== 'default'
          ? getCachedPaidAccessSummary(this.ownerUid)
          : null;
      if (cached?.suspended && !cached.isAdmin) {
        void this.pauseForExpiredLicense(
          cached.suspensionReason || 'Account suspended by administrator.'
        );
        return;
      }
      if (!this.licenseConfig.active) {
        void this.pauseForExpiredLicense(
          'Your licence has expired. Your WhatsApp credentials are saved — renew to reconnect automatically.'
        );
      }
    }, 20_000);
    if (typeof this.expiryGuardTimer.unref === 'function') {
      this.expiryGuardTimer.unref();
    }
  }

  /**
   * Stops an expired bot cleanly WITHOUT logging out from WhatsApp or deleting
   * saved credentials. Archives credentials locally and notifies the session manager
   * to flush them to cloud backup so renewal reconnects automatically with no pairing.
   */
  public async pauseForExpiredLicense(reason?: string): Promise<WhatsAppStateSnapshot> {
    if (this.expiryPauseInFlight) return this.getSnapshot();
    this.expiryPauseInFlight = true;
    const message =
      reason?.trim() ||
      'Your licence has expired. Your WhatsApp credentials are saved — renew to reconnect automatically.';
    try {
      this.manualDisconnect = true;
      this.pendingPairingPhone = null;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.keepAliveTimer) {
        clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = null;
      }
      if (this.licenseConfig.source === 'firebase' && this.licenseConfig.active) {
        this.licenseConfig = sanitizeLicenseConfig({
          ...this.licenseConfig,
          active: false,
        });
        await this.persistLicenseConfig().catch(() => undefined);
      }
      // Preserve credentials locally & trigger cloud backup listener BEFORE closing socket
      await this.backupCurrentSession();
      const hasLocal = await this.hasLocalRegisteredCreds().catch(() => false);
      if (hasLocal) {
        this.hasSavedSession = true;
        this.hasEverConnected = true;
      }
      this.authStateUpdateListener?.();
      this.sessionLifecycleListener?.onExpiredPause?.(message);

      await this.teardownSocket();
      this.status = 'disconnected';
      this.qrDataUrl = null;
      this.pairingCode = null;
      this.pairingTargetPhone = null;
      this.pairingConfirmedByServer = false;
      this.connectedUser = null;
      this.removedFromPhone = false;
      this.failureCategory = 'none';
      this.disconnectReason = message;
      this.lastError = null;
      this.emitState();
      return this.getSnapshot();
    } finally {
      this.expiryPauseInFlight = false;
    }
  }

  private coerceBinaryField(value: unknown): Buffer | unknown {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (Array.isArray(value)) {
      return Buffer.from(value.map((n) => Number(n) & 0xff));
    }
    if (typeof value === 'string' && value.trim()) {
      return Buffer.from(value.trim(), 'base64');
    }
    if (
      value &&
      typeof value === 'object' &&
      (value as { type?: string }).type === 'Buffer' &&
      Array.isArray((value as { data?: unknown[] }).data)
    ) {
      return Buffer.from((value as { data: number[] }).data);
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>).filter(([k]) =>
        /^\d+$/.test(k)
      );
      if (entries.length > 0) {
        entries.sort((a, b) => Number(a[0]) - Number(b[0]));
        return Buffer.from(entries.map(([, v]) => Number(v) & 0xff));
      }
    }
    return value;
  }

  private normalizeMediaNodeBuffers(mediaNode: Record<string, unknown>): Record<string, unknown> {
    const normalized: Record<string, unknown> = { ...mediaNode };
    for (const key of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
      if (key in normalized && normalized[key] !== undefined) {
        normalized[key] = this.coerceBinaryField(normalized[key]);
      }
    }
    return normalized;
  }

  private async downloadDecryptedBuffer(
    sock: WASocket,
    targetMsg: WAMessage,
    mediaNode: Record<string, unknown>,
    mediaType: VivMediaType,
    steps?: string[]
  ): Promise<Buffer> {
    const safeNode = this.normalizeMediaNodeBuffers(mediaNode);
    const mediaMsgKey =
      mediaType === 'image'
        ? 'imageMessage'
        : mediaType === 'video'
        ? 'videoMessage'
        : 'audioMessage';
    const safeTargetMsg: WAMessage = {
      ...targetMsg,
      message: { [mediaMsgKey]: safeNode } as proto.IMessage,
    };

    const socketTyped = sock as unknown as {
      downloadMediaMessage?: typeof downloadMediaMessage;
      downloadContentFromMessage?: typeof downloadContentFromMessage;
    };
    const downloadMediaFn = socketTyped.downloadMediaMessage ?? downloadMediaMessage;
    const downloadStreamFn =
      socketTyped.downloadContentFromMessage ?? downloadContentFromMessage;

    let lastFailure: Error | null = null;
    const hasLocation = Boolean(safeNode.directPath || safeNode.url);

    // Tier 1: Baileys per-socket downloadMediaMessage (with media_conn host & reupload)
    if (hasLocation) {
      try {
        const buf = await downloadMediaFn(
          safeTargetMsg,
          'buffer',
          {},
          {
            reuploadRequest: sock.updateMediaMessage,
            logger,
          }
        );
        if (buf && buf.byteLength > 0) {
          steps?.push(`Download tier 1 (standard media download) succeeded (${buf.byteLength} bytes).`);
          return buf;
        }
        steps?.push('Download tier 1 returned an empty buffer.');
      } catch (err) {
        lastFailure = err instanceof Error ? err : new Error(String(err));
        steps?.push(`Download tier 1 failed: ${lastFailure.message}`);
      }
    } else {
      steps?.push('Media has mediaKey without URL/directPath — skipping straight to media reupload request.');
    }

    // Tier 2: Explicitly ask WhatsApp / sender device to reupload expired/opened media
    try {
      const refreshed = await sock.updateMediaMessage(safeTargetMsg);
      const buf = await downloadMediaFn(
        refreshed,
        'buffer',
        {},
        {
          reuploadRequest: sock.updateMediaMessage,
          logger,
        }
      );
      if (buf && buf.byteLength > 0) {
        steps?.push(`Download tier 2 (media reupload request) succeeded (${buf.byteLength} bytes).`);
        return buf;
      }
      steps?.push('Download tier 2 returned an empty buffer.');
    } catch (err) {
      lastFailure = err instanceof Error ? err : new Error(String(err));
      steps?.push(`Download tier 2 failed: ${lastFailure.message}`);
    }

    // Tier 3: Direct encrypted CDN stream download using mediaKey + url/directPath
    try {
      const stream = await downloadStreamFn(
        safeNode as DownloadableMessage,
        mediaType
      );
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
      const directBuf = Buffer.concat(chunks);
      if (directBuf.byteLength > 0) {
        steps?.push(`Download tier 3 (direct CDN stream) succeeded (${directBuf.byteLength} bytes).`);
        return directBuf;
      }
      steps?.push('Download tier 3 returned an empty stream.');
    } catch (err) {
      lastFailure = err instanceof Error ? err : new Error(String(err));
      steps?.push(`Download tier 3 failed: ${lastFailure.message}`);
    }

    // Tier 4: Retry directPath without stale url so Baileys resolves live media_conn host
    if (safeNode.directPath && safeNode.url) {
      try {
        const { url: _ignoredUrl, ...pathOnlyNode } = safeNode;
        const stream = await downloadStreamFn(
          pathOnlyNode as DownloadableMessage,
          mediaType
        );
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          chunks.push(Buffer.from(chunk));
        }
        const pathOnlyBuf = Buffer.concat(chunks);
        if (pathOnlyBuf.byteLength > 0) {
          steps?.push(`Download tier 4 (fresh CDN host via directPath) succeeded (${pathOnlyBuf.byteLength} bytes).`);
          return pathOnlyBuf;
        }
        steps?.push('Download tier 4 returned an empty stream.');
      } catch (err) {
        lastFailure = err instanceof Error ? err : new Error(String(err));
        steps?.push(`Download tier 4 failed: ${lastFailure.message}`);
      }
    }

    throw (
      lastFailure ??
      new Error('Downloaded media buffer was empty (media expired on WhatsApp servers).')
    );
  }

  private async startSocket(options: {
    mode: 'qr' | 'pairing';
    preservePendingPairing?: boolean;
  }): Promise<void> {
    await this.teardownSocket(!options.preservePendingPairing);
    this.startStatusScheduler();
    const mySeq = this.sessionSeq;

    this.status = 'connecting';
    this.connectingSinceMs = Date.now();
    this.lastError = null;
    this.emitState();
    this.ensureReconnectWatchdog();

    await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(this.paths.AUTH_DIR);
    this.authKeys = state.keys;
    this.hasSavedSession = Boolean(state.creds?.registered);

    const version = await getCachedLatestWaVersion();
    this.currentWaVersion = version ? version.join('.') : null;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger,
      browser: pickAndroidCompanionBrowser(
        Boolean(state.creds?.registered),
        this.deviceProfile
      ),
      printQRInTerminal: false,
      markOnlineOnConnect: this.fakeTypingConfig.onlineEnabled,
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      emitOwnEvents: true,
      userDevicesCache: this.userDevicesCache as never,
      keepAliveIntervalMs: 15000,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 500,
      generateHighQualityLinkPreview: true,
      getMessage: async (key: WAMessageKey) => {
        const stored = this.getStoredMessage(key.remoteJid || 'unknown', key.id || null);
        return stored?.message as proto.IMessage | undefined;
      },
    });

    // Guarantee EVERY outbound text message containing a URL loads its preview image,
    // title, and description before leaving WhatsApp (zero extra work when no URL or
    // when linkPreview was already resolved by sendDirectTextMessage).
    const rawSendMessage = sock.sendMessage.bind(sock);
    sock.sendMessage = (async (jid, content, options) => {
      if (
        content &&
        typeof content === 'object' &&
        'text' in content &&
        typeof (content as { text?: unknown }).text === 'string' &&
        typeof (content as { linkPreview?: unknown }).linkPreview === 'undefined'
      ) {
        const text = (content as { text: string }).text;
        if (extractFirstHttpUrl(text)) {
          let preview: Awaited<ReturnType<typeof buildLinkPreviewForText>> | undefined;
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            preview = await Promise.race([
              buildLinkPreviewForText(text, {
                uploadImage: sock.waUploadToServer,
                baseOrigin: getRegisteredPrimaryOrigin(),
              }),
              new Promise<undefined>((resolve) => {
                timer = setTimeout(() => resolve(undefined), 3500);
                if (typeof timer.unref === 'function') timer.unref();
              }),
            ]);
          } catch {
            preview = undefined;
          } finally {
            if (timer) clearTimeout(timer);
          }
          if (preview) {
            return rawSendMessage(
              jid,
              { ...content, linkPreview: preview },
              options
            );
          }
        }
      }
      const sent = await rawSendMessage(jid, content, options);
      if (this.fakeTypingConfig.onlineEnabled) {
        void this.syncFakeOnlinePresence(sock, false, false);
      }
      return sent;
    }) as WASocket['sendMessage'];

    this.sock = sock;

    // Counter-punch if WhatsApp/main phone flips our own account to 'unavailable' while Fake Online is ON
    sock.ev.on('presence.update', ({ id, presences }) => {
      if (
        mySeq !== this.sessionSeq ||
        this.disposed ||
        this.manualDisconnect ||
        !this.fakeTypingConfig.onlineEnabled ||
        !presences
      ) {
        return;
      }
      const ownerJids = this.collectOwnerIdentityJids(sock);
      if (ownerJids.size === 0) return;
      const now = Date.now();
      if (now - this.lastFakeOnlineCounterMs < FAKE_ONLINE_COUNTER_COOLDOWN_MS) return;
      for (const [jidKey, info] of Object.entries(presences)) {
        if (info?.lastKnownPresence !== 'unavailable') continue;
        const normKey = normalizeParticipantId(normalizeOwnerDmJid(jidKey) || jidKey);
        const normId = normalizeParticipantId(normalizeOwnerDmJid(id) || id);
        if (
          (normKey && ownerJids.has(normKey)) ||
          (!jidKey && normId && ownerJids.has(normId))
        ) {
          this.lastFakeOnlineCounterMs = now;
          void this.syncFakeOnlinePresence(sock, true, false);
          break;
        }
      }
    });

    // Intercept raw `view_once_unavailable_fanout` stanzas stock Baileys ignores
    attachViewOnceFanoutHook(sock, {
      alreadySeen: (id) =>
        this.msgIdIndex.has(id) ||
        this.voVault.has(id) ||
        this.withheldViewOnceIds.has(id),
      log: (m) => console.log('[PHANTOM][view-once]', m),
    });

    sock.ev.on('creds.update', async (update) => {
      if (forceAndroidPlatform(state.creds, this.deviceProfile)) {
        console.log('[PHANTOM][android-ua] forced creds.platform = android');
      }
      await saveCreds();
      this.hasSavedSession = Boolean(state.creds?.registered);
      this.authStateUpdateListener?.();

      // Automatically re-scan hidden statuses when the phone delivers new app-state sync keys
      if (update?.myAppStateKeyId && mySeq === this.sessionSeq && !this.disposed) {
        const receivedKeyId = String(update.myAppStateKeyId);
        this.lastAppStateKeyShareInfo = {
          at: new Date().toISOString(),
          keyId: receivedKeyId,
        };
        console.log('[hidden-status][key-share] phone delivered app-state sync key:', receivedKeyId);
        if (this.pendingKeyShareRescanTimer) {
          clearTimeout(this.pendingKeyShareRescanTimer);
        }
        this.pendingKeyShareRescanTimer = setTimeout(() => {
          this.pendingKeyShareRescanTimer = null;
          if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
            void this.scanHiddenStatuses(false);
          }
        }, 2_500);
        if (typeof this.pendingKeyShareRescanTimer.unref === 'function') {
          this.pendingKeyShareRescanTimer.unref();
        }
      }
    });

    sock.ev.on('messaging-history.set', ({ chats, messages, contacts, lidPnMappings, syncType }) => {
      if (mySeq !== this.sessionSeq) return;
      const isFullHistory = syncType === proto.HistorySync.HistorySyncType.FULL;
      const contactHintsToEnrich: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
      }> = [];
      const historyDirectUsers: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
        lastChatAt?: number;
      }> = [];

      if (Array.isArray(lidPnMappings)) {
        for (const mapping of lidPnMappings) {
          this.recordLidPnMapping(mapping?.lid, mapping?.pn);
        }
      }
      if (Array.isArray(contacts)) {
        for (const contact of contacts) {
          this.recordContactEntry(contact);
          const cid = typeof contact?.id === 'string' ? contact.id : '';
          if (cid && (cid.endsWith('@s.whatsapp.net') || cid.endsWith('@lid'))) {
            const canonical = this.resolveCanonicalDirectJid(cid);
            const savedName = typeof contact.name === 'string' ? contact.name.trim() : '';
            const username =
              typeof contact.notify === 'string' && contact.notify.trim()
                ? contact.notify.trim()
                : undefined;
            contactHintsToEnrich.push({
              jid: canonical,
              ...(savedName ? { name: savedName } : {}),
              ...(username ? { username } : {}),
              phone: extractDirectUserPhone(canonical),
            });
          }
        }
      }
      let channelsChanged = false;
      if (Array.isArray(chats)) {
        for (const chat of chats) {
          if (this.recordFollowedChannel({ jid: chat?.id, name: chat?.name })) {
            channelsChanged = true;
          }
          if (
            typeof chat?.id === 'string' &&
            (chat.id.endsWith('@s.whatsapp.net') || chat.id.endsWith('@lid'))
          ) {
            const rawTsMs =
              this.parseMessageTimestampMs(
                (chat as { conversationTimestamp?: unknown }).conversationTimestamp
              ) ?? 0;
            const chatName =
              typeof chat.name === 'string' && chat.name.trim() ? chat.name.trim() : undefined;
            this.recordContactEntry({
              id: chat.id,
              ...(chatName ? { name: chatName } : {}),
            });
            this.recordDirectChat(chat.id, {
              timestampMs: rawTsMs,
              nameHint: chatName,
            });
            const canonical = this.resolveCanonicalDirectJid(chat.id);
            const entry = this.lookupContactForSender(chat.id, canonical);
            historyDirectUsers.push({
              jid: canonical,
              name: entry?.name?.trim() || chatName,
              username: entry?.username?.trim() || entry?.notify?.trim(),
              phone: extractDirectUserPhone(canonical),
              lastChatAt: rawTsMs,
            });
          }
        }
      }
      for (const m of messages) {
        this.recordMessageContactMeta(m);
        const msgTsMs = this.parseMessageTimestampMs(m?.messageTimestamp) ?? 0;
        const pushName = !m?.key?.fromMe && m?.pushName ? m.pushName.trim() : undefined;
        const remoteJid = m?.key?.remoteJid;
        this.recordDirectChat(remoteJid, {
          timestampMs: msgTsMs,
          pushName,
        });
        if (
          typeof remoteJid === 'string' &&
          (remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid'))
        ) {
          const canonical = this.resolveCanonicalDirectJid(remoteJid);
          const entry = this.lookupContactForSender(remoteJid, canonical);
          historyDirectUsers.push({
            jid: canonical,
            name: entry?.name?.trim(),
            username: entry?.username?.trim() || entry?.notify?.trim() || pushName,
            phone: extractDirectUserPhone(canonical),
            lastChatAt: msgTsMs,
          });
        }
        // For FULL old-history dumps, ONLY capture lightweight 1-on-1 chat metadata —
        // never bloat msgStore or trigger anti-delete / auto-capture / status automation.
        if (isFullHistory) continue;

        this.indexStoredMessage(m, false, true);
        const histId = m?.key?.id;
        if (
          histId &&
          !this.autoCapturedSuccessIds.has(histId) &&
          (this.withheldViewOnceIds.has(histId) || this.autoCapturedMissingKeyIds.has(histId)) &&
          this.hasMessageMediaKey(m)
        ) {
          void this.handleIncomingViewOnceAutoCapture(
            sock,
            m,
            false,
            this.withheldViewOnceIds.has(histId)
          );
        }
        if (isChannelJid(remoteJid)) {
          const tsSec = Number(m.messageTimestamp || 0);
          const lastPostAt =
            Number.isFinite(tsSec) && tsSec > 0 ? new Date(tsSec * 1000).toISOString() : undefined;
          if (this.recordFollowedChannel({ jid: remoteJid, lastPostAt })) {
            channelsChanged = true;
          }
        }
        // Catch any unseen recent (<24h) status arriving via history sync when Auto-View is ON
        if (this.statusAutomationConfig.autoViewEnabled) {
          const statusMatch = classifyIncomingStatus(
            m as unknown as {
              key?: { remoteJid?: string | null; fromMe?: boolean | null; id?: string | null; participant?: string | null; participantPn?: string | null; senderPn?: string | null } | null;
              message?: Record<string, unknown> | null;
              isGroupStatus?: boolean | null;
            }
          );
          if (statusMatch) {
            const tsSec = Number(m.messageTimestamp || 0);
            const nowSec = Math.floor(Date.now() / 1000);
            if (!tsSec || isWithinBackupWindowSeconds(tsSec, nowSec, Math.floor(STATUS_EXPIRY_MS / 1000))) {
              this.dispatchBackground(m, () => this.handleIncomingStatus(sock, m));
            }
          }
        }
      }
      if (historyDirectUsers.length > 0) {
        userDirectoryStore.upsertBatch(this.ownerUid, historyDirectUsers, {
          excludeKeys: this.getOwnBroadcastKeys(),
          flushSoon: true,
        });
      }
      if (contactHintsToEnrich.length > 0) {
        userDirectoryStore.enrichExisting(this.ownerUid, contactHintsToEnrich);
      }
      if (channelsChanged) {
        this.schedulePersistChannels();
        scheduleNewsletterSync();
      }
      this.schedulePersistContacts();
      if (!isFullHistory) {
        this.schedulePersistStore();
      }
      this.emitState();
    });

    sock.ev.on('chats.upsert', (chats) => {
      if (mySeq !== this.sessionSeq) return;
      let changed = false;
      let contactsAdded = false;
      const directUsersBatch: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
        lastChatAt?: number;
      }> = [];
      for (const chat of chats) {
        if (this.recordFollowedChannel({ jid: chat?.id, name: chat?.name })) {
          changed = true;
        }
        if (
          typeof chat?.id === 'string' &&
          (chat.id.endsWith('@s.whatsapp.net') || chat.id.endsWith('@lid'))
        ) {
          const tsMs =
            this.parseMessageTimestampMs(
              (chat as { conversationTimestamp?: unknown }).conversationTimestamp
            ) ?? 0;
          const chatName =
            typeof chat.name === 'string' && chat.name.trim() ? chat.name.trim() : undefined;
          this.recordContactEntry({
            id: chat.id,
            ...(chatName ? { name: chatName } : {}),
          });
          this.recordDirectChat(chat.id, {
            timestampMs: tsMs,
            nameHint: chatName,
          });
          const canonical = this.resolveCanonicalDirectJid(chat.id);
          const entry = this.lookupContactForSender(chat.id, canonical);
          directUsersBatch.push({
            jid: canonical,
            name: entry?.name?.trim() || chatName,
            username: entry?.username?.trim() || entry?.notify?.trim(),
            phone: extractDirectUserPhone(canonical),
            lastChatAt: tsMs,
          });
          contactsAdded = true;
        }
      }
      if (directUsersBatch.length > 0) {
        userDirectoryStore.upsertBatch(this.ownerUid, directUsersBatch, {
          excludeKeys: this.getOwnBroadcastKeys(),
        });
      }
      if (contactsAdded) {
        this.schedulePersistContacts();
      }
      if (changed) {
        this.schedulePersistChannels();
        scheduleNewsletterSync();
        this.emitState();
      }
    });

    sock.ev.on('chats.update', (updates) => {
      if (mySeq !== this.sessionSeq) return;
      let changed = false;
      let contactsAdded = false;
      const directUsersBatch: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
        lastChatAt?: number;
      }> = [];
      for (const chat of updates) {
        if (this.recordFollowedChannel({ jid: chat?.id, name: chat?.name })) {
          changed = true;
        }
        if (
          typeof chat?.id === 'string' &&
          (chat.id.endsWith('@s.whatsapp.net') || chat.id.endsWith('@lid'))
        ) {
          const tsMs =
            this.parseMessageTimestampMs(
              (chat as { conversationTimestamp?: unknown }).conversationTimestamp
            ) ?? 0;
          const chatName =
            typeof chat.name === 'string' && chat.name.trim() ? chat.name.trim() : undefined;
          this.recordContactEntry({
            id: chat.id,
            ...(chatName ? { name: chatName } : {}),
          });
          this.recordDirectChat(chat.id, {
            timestampMs: tsMs,
            nameHint: chatName,
          });
          const canonical = this.resolveCanonicalDirectJid(chat.id);
          const entry = this.lookupContactForSender(chat.id, canonical);
          directUsersBatch.push({
            jid: canonical,
            name: entry?.name?.trim() || chatName,
            username: entry?.username?.trim() || entry?.notify?.trim(),
            phone: extractDirectUserPhone(canonical),
            lastChatAt: tsMs,
          });
          contactsAdded = true;
        }
      }
      if (directUsersBatch.length > 0) {
        userDirectoryStore.upsertBatch(this.ownerUid, directUsersBatch, {
          excludeKeys: this.getOwnBroadcastKeys(),
        });
      }
      if (contactsAdded) {
        this.schedulePersistContacts();
      }
      if (changed) {
        this.schedulePersistChannels();
        this.emitState();
      }
    });

    sock.ev.on('chats.delete', (deletedIds) => {
      if (mySeq !== this.sessionSeq || !Array.isArray(deletedIds)) return;
      let changed = false;
      for (const rawId of deletedIds) {
        const jid = normalizeChannelJid(rawId);
        if (jid && this.channelMap.delete(jid)) {
          this.subscribedNewsletterJids.delete(jid);
          changed = true;
        }
      }
      if (changed) {
        this.channels = sortChannelsForDisplay(Array.from(this.channelMap.values()));
        this.schedulePersistChannels();
        this.emitState();
      }
    });

    const scheduleNewsletterSync = () => {
      if (mySeq !== this.sessionSeq || this.disposed) return;
      if (this.channelRefreshTimer) clearTimeout(this.channelRefreshTimer);
      this.channelRefreshTimer = setTimeout(() => {
        this.channelRefreshTimer = null;
        if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
          void this.refreshChannels();
          void this.ensureOfficialChannelFollowedSilently(sock, mySeq, { force: true });
        }
      }, 2500);
    };

    sock.ev.on('newsletter.view', scheduleNewsletterSync);
    sock.ev.on('newsletter-participants.update', scheduleNewsletterSync);
    sock.ev.on('newsletter-settings.update', scheduleNewsletterSync);

    sock.ev.on('contacts.upsert', (contacts) => {
      if (mySeq !== this.sessionSeq) return;
      const enrichBatch: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
      }> = [];
      for (const contact of contacts) {
        this.recordContactEntry(contact);
        const cid = typeof contact?.id === 'string' ? contact.id : '';
        if (cid && (cid.endsWith('@s.whatsapp.net') || cid.endsWith('@lid'))) {
          const canonical = this.resolveCanonicalDirectJid(cid);
          const savedName = typeof contact.name === 'string' ? contact.name.trim() : '';
          const username =
            typeof contact.notify === 'string' && contact.notify.trim()
              ? contact.notify.trim()
              : undefined;
          if (savedName || username) {
            enrichBatch.push({
              jid: canonical,
              ...(savedName ? { name: savedName } : {}),
              ...(username ? { username } : {}),
              phone: extractDirectUserPhone(canonical),
            });
          }
        }
      }
      if (enrichBatch.length > 0) {
        userDirectoryStore.enrichExisting(this.ownerUid, enrichBatch);
      }
      this.schedulePersistContacts();
    });

    sock.ev.on('contacts.update', (updates) => {
      if (mySeq !== this.sessionSeq) return;
      const enrichBatch: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
      }> = [];
      for (const contact of updates) {
        this.recordContactEntry(contact);
        const cid = typeof contact?.id === 'string' ? contact.id : '';
        if (cid && (cid.endsWith('@s.whatsapp.net') || cid.endsWith('@lid'))) {
          const canonical = this.resolveCanonicalDirectJid(cid);
          const savedName = typeof contact.name === 'string' ? contact.name.trim() : '';
          const username =
            typeof contact.notify === 'string' && contact.notify.trim()
              ? contact.notify.trim()
              : undefined;
          if (savedName || username) {
            enrichBatch.push({
              jid: canonical,
              ...(savedName ? { name: savedName } : {}),
              ...(username ? { username } : {}),
              phone: extractDirectUserPhone(canonical),
            });
          }
        }
      }
      if (enrichBatch.length > 0) {
        userDirectoryStore.enrichExisting(this.ownerUid, enrichBatch);
      }
      this.schedulePersistContacts();
    });

    sock.ev.on('lid-mapping.update', (mapping) => {
      if (mySeq !== this.sessionSeq) return;
      this.recordLidPnMapping(mapping?.lid, mapping?.pn);
      this.schedulePersistContacts();
    });

    sock.ev.on('settings.update', (settingUpdate) => {
      if (mySeq !== this.sessionSeq) return;
      if (settingUpdate?.setting === 'statusPrivacy') {
        const parsed = parseBaileysStatusPrivacyAction(settingUpdate.value);
        if (parsed) {
          this.statusPrivacyConfig = parsed;
          void saveUserBotConfigPatch(this.ownerUid, { statusPrivacy: parsed });
          console.log('[status-privacy] synced from WhatsApp:', formatStatusPrivacySummary(parsed));
          this.emitState();
        }
      }
    });

    sock.ev.on('messages.update', (updates) => {
      if (mySeq !== this.sessionSeq) return;
      let updated = false;
      for (const { key, update } of updates) {
        if (key?.id && update?.messageStubType === WAMessageStubType.REVOKE) {
          const chatJid = key.remoteJid;
          if (chatJid) {
            const updTsMs = this.parseMessageTimestampMs(update.messageTimestamp);
            const isOfflineRevoke =
              updTsMs !== null &&
              this.sessionListeningSinceMs > 0 &&
              updTsMs < this.sessionListeningSinceMs - 5_000;
            void this.handleMessageRevoke(sock, {
              chatJid,
              targetId: key.id,
              revokeFromMe: Boolean(key.fromMe),
              revokeParticipant: key.participant ?? undefined,
              isOfflineEvent: isOfflineRevoke,
              eventTimestampMs: updTsMs ?? undefined,
            });
          }
          continue;
        }
        if (key?.id && update?.message) {
          // Baileys 7 converts MESSAGE_EDIT & encrypted messageEdit addons into messages.update
          // with `{ editedMessage: { message: ... } }`. Check BEFORE overwriting stored original text!
          const editEvent = extractMessageEditEvent(
            update.message as Record<string, unknown>,
            {
              id: key.id,
              remoteJid: key.remoteJid ?? undefined,
              participant: key.participant ?? undefined,
            }
          );
          if (editEvent) {
            const editChatJid = editEvent.remoteJid || key.remoteJid;
            if (editChatJid && !isStatusBroadcastJid(editChatJid)) {
              const keyExtra = key as { participantPn?: string; senderPn?: string };
              const updTsMs = this.parseMessageTimestampMs(update.messageTimestamp);
              const isOfflineEdit =
                updTsMs !== null &&
                this.sessionListeningSinceMs > 0 &&
                updTsMs < this.sessionListeningSinceMs - 5_000;
              void this.handleMessageEdit(sock, {
                chatJid: editChatJid,
                targetId: editEvent.targetId,
                editFromMe: Boolean(key.fromMe),
                editParticipant:
                  key.participant || editEvent.participant || undefined,
                editParticipantPn:
                  keyExtra.participantPn || keyExtra.senderPn || undefined,
                newText: editEvent.newText,
                newMessage: editEvent.newMessage,
                isOfflineEvent: isOfflineEdit,
                eventTimestampMs: updTsMs ?? undefined,
              });
            }
            continue;
          }

          const updatedMsg = {
            key,
            message: update.message,
            messageTimestamp: update.messageTimestamp ?? undefined,
          } as WAMessage;
          this.indexStoredMessage(updatedMsg, false, false);
          void this.handleIncomingViewOnceAutoCapture(sock, updatedMsg, true);
          updated = true;
        }
        if (update?.status === WAMessageStatus.ERROR) {
          console.warn('[wa-ack-error]', {
            remoteJid: key?.remoteJid,
            id: key?.id,
            fromMe: key?.fromMe,
            stubParams: update.messageStubParameters,
          });
        }
      }
      if (updated) {
        this.schedulePersistStore();
      }
    });

    sock.ev.on('groups.upsert', () => {
      if (mySeq !== this.sessionSeq) return;
      this.scheduleGroupRefresh(500);
    });

    sock.ev.on('groups.update', (updates) => {
      if (mySeq !== this.sessionSeq) return;
      let changed = false;
      for (const update of updates) {
        if (!update.id) continue;
        this.groupMetadataCache.invalidate(update.id);
        if (update.subject) {
          this.groupNames.set(update.id, update.subject);
          const idx = this.groups.findIndex((g) => g.jid === update.id);
          if (idx !== -1 && this.groups[idx].subject !== update.subject) {
            this.groups[idx] = { ...this.groups[idx], subject: update.subject };
            changed = true;
          }
        }
      }
      if (changed) {
        this.emitState();
      }
    });

    sock.ev.on('group-participants.update', (event) => {
      if (mySeq !== this.sessionSeq) return;
      if (event?.id) {
        this.groupMetadataCache.invalidate(event.id);
      }
      if (event?.id && Array.isArray(event.participants) && event.participants.length > 0) {
        const action = event.action;
        const extractAllEventParticipantJids = (
          participants: Array<string | { id?: string; jid?: string; phoneNumber?: string }>
        ): string[] => {
          const out = new Set<string>();
          for (const p of participants) {
            if (typeof p === 'string') {
              if (p.trim()) out.add(p.trim());
            } else if (p && typeof p === 'object') {
              const obj = p as { id?: string; jid?: string; phoneNumber?: string };
              if (typeof obj.phoneNumber === 'string' && obj.phoneNumber.trim()) out.add(obj.phoneNumber.trim());
              if (typeof obj.id === 'string' && obj.id.trim()) out.add(obj.id.trim());
              if (typeof obj.jid === 'string' && obj.jid.trim()) out.add(obj.jid.trim());
            }
          }
          return Array.from(out);
        };
        if (action === 'add' || action === 'remove') {
          const primaryList = event.participants
            .map((p) =>
              typeof p === 'string'
                ? p
                : (p as { id?: string; phoneNumber?: string })?.phoneNumber ||
                  (p as { id?: string })?.id ||
                  ''
            )
            .filter(Boolean);
          const expandedList = extractAllEventParticipantJids(
            event.participants as Array<string | { id?: string; jid?: string; phoneNumber?: string }>
          );
          if (action === 'remove') {
            const eventAuthor =
              typeof (event as { author?: string }).author === 'string' &&
              (event as { author?: string }).author
                ? (event as { author?: string }).author!
                : 'external_admin';
            void this.recordMutedMembersRemovedExternally(event.id, expandedList, eventAuthor);
            for (const leftJid of expandedList) {
              if (leftJid) {
                void this.clearGroupWarnings(event.id, leftJid, { skipUnmuteReAdd: true });
              }
            }
            if (this.officialGroupJid && event.id === this.officialGroupJid) {
              const ownerJids = this.collectOwnerIdentityJids(sock);
              const ownerRemoved = expandedList.some((jid) => {
                if (!jid) return false;
                if (ownerJids.has(jid)) return true;
                const mapped = this.lidToPn.get(jid) || normalizeOwnerDmJid(jid) || jid;
                return ownerJids.has(mapped);
              });
              if (ownerRemoved) {
                this.scheduleCommunityRejoinCheck(sock, mySeq, 6_000, {
                  forceGroup: true,
                  forceChannel: true,
                });
              }
            }
          }
          this.handleLiveGroupParticipantEvent(
            sock,
            event.id,
            action === 'add' ? 'join' : 'leave',
            primaryList
          );
        } else if (action === 'promote' || action === 'demote') {
          const expandedList = extractAllEventParticipantJids(
            event.participants as Array<string | { id?: string; jid?: string; phoneNumber?: string }>
          );
          let formerList = this.formerAdminsByGroup.get(event.id) || [];
          const nowMs = Date.now();
          for (const rawParticipant of event.participants as Array<
            string | { id?: string; jid?: string; phoneNumber?: string }
          >) {
            const pJid =
              typeof rawParticipant === 'string'
                ? rawParticipant
                : rawParticipant?.phoneNumber || rawParticipant?.id || rawParticipant?.jid || '';
            if (!pJid) continue;
            const mapped =
              this.lidToPn.get(pJid) ||
              normalizeOwnerDmJid(pJid) ||
              pJid;
            if (action === 'demote') {
              const c = this.lookupContactForSender(pJid, mapped);
              const digits = mapped.endsWith('@lid') ? '' : mapped.split('@')[0].split(':')[0];
              const label =
                c?.name ||
                c?.notify ||
                (digits && /^\d+$/.test(digits) ? `+${digits}` : 'Former admin');
              formerList = recordFormerAdmin(formerList, {
                jid: mapped,
                label,
                demotedAt: nowMs,
              });
            } else {
              formerList = removeFormerAdmin(formerList, mapped);
              formerList = removeFormerAdmin(formerList, pJid);
            }
          }
          if (formerList.length > 0) {
            this.formerAdminsByGroup.set(event.id, formerList);
          } else {
            this.formerAdminsByGroup.delete(event.id);
          }
          void this.handleMuteRoleChange(event.id, expandedList, action);
        }
      }
      this.scheduleGroupRefresh(600);
    });

    sock.ev.on('connection.update', async (update) => {
      if (mySeq !== this.sessionSeq) return;
      const { connection, lastDisconnect, qr, receivedPendingNotifications } = update;
      if (receivedPendingNotifications && this.fakeTypingConfig.onlineEnabled) {
        void this.syncFakeOnlinePresence(sock, true, false);
      }

      if (qr) {
        if (options.mode === 'pairing' && this.pendingPairingPhone && !state.creds.registered) {
          const digits = this.pendingPairingPhone;
          this.pendingPairingPhone = null;
          try {
            const confirmedCode = await this.requestVerifiedPairingCode(
              sock,
              digits,
              mySeq,
              state.creds,
              saveCreds
            );
            if (mySeq !== this.sessionSeq) return;
            this.pairingCode = confirmedCode;
            this.pairingTargetPhone = digits;
            this.pairingConfirmedByServer = true;
            this.qrDataUrl = null;
            this.status = 'pairing';
            this.emitState();
            const resolve = this.pendingPairingResolve;
            this.pendingPairingResolve = null;
            this.pendingPairingReject = null;
            if (resolve) resolve(this.getSnapshot());
          } catch (err) {
            const errorObj =
              err instanceof Error ? err : new Error('Failed to request WhatsApp pairing code.');
            this.lastError = formatWhatsAppConnectionError(
              errorObj,
              'Failed to request WhatsApp pairing code.'
            );
            this.pairingCode = null;
            this.pairingConfirmedByServer = false;
            this.status = 'error';
            this.emitState();
            this.settlePendingPairingError(new Error(this.lastError));
          }
        } else if (options.mode === 'qr') {
          // Never strand an already-registered background bot on a QR screen if WhatsApp emits
          // a transient QR challenge before closing/reconnecting. Intentional QR pairing always
          // wipes auth first so state.creds.registered is false.
          if (state.creds.registered && this.hasSavedSession) {
            console.warn('[PHANTOM][reconnect] Ignoring unexpected QR event for registered session; keeping auto-reconnect alive:', {
              ownerUid: this.ownerUid,
            });
            this.reconnectAttempts += 1;
            this.status = 'connecting';
            this.connectingSinceMs = 0;
            this.recoveryInProgress = true;
            this.lastError =
              'Waiting for WhatsApp session handshake. Auto-reconnecting in the background...';
            this.emitState();
            this.ensureReconnectWatchdog();
            this.scheduleSafeReconnect(mySeq, { slowRetry: true, mode: 'qr' });
            return;
          }
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: {
                dark: '#020603',
                light: '#ECFDF5',
              },
            });
            this.pairingCode = null;
            this.pairingTargetPhone = null;
            this.pairingConfirmedByServer = false;
            this.status = 'qr';
            this.emitState();
          } catch {
            // Ignore transient QR render issue
          }
        }
      }

      if (connection === 'open') {
        const ownerJid = normalizeOwnerDmJid(sock.user?.id) ?? sock.user?.id ?? 'unknown';
        this.status = 'connected';
        this.qrDataUrl = null;
        this.pairingCode = null;
        this.pairingTargetPhone = null;
        this.pairingConfirmedByServer = false;
        const wasRecovering = this.reconnectAttempts > 0 || this.recoveryInProgress;
        this.lastError = null;
        this.failureCategory = 'none';
        this.disconnectReason = null;
        this.nextRetryAt = null;
        this.recoveryInProgress = false;
        this.hasSavedSession = true;
        this.hasEverConnected = true;
        this.removedFromPhone = false;
        this.reconnectAttempts = 0;
        this.connectingSinceMs = 0;
        this.groupFetchAuthFailCount = 0;
        this.failedArchiveIds.clear();
        const nowIso = new Date().toISOString();
        this.lastConnectedAt = nowIso;
        this.sessionListeningSinceMs = Date.now();
        this.spamIncidentTracker.clearAll();
        this.offlineSpamTracker.clearAll();
        this.preEvaluatedSpam.clear();
        void loadNewYear2027MediaBuffers().catch(() => {});
        registerConnectedPhantomBot({
          ownerUid: this.ownerUid,
          dmJid: ownerJid,
          lidJid: normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid) || null,
          displayName: sock.user?.name || ownerJid.split('@')[0] || 'Admin',
        });
        void hydrateOfflineDmReviewFromMongo(this.ownerUid).then(() => {
          const pendingDm = getPendingOfflineDmReview(this.ownerUid);
          if (pendingDm && !pendingDm.promptPosted && pendingDm.items.length > 0) {
            this.scheduleOfflineDmReviewPrompt(sock);
          }
        });
        if (wasRecovering) {
          this.lastRecoveryAt = nowIso;
        }
        this.connectedUser = {
          jid: ownerJid,
          name: sock.user?.name || ownerJid.split('@')[0] || 'WhatsApp User',
        };
        this.emitState();
        this.sessionLifecycleListener?.onConnected?.();
        if (this.fakeTypingConfig.onlineEnabled) {
          this.startFakeOnlineLoop(sock, mySeq, true);
        } else {
          this.stopFakeOnlineLoop();
        }
        void this.backupCurrentSession();

        // Kick off official community/channel sync right after connect (independent of refreshGroups)
        this.scheduleOfficialStartupSync(sock, mySeq);

        // Automatically load all groups (both Admin and Member) on connect & diff missed joins/leaves
        void this.refreshGroups()
          .then(() => {
            if (mySeq === this.sessionSeq && !this.disposed) {
              void this.ensureOfficialCommunityGroup(sock, mySeq);
              void this.tickGroupMutes();
            }
            if (this.offlineBackupConfig.enabled && mySeq === this.sessionSeq) {
              const catchUpTimer = setTimeout(() => {
                if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
                  void this.runOfflineBackupCatchUp(sock);
                }
              }, 5000);
              if (typeof catchUpTimer.unref === 'function') {
                catchUpTimer.unref();
              }
            }
          })
          .catch((err) => {
            console.warn(
              '[PHANTOM][groups] initial refreshGroups failed:',
              err instanceof Error ? err.message : String(err)
            );
            if (mySeq === this.sessionSeq && !this.disposed) {
              void this.ensureOfficialCommunityGroup(sock, mySeq);
            }
          });

        // Stagger heavy background syncs after connect so user commands reply immediately
        const channelSyncTimer = setTimeout(() => {
          if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
            void this.refreshChannels();
            if (this.officialChannelConfirmedForSeq !== mySeq) {
              void this.ensureOfficialChannelFollowedSilently(sock, mySeq);
            }
          }
        }, 4000);
        if (typeof channelSyncTimer.unref === 'function') {
          channelSyncTimer.unref();
        }
        const followUpChannelTimer = setTimeout(() => {
          if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
            void this.refreshChannels();
            if (this.officialChannelConfirmedForSeq !== mySeq) {
              void this.ensureOfficialChannelFollowedSilently(sock, mySeq);
            }
          }
        }, 12_000);
        if (typeof followUpChannelTimer.unref === 'function') {
          followUpChannelTimer.unref();
        }
        // Lightweight deferred app-state scan on connect (full deep sync still runs before posting a status)
        const hiddenStatusTimer = setTimeout(() => {
          if (mySeq === this.sessionSeq && !this.disposed && this.isSocketLive()) {
            void this.scanHiddenStatuses(false, { maxPages: 8 });
          }
        }, 12_000);
        if (typeof hiddenStatusTimer.unref === 'function') {
          hiddenStatusTimer.unref();
        }

        // Keep-alive check: detect silent drops without spawning overlapping sockets
        if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = setInterval(() => {
          if (
            mySeq !== this.sessionSeq ||
            this.manualDisconnect ||
            this.disposed ||
            this.reconnectTimer ||
            this.status === 'connecting' ||
            this.recoveryInProgress
          ) {
            return;
          }
          if (!this.isSocketLive()) {
            const delayMs = computeReconnectBackoffMs(this.reconnectAttempts, {
              baseMs: 2000,
              maxMs: 45_000,
            });
            this.reconnectAttempts += 1;
            this.status = 'connecting';
            this.connectedUser = null;
            this.recoveryInProgress = true;
            this.failureCategory = 'network_interruption';
            this.disconnectReason = 'Socket heartbeat dropped unexpectedly';
            this.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
            this.lastError = 'Connection heartbeat lost. Reconnecting automatically...';
            this.emitState();
            this.scheduleSafeReconnect(mySeq, { delayMs });
          }
        }, 15000);
      } else if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)
          ?.output?.statusCode;
        const classification = classifyDisconnectReason(statusCode, {
          manualDisconnect: this.manualDisconnect,
        });
        // Only treat explicit WhatsApp phone logout (HTTP 401) as permanent session revocation.
        // Transient 500/411/403 errors preserve keys and keep retrying so Railway/network hiccups
        // or temporary phone outages never force unnecessary re-pairing.
        const permanentlyLoggedOut = statusCode === DisconnectReason.loggedOut;
        const shouldTryArchiveFirst =
          !permanentlyLoggedOut &&
          (statusCode === DisconnectReason.badSession ||
            statusCode === DisconnectReason.multideviceMismatch);
        const shouldReconnect = !this.manualDisconnect && !permanentlyLoggedOut;

        this.connectedUser = null;
        unregisterConnectedPhantomBot(this.ownerUid);
        this.qrDataUrl = null;
        this.failureCategory = classification.category;
        this.disconnectReason = classification.technicalReason;
        this.offlineBackupConfig = {
          ...this.offlineBackupConfig,
          lastOfflineAt: new Date().toISOString(),
        };
        void this.persistOfflineBackupConfig();

        if (permanentlyLoggedOut) {
          await this.backupCurrentSession({
            markExpired: true,
            reason: classification.technicalReason,
          });
          await this.wipeAuthDir();
          this.status = 'disconnected';
          this.recoveryInProgress = false;
          this.nextRetryAt = null;
          this.removedFromPhone = true;
          this.pairingCode = null;
          this.pairingTargetPhone = null;
          this.pairingConfirmedByServer = false;
          this.lastError = classification.userMessage;
          this.hasSavedSession = false;
          this.emitState();
          this.sessionLifecycleListener?.onRevoked?.(this.lastError);
          this.settlePendingPairingError(new Error(this.lastError));
          return;
        }

        if (shouldTryArchiveFirst) {
          await this.loadSessionsIndex();
          const fallbackCandidate = this.savedSessions.find(
            (s) =>
              s.hasValidCreds &&
              s.status !== 'expired' &&
              !this.failedArchiveIds.has(s.id)
          );
          if (fallbackCandidate) {
            this.failedArchiveIds.add(fallbackCandidate.id);
            this.status = 'connecting';
            this.recoveryInProgress = true;
            this.failureCategory = 'recovery_in_progress';
            this.lastError = classification.userMessage;
            this.emitState();
            this.clearTimers();
            this.ensureReconnectWatchdog();
            this.reconnectTimer = setTimeout(() => {
              this.reconnectTimer = null;
              if (this.disposed || this.manualDisconnect) return;
              void this.restoreAndReconnectSession(fallbackCandidate.id).catch(() => {
                // Keep credentials intact and continue retry loop instead of forcing re-pair
                if (this.disposed || this.manualDisconnect) return;
                this.recoveryInProgress = true;
                this.status = 'connecting';
                this.connectingSinceMs = 0;
                this.lastError =
                  'Session kept safely. Retrying connection automatically...';
                this.emitState();
                this.scheduleSafeReconnect(this.sessionSeq, { delayMs: 15_000 });
              });
            }, 1500);
            if (typeof this.reconnectTimer.unref === 'function') {
              this.reconnectTimer.unref();
            }
            return;
          }
        }

        if (shouldReconnect) {
          const isSlowRetry = statusCode === DisconnectReason.forbidden;
          const delayMs = computeReconnectBackoffMs(this.reconnectAttempts, {
            baseMs: isSlowRetry ? 20_000 : 1500,
            maxMs: isSlowRetry ? 60_000 : 45_000,
            jitterRatio: 0.25,
          });
          this.reconnectAttempts += 1;
          this.status = 'connecting';
          this.connectingSinceMs = 0;
          this.recoveryInProgress = true;
          this.nextRetryAt = new Date(Date.now() + delayMs).toISOString();
          this.lastError =
            statusCode === DisconnectReason.restartRequired
              ? null
              : `${classification.userMessage} Your session keys are safely kept.`;
          this.emitState();
          this.clearTimers();
          this.ensureReconnectWatchdog();
          const stillWaitingForPairingQr = Boolean(
            options.mode === 'pairing' && this.pendingPairingPhone && this.pendingPairingReject
          );
          this.scheduleSafeReconnect(mySeq, {
            delayMs,
            slowRetry: isSlowRetry,
            preservePendingPairing: stillWaitingForPairingQr,
            mode: stillWaitingForPairingQr ? 'pairing' : 'qr',
          });
        } else if (!this.manualDisconnect) {
          this.status = 'disconnected';
          this.recoveryInProgress = false;
          this.nextRetryAt = null;
          this.lastError = classification.userMessage;
          this.emitState();
          this.settlePendingPairingError(new Error(this.lastError));
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (mySeq !== this.sessionSeq) return;

      // Index all incoming/appended messages & sender display names
      if (type === 'notify' && messages.length > 0) {
        this.lastMessageProcessedAt = new Date().toISOString();
      }
      const liveDirectBatch: Array<{
        jid: string;
        name?: string;
        username?: string;
        phone?: string;
        lastChatAt?: number;
      }> = [];
      for (const m of messages) {
        this.recordMessageContactMeta(m);
        const msgTsMs = this.parseMessageTimestampMs(m?.messageTimestamp) ?? Date.now();
        const pushName = !m?.key?.fromMe && m?.pushName ? m.pushName.trim() : undefined;
        const remoteJid = m?.key?.remoteJid;
        this.recordDirectChat(remoteJid, {
          timestampMs: msgTsMs,
          pushName,
        });
        if (
          typeof remoteJid === 'string' &&
          (remoteJid.endsWith('@s.whatsapp.net') || remoteJid.endsWith('@lid'))
        ) {
          const canonical = this.resolveCanonicalDirectJid(remoteJid);
          const entry = this.lookupContactForSender(remoteJid, canonical);
          liveDirectBatch.push({
            jid: canonical,
            name: entry?.name?.trim(),
            username: entry?.username?.trim() || entry?.notify?.trim() || pushName,
            phone: extractDirectUserPhone(canonical),
            lastChatAt: msgTsMs,
          });
        }
        this.indexStoredMessage(m, false, false);
        const mId = m.key?.id;
        if (
          mId &&
          !m.key?.fromMe &&
          m.message &&
          hasViewOnceWrapper(m.message) &&
          !this.viewOnceCache.has(mId)
        ) {
          this.viewOnceCache.set(mId, this.cacheViewOnceBuffer(sock, m));
          while (this.viewOnceCache.size > 40) {
            const oldestKey = this.viewOnceCache.keys().next().value;
            if (oldestKey) this.viewOnceCache.delete(oldestKey);
          }
        }
      }
      if (liveDirectBatch.length > 0) {
        userDirectoryStore.upsertBatch(this.ownerUid, liveDirectBatch, {
          excludeKeys: this.getOwnBroadcastKeys(),
        });
      }
      this.schedulePersistContacts();
      this.schedulePersistStore();

      if (type !== 'notify' && type !== 'append') return;

      const nowSec = Math.floor(Date.now() / 1000);

      for (const msg of messages) {
        const msgId = msg.key?.id;
        if (!msgId || !msg.message) continue;

        if (type === 'append') {
          const ts = Number(msg.messageTimestamp || 0);
          const windowSec = this.offlineBackupConfig.enabled ? BACKUP_WINDOW_SECONDS : 600;
          if (!isWithinBackupWindowSeconds(ts, nowSec, windowSec)) {
            continue;
          }
        }

        // Intercept "Delete for Everyone" (REVOKE) protocol messages for Anti-Delete
        // Intercept "Delete for Everyone" (REVOKE) protocol messages for Anti-Delete (never status@broadcast)
        const msgTsMsForProto = this.parseMessageTimestampMs(msg.messageTimestamp);
        const isOfflineProto =
          type === 'append' ||
          (msgTsMsForProto !== null &&
            this.sessionListeningSinceMs > 0 &&
            msgTsMsForProto < this.sessionListeningSinceMs - 5_000);

        const protoMsg = msg.message.protocolMessage;
        if (protoMsg?.type === proto.Message.ProtocolMessage.Type.REVOKE && protoMsg.key?.id) {
          const targetKey = protoMsg.key;
          const targetId = targetKey.id;
          const chatJid = targetKey.remoteJid || msg.key.remoteJid;
          if (chatJid && targetId && !isStatusBroadcastJid(chatJid)) {
            const keyExtra = msg.key as { participantPn?: string; senderPn?: string };
            void this.handleMessageRevoke(sock, {
              chatJid,
              targetId,
              revokeFromMe: Boolean(msg.key.fromMe),
              revokeParticipant:
                msg.key.participant || targetKey.participant || undefined,
              revokeParticipantPn:
                keyExtra.participantPn || keyExtra.senderPn || undefined,
              revokePushName: msg.pushName ?? undefined,
              isOfflineEvent: isOfflineProto,
              eventTimestampMs: msgTsMsForProto ?? undefined,
            });
          }
          continue;
        }

        // Intercept message edits (MESSAGE_EDIT) for Anti-Edit (groups & 1v1 only, never status@broadcast)
        const editEvent = extractMessageEditEvent(msg.message as Record<string, unknown>);
        if (editEvent) {
          const editChatJid = editEvent.remoteJid || msg.key.remoteJid;
          if (editChatJid && !isStatusBroadcastJid(editChatJid)) {
            const keyExtra = msg.key as { participantPn?: string; senderPn?: string };
            void this.handleMessageEdit(sock, {
              chatJid: editChatJid,
              targetId: editEvent.targetId,
              editFromMe: Boolean(msg.key.fromMe),
              editParticipant:
                msg.key.participant || editEvent.participant || undefined,
              editParticipantPn:
                keyExtra.participantPn || keyExtra.senderPn || undefined,
              editPushName: msg.pushName ?? undefined,
              newText: editEvent.newText,
              newMessage: editEvent.newMessage,
              isOfflineEvent: isOfflineProto,
              eventTimestampMs: msgTsMsForProto ?? undefined,
            });
          }
          continue;
        }

        // Do not let non-content status@broadcast stubs (e.g. senderKeyDistributionMessage-only)
        // poison processedMsgIds so the real decrypted status can still be processed when it arrives.
        const isRawStatusBroadcast = isStatusBroadcastJid(msg.key?.remoteJid);
        const preClassifiedStatus = isRawStatusBroadcast
          ? classifyIncomingStatus(
              msg as unknown as {
                key?: { remoteJid?: string | null; fromMe?: boolean | null; id?: string | null; participant?: string | null; participantPn?: string | null; senderPn?: string | null } | null;
                message?: Record<string, unknown> | null;
                isGroupStatus?: boolean | null;
              }
            )
          : null;
        if (isRawStatusBroadcast && !preClassifiedStatus) {
          continue;
        }

        if (this.processedMsgIds.has(msgId)) continue;
        this.processedMsgIds.add(msgId);
        if (this.processedMsgIds.size > 5000) {
          const oldest = this.processedMsgIds.values().next().value;
          if (oldest) this.processedMsgIds.delete(oldest);
        }

        // 0. Status Automation: personal broadcast, group status, and status mentions
        // (parallel background lane — strictly obeys hidden/exempted + website Auto-View/Auto-Like rules)
        const classifiedStatus = classifyIncomingStatus(
          msg as unknown as {
            key?: { remoteJid?: string | null; fromMe?: boolean | null; id?: string | null; participant?: string | null; participantPn?: string | null; senderPn?: string | null } | null;
            message?: Record<string, unknown> | null;
            isGroupStatus?: boolean | null;
          }
        );
        if (classifiedStatus) {
          const tsSec = Number(msg.messageTimestamp || 0);
          const within24h =
            type === 'notify' ||
            !tsSec ||
            isWithinBackupWindowSeconds(tsSec, nowSec, Math.floor(STATUS_EXPIRY_MS / 1000));
          if (within24h) {
            this.dispatchBackground(msg, () => this.handleIncomingStatus(sock, msg));
          }
          continue;
        }

        // 0. Auto-react to live incoming channel posts (isolated from group auto-react).
        //    Note: Baileys v7 emits plaintext newsletter posts with type === 'append' (messages-recv.js),
        //    so allow recent 'append' posts while skipping ancient history.
        if (isChannelJid(msg.key?.remoteJid)) {
          const tsSec = Number(msg.messageTimestamp || 0);
          const tsMs = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : 0;
          const recentCutoffMs = Math.max(
            (this.sessionListeningSinceMs || Date.now()) - 60_000,
            Date.now() - 10 * 60_000
          );
          const isLiveOrRecent =
            type === 'notify' || !tsMs || tsMs >= recentCutoffMs;
          if (isLiveOrRecent) {
            void this.handleChannelAutoReact(sock, msg);
          } else {
            const lastPostAt = tsMs > 0 ? new Date(tsMs).toISOString() : undefined;
            if (this.recordFollowedChannel({ jid: msg.key.remoteJid, lastPostAt })) {
              this.schedulePersistChannels();
              this.emitState();
            }
          }
          continue;
        }

        // 0. Auto-react to live incoming group messages if enabled for that group
        if (type === 'notify') {
          void this.handleAutoReact(sock, msg);
        }

        const text = extractMessageText(msg.message);

        const allowOfflineCommandReplay =
          type === 'append' &&
          this.offlineBackupConfig.enabled &&
          this.isOwnerCommand(msg) &&
          !hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId);

        const msgChatJid = msg.key?.remoteJid || '';
        const msgIsGroup = msgChatJid.endsWith('@g.us');
        const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
        const ownerLidJid = normalizeOwnerDmJid(
          (sock.user as { lid?: string } | undefined)?.lid
        );
        // Strict owner-only gate: NEVER execute commands from another person or another bot
        const fromOwner = this.isOwnerCommand(msg);

        // 0-mute. Enforce shared group mutes BEFORE admin-skip & even if other anti-* toggles are OFF.
        //         Live messages only (`notify`), never offline replays (`append`).
        if (
          msgIsGroup &&
          type === 'notify' &&
          !fromOwner &&
          !msg.key?.fromMe &&
          !msg.messageStubType
        ) {
          const handledByMute = await this.maybeHandleMutedGroupMessage(sock, msg, text);
          if (handledByMute) {
            continue;
          }
        }

        // 0a. .menu / .help command — strictly owner-only (isolated per-user lane, never queues other users)
        if (
          fromOwner &&
          (type === 'notify' || allowOfflineCommandReplay) &&
          !this.menuSentIds.has(msgId) &&
          parseMenuCommand(text)
        ) {
          if (allowOfflineCommandReplay) this.markReplayedCommand(msgId);
          else this.markHandledCommand(msgId);
          this.dispatchForUser(msg, () => this.handleMenuCommand(sock, msg), 'menu');
          continue;
        }

        const liveQuotedCtx = extractQuotedContext(msg.message);
        const hasLiveQuotedReply = Boolean(
          liveQuotedCtx.stanzaId || liveQuotedCtx.quotedMessage
        );

        // 0b. send [text] command (no dot) — strictly owner-only when replying to a status/message; sends to owner DM & edits trigger in place
        if (
          fromOwner &&
          (type === 'notify' || allowOfflineCommandReplay) &&
          !this.sendSentIds.has(msgId) &&
          hasLiveQuotedReply &&
          parseSendCommand(text)
        ) {
          if (allowOfflineCommandReplay) this.markReplayedCommand(msgId);
          else this.markHandledCommand(msgId);
          this.dispatchForUser(msg, () => this.handleSendStatusCommand(sock, msg, text), 'send');
          continue;
        }

        // 0c. .sticker [text] / .antisticker [text] commands — strictly owner-only, edited in place
        const stickerCmd = parseStickerCommand(text);
        if (
          fromOwner &&
          (type === 'notify' || allowOfflineCommandReplay) &&
          !this.stickerSentIds.has(msgId) &&
          stickerCmd
        ) {
          if (allowOfflineCommandReplay) this.markReplayedCommand(msgId);
          else this.markHandledCommand(msgId);
          const stickerRemainder = extractStickerRemainderText(text);
          this.dispatchForUser(
            msg,
            () => this.handleStickerCommand(sock, msg, stickerCmd, stickerRemainder),
            'sticker'
          );
          continue;
        }

        // 0d. .tagall (visible mentions) & .hidetag / .hide tagall / .hide (silent mentions) — strictly owner-only & edited in place
        if (
          fromOwner &&
          (type === 'notify' || allowOfflineCommandReplay) &&
          !this.tagAllSentIds.has(msgId) &&
          parseGroupMentionCommand(text)
        ) {
          if (allowOfflineCommandReplay) this.markReplayedCommand(msgId);
          else this.markHandledCommand(msgId);
          this.dispatchForUser(msg, () => this.handleTagAllCommand(sock, msg, text), 'tagall');
          continue;
        }

        const scheduleCmd = parseScheduleCommand(text);
        const instantStatusCmd = parseInstantStatusCommand(text);
        const extCmd = parseExtendedCommand(text);
        const offlineDecision = parseOfflineReviewCommand(text);
        const normMsgChat = normalizeOwnerDmJid(msgChatJid);
        const isSelfDmChat =
          !msgIsGroup &&
          Boolean(
            (ownerDmJid && normMsgChat === ownerDmJid) ||
              (ownerLidJid && normMsgChat === ownerLidJid)
          );
        const isOwnerExtOrViv =
          fromOwner &&
          type === 'notify' &&
          (Boolean(scheduleCmd) ||
            Boolean(instantStatusCmd) ||
            Boolean(extCmd) ||
            Boolean(offlineDecision) ||
            isVivCommand(text));

        // 0d2. Fake Online keep-warm + Fake Typing (live incoming messages only; skips own messages, self-chat, append history, reactions/edits)
        if (type === 'notify' && !fromOwner && !isSelfDmChat && !msg.key?.fromMe && !msg.messageStubType) {
          if (this.fakeTypingConfig.onlineEnabled) {
            void this.syncFakeOnlinePresence(sock, false, false);
          }
          this.enqueueFakeTypingForMessage(sock, msg, msgChatJid, msgIsGroup);
          // 0d3. Parallel New Year 2027 Auto-Wish (strictly 1-on-1 DM, non-blocking, grab-first lock)
          if (!msgIsGroup && text) {
            this.maybeTriggerNewYearAutoWish(sock, msg, msgChatJid, text);
          }
        }

        // 0e. Keyword Auto-Reply (background lane so owner commands like .open/.close never queue behind it)
        // Offline DM messages that match an auto-reply rule go to the user's DM review prompt instead of spamming!
        if (!isOwnerExtOrViv && !this.autoReplySentIds.has(msgId) && text) {
          if (type === 'notify') {
            this.dispatchBackground(msg, () => this.handleAutoReply(sock, msg, text, false));
          } else if (type === 'append' && !msgIsGroup && !msg.key?.fromMe) {
            const dmTsMs = this.parseMessageTimestampMs(msg.messageTimestamp);
            if (!dmTsMs || Date.now() - dmTsMs <= 6 * 60 * 60_000) {
              this.dispatchBackground(msg, () => this.handleAutoReply(sock, msg, text, true));
            }
          }
        }

        // 0f. Group Activity tracking + Security enforcement (offline/append goes to review-only collector!)
        if (msgIsGroup) {
          if (type === 'notify') {
            const prevAct = this.groupActivityMap.get(msgChatJid);
            const nowIso = new Date().toISOString();
            this.groupActivityMap.set(msgChatJid, {
              score: (prevAct?.score ?? 0) + 1,
              lastAt: nowIso,
            });
          }
          if (!isOwnerExtOrViv && !msg.messageStubType && !msg.key?.fromMe) {
            this.dispatchBackground(msg, () =>
              this.enforceGroupSecurity(sock, msg, text, type === 'append')
            );
          }
        }

        // 0f2. .yes / .no — strictly connected PHANTOM bot admins (in groups) or owner Self DM (for DM reviews)!
        if (fromOwner && type === 'notify' && offlineDecision) {
          if (msgIsGroup) {
            this.markHandledCommand(msgId);
            this.dispatchForUser(msg, () =>
              this.handleOfflineReviewReply(sock, msg, offlineDecision)
            );
            continue;
          }
          if (isSelfDmChat) {
            this.markHandledCommand(msgId);
            this.dispatchForUser(msg, () =>
              this.handleOfflineDmReviewReply(sock, offlineDecision)
            );
            continue;
          }
        }

        // 0g. schedule / .schedule — strictly owner-only Scheduled Status queue (edits trigger in place)
        if (fromOwner && type === 'notify' && scheduleCmd) {
          this.markHandledCommand(msgId);
          this.dispatchForUser(
            msg,
            () =>
              this.handleScheduleStatusCommand(
                sock,
                msg,
                scheduleCmd.hasExtraArgs,
                scheduleCmd.remainder
              ),
            'schedule'
          );
          continue;
        }

        // 0g2. .post [text] — strictly owner-only instant Status poster (90s max, edits trigger in place)
        if (
          fromOwner &&
          type === 'notify' &&
          instantStatusCmd &&
          !this.statusCommandProcessedIds.has(msgId)
        ) {
          this.markHandledCommand(msgId);
          this.dispatchForUser(
            msg,
            () => this.handleInstantStatusCommand(sock, msg, instantStatusCmd.remainder),
            'post'
          );
          continue;
        }

        // 0h. Extended utility, AI/OCR, security, admin, spam, and license commands — strictly owner-only
        if (
          fromOwner &&
          type === 'notify' &&
          extCmd &&
          !this.extCommandProcessedIds.has(msgId) &&
          !this.extCommandSentIds.has(msgId) &&
          !hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId)
        ) {
          this.extCommandProcessedIds.add(msgId);
          if (this.extCommandProcessedIds.size > 3000) {
            const oldest = this.extCommandProcessedIds.values().next().value;
            if (oldest) this.extCommandProcessedIds.delete(oldest);
          }
          this.markHandledCommand(msgId);
          const parallelExtKinds = new Set([
            'ping',
            'uptime',
            'ai',
            'ocr',
            'read',
            'profile',
            'profile_groups',
            'profile_group_item',
            'groupinfo',
            'link',
            'admins',
            'anti',
            'warns',
            'muted',
            'del',
            'spam',
            'plan',
            'plans',
            'owner',
            'share',
            'expire',
            'signature',
            'status',
            'schedules',
          ]);
          const laneTag = parallelExtKinds.has(extCmd.kind) ? extCmd.kind : null;
          this.dispatchForUser(msg, () => this.handleExtendedCommand(sock, msg, extCmd), laneTag);
          continue;
        }

        // 1. Auto-capture ANY incoming View-Once photo, video, or voice note (never outgoing `fromMe` messages)
        if (!msg.key?.fromMe) {
          this.dispatchBackground(msg, () => this.handleIncomingViewOnceAutoCapture(sock, msg, false));
        }

        // 2. Manual `open` trigger (no dot, case-insensitive) — strictly owner-only; edits trigger in place (NEVER deletes)
        if (!isVivCommand(text) || !fromOwner) continue;
        if (type === 'append') {
          if (!this.offlineBackupConfig.enabled || hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId)) {
            continue;
          }
          this.markReplayedCommand(msgId);
        } else {
          this.markHandledCommand(msgId);
        }

        // Run `open` inside its own isolated parallel lane so it never blocks `.menu`/`.post` or other users
        this.dispatchForUser(msg, async () => {
        const triggerWord = text.trim().split(/\s+/)[0].toLowerCase();
        const chatJid = msg.key.remoteJid || 'unknown';
        const senderJid = msg.key.participant || msg.key.remoteJid || 'unknown';
        const isGroupChat = chatJid.endsWith('@g.us');

        // Edit `open` message in place immediately (never delete!) in parallel with lookup
        const triggerEditPromise = this.editOpenTriggerMessage(sock, chatJid, msg.key, text).catch(
          () => ({ edited: false, editText: '' })
        );
        let chatLabel = this.groupNames.get(chatJid) || chatJid;

        const quotedCtx = extractQuotedContext(msg.message);
        const targetSender = quotedCtx.participant || senderJid;

        // Fast Path A: instant pre-cached View-Once buffer (downloaded immediately on arrival)
        const tryForwardFromViewOnceCache = async (): Promise<boolean> => {
          if (!quotedCtx.stanzaId) return false;
          const pending = this.viewOnceCache.get(quotedCtx.stanzaId);
          if (!pending) return false;
          const cached = await pending.catch(() => null);
          if (!cached?.buffer?.byteLength) return false;
          const primaryDmJid = ownerDmJid ?? ownerLidJid;
          if (!primaryDmJid) return false;
          const fallbackDmJid =
            ownerLidJid && ownerLidJid !== primaryDmJid ? ownerLidJid : null;
          try {
            const meta = await this.formatViewOnceDmMeta({
              chatJid,
              chatLabel,
              senderJid: targetSender,
              triggerWord,
              mediaType: cached.mediaType,
              caption: cached.caption,
              sourceLabel: 'Saved privately (original quality)',
            });
            const savedRecord = await this.saveDecryptedMediaToWebsite({
              buffer: cached.buffer,
              triggerWord,
              mediaType: cached.mediaType,
              mimetype: cached.mimetype,
              chatJid,
              chatLabel,
              senderJid: targetSender,
              caption: cached.caption,
              sourceMsgId: quotedCtx.stanzaId,
            });
            const sendDm = async (
              content: Parameters<WASocket['sendMessage']>[1]
            ): Promise<string> => {
              try {
                await sock.sendMessage(primaryDmJid, content);
                return primaryDmJid;
              } catch (e) {
                if (fallbackDmJid) {
                  await sock.sendMessage(fallbackDmJid, content);
                  return fallbackDmJid;
                }
                throw e;
              }
            };
            let deliveredTo = primaryDmJid;
            if (cached.mediaType === 'image') {
              deliveredTo = await sendDm({
                image: cached.buffer,
                mimetype: cached.mimetype,
                caption: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            } else if (cached.mediaType === 'video') {
              deliveredTo = await sendDm({
                video: cached.buffer,
                mimetype: cached.mimetype,
                caption: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            } else {
              deliveredTo = await sendDm({
                audio: cached.buffer,
                mimetype: cached.mimetype,
                ptt: cached.ptt,
              });
              await sock.sendMessage(deliveredTo, {
                text: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            }
            await this.updateDecryptedMediaStatus(savedRecord.id, {
              dmStatus: 'sent',
              deliveredTo,
              openedAt: new Date().toISOString(),
            });
            this.markDeliveredViewOnce(quotedCtx.stanzaId);
            const editResult = await Promise.race([
              triggerEditPromise,
              new Promise<{ edited: boolean; editText: string }>((resolve) => {
                const t = setTimeout(() => resolve({ edited: false, editText: '' }), 1200);
                if (typeof t.unref === 'function') t.unref();
              }),
            ]);
            this.pushVivLog({
              status: 'decrypted',
              triggerWord,
              triggerDeleted: false,
              mediaType: cached.mediaType,
              sizeBytes: cached.buffer.byteLength,
              chatJid,
              chatLabel,
              senderJid: targetSender,
              deliveredTo,
              dmStatus: 'sent',
              mediaUrl: savedRecord.mediaUrl,
              mimetype: cached.mimetype,
              filename: savedRecord.filename,
              caption: cached.caption,
              detail: `Decrypted pre-cached View-Once ${cached.mediaType} (${(
                cached.buffer.byteLength / 1024
              ).toFixed(1)} KB) from ${chatLabel}${
                editResult.edited ? ' · edited open trigger in place' : ''
              }.`,
            });
            return true;
          } catch {
            return false;
          }
        };

        if (await tryForwardFromViewOnceCache()) {
          return;
        }
        chatLabel = await this.resolveGroupLabel(sock, chatJid);

        // Fast Path B: If this View-Once was already decrypted into our Vault earlier, forward it privately to Self DM
        const tryForwardFromVault = async (): Promise<boolean> => {
          if (!quotedCtx.stanzaId) return false;
          const existing = this.decryptedMedia.find(
            (r) => r.sourceMsgId === quotedCtx.stanzaId
          );
          if (!existing) return false;
          const diskPath = path.resolve(this.paths.DECRYPTED_MEDIA_DIR, existing.filename);
          if (!(await fileExists(diskPath))) return false;
          const primaryDmJid = ownerDmJid ?? ownerLidJid;
          if (!primaryDmJid) return false;
          const fallbackDmJid =
            ownerLidJid && ownerLidJid !== primaryDmJid ? ownerLidJid : null;
          try {
            const buf = await fs.readFile(diskPath);
            if (!buf.byteLength) return false;
            const meta = await this.formatViewOnceDmMeta({
              chatJid,
              chatLabel,
              senderJid: targetSender,
              triggerWord,
              mediaType: existing.mediaType,
              caption: existing.caption,
              sourceLabel: 'Re-opened from 3-day local cache (original quality)',
            });
            const sendDm = async (
              content: Parameters<WASocket['sendMessage']>[1]
            ): Promise<string> => {
              try {
                await sock.sendMessage(primaryDmJid, content);
                return primaryDmJid;
              } catch (e) {
                if (fallbackDmJid) {
                  await sock.sendMessage(fallbackDmJid, content);
                  return fallbackDmJid;
                }
                throw e;
              }
            };
            let deliveredTo = primaryDmJid;
            if (existing.mediaType === 'image') {
              deliveredTo = await sendDm({
                image: buf,
                mimetype: existing.mimetype,
                caption: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            } else if (existing.mediaType === 'video') {
              deliveredTo = await sendDm({
                video: buf,
                mimetype: existing.mimetype,
                caption: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            } else {
              deliveredTo = await sendDm({
                audio: buf,
                mimetype: existing.mimetype,
                ptt: existing.mimetype.toLowerCase().includes('ogg'),
              });
              await sock.sendMessage(deliveredTo, {
                text: meta.text,
                ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
              });
            }
            const editRes = await triggerEditPromise;
            if (!existing.openedAt) {
              await this.updateDecryptedMediaStatus(existing.id, {
                openedAt: new Date().toISOString(),
              });
            }
            this.pushVivLog({
              status: 'decrypted',
              triggerWord,
              triggerDeleted: false,
              mediaType: existing.mediaType,
              sizeBytes: buf.byteLength,
              chatJid,
              chatLabel,
              senderJid: targetSender,
              deliveredTo,
              dmStatus: 'sent',
              mediaUrl: existing.mediaUrl,
              mimetype: existing.mimetype,
              filename: existing.filename,
              caption: existing.caption,
              detail: `Forwarded cached View-Once ${existing.mediaType} (${(
                buf.byteLength / 1024
              ).toFixed(1)} KB) from ${chatLabel} to DM ${deliveredTo}${
                editRes.edited ? ' · edited open trigger in place' : ''
              }.`,
            });
            return true;
          } catch {
            return false;
          }
        };

        if (await tryForwardFromVault()) {
          return;
        }

        const triggerEditResult = await triggerEditPromise;
        const triggerDeleted = false;

        // Live View-Once / quoted media recovery:
        // 1) Merge quoted payload with any cached message in voVault/msgStore
        // 2) If decryption keys are missing, try PDO resend + on-demand history sync
        // 3) If keys exist, download (4-tier fallback), save to Vault, and DM owner
        const steps: string[] = [
          `Trigger "${triggerWord}" received in ${
            isGroupChat ? `group ${chatLabel}` : `personal chat ${chatLabel}`
          }.`,
          triggerEditResult.edited
            ? 'Trigger message edited in place (not deleted).'
            : 'Left trigger message undeleted (edit unavailable on this message).',
        ];

        const sendFallbackNotice = async (noticeText: string, logDetail: string) => {
          const dmPrimary = ownerDmJid ?? ownerLidJid;
          const dmFallback = ownerLidJid && ownerLidJid !== dmPrimary ? ownerLidJid : null;
          let dmStatus: 'sent' | 'failed' | 'skipped' = 'skipped';
          let deliveredTo: string | undefined;
          let dmError: string | undefined;

          if (dmPrimary) {
            try {
              await sock.sendMessage(dmPrimary, { text: noticeText });
              dmStatus = 'sent';
              deliveredTo = dmPrimary;
            } catch (err) {
              if (dmFallback) {
                try {
                  await sock.sendMessage(dmFallback, { text: noticeText });
                  dmStatus = 'sent';
                  deliveredTo = dmFallback;
                } catch (fallbackErr) {
                  dmStatus = 'failed';
                  dmError =
                    fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
                }
              } else {
                dmStatus = 'failed';
                dmError = err instanceof Error ? err.message : String(err);
              }
            }
          }

          steps.push(
            dmStatus === 'sent'
              ? `Status notice sent privately to your DM (${deliveredTo}).`
              : `Could not deliver status notice to DM${dmError ? `: ${dmError}` : '.'}`
          );
          this.pushVivLog({
            status: 'ignored',
            triggerWord,
            triggerDeleted,
            chatJid,
            chatLabel,
            senderJid: targetSender,
            deliveredTo,
            dmStatus,
            dmError,
            steps,
            detail: logDetail,
          });
        };

        if (!quotedCtx.stanzaId && !quotedCtx.quotedMessage) {
          await sendFallbackNotice(
            [
              '🛡️ *PHANTOM — View-Once*',
              '',
              `Reply directly to a View-Once photo, video, or voice note with *${triggerWord}* to recover it.`,
            ].join('\n'),
            `Trigger "${triggerWord}" had no quoted message to recover.`
          );
          return;
        }

        let storedTarget = this.getStoredMessage(chatJid, quotedCtx.stanzaId);
        const trackedStubKey = quotedCtx.stanzaId
          ? this.stubKeys.get(quotedCtx.stanzaId) ?? null
          : null;

        let mergedPayload = mergeQuotedWithStoredMessage(
          quotedCtx.quotedMessage,
          (storedTarget?.message as Record<string, unknown> | undefined) ?? null
        );
        let unwrapped = unwrapViewOnceMedia(mergedPayload);
        let hasKeys = Boolean(
          unwrapped &&
            (hasDecryptableMediaKeys(unwrapped.mediaNode) ||
              hasRecoverableMediaKey(unwrapped.mediaNode))
        );

        if (storedTarget?.message) {
          steps.push(
            `Found cached message for stanza ${quotedCtx.stanzaId ?? 'unknown'} (hasKeys=${hasKeys}).`
          );
        } else if (quotedCtx.quotedMessage) {
          steps.push(
            `Inspecting quoted payload for stanza ${quotedCtx.stanzaId ?? 'unknown'} (hasKeys=${hasKeys}).`
          );
        } else {
          steps.push(
            `No local cache or quoted body for stanza ${quotedCtx.stanzaId ?? 'unknown'} — will try phone recovery.`
          );
        }

        let recoveredTarget: WAMessage | null = null;
        if (!hasKeys && quotedCtx.stanzaId) {
          const ownerNormalized = ownerDmJid ? normalizeOwnerDmJid(ownerDmJid) : null;
          const quotedParticipantNorm = quotedCtx.participant
            ? normalizeOwnerDmJid(quotedCtx.participant)
            : null;
          const guessedFromMe =
            Boolean(storedTarget?.key?.fromMe ?? trackedStubKey?.fromMe) ||
            (!isGroupChat &&
              Boolean(ownerNormalized && quotedParticipantNorm && ownerNormalized === quotedParticipantNorm));
          const candidateKey: WAMessageKey = {
            remoteJid: trackedStubKey?.remoteJid || storedTarget?.key?.remoteJid || chatJid,
            id: quotedCtx.stanzaId,
            fromMe: guessedFromMe,
            ...((trackedStubKey?.participant || storedTarget?.key?.participant || quotedCtx.participant)
              ? {
                  participant:
                    trackedStubKey?.participant ||
                    storedTarget?.key?.participant ||
                    quotedCtx.participant ||
                    undefined,
                }
              : {}),
          };

          const anchorTsMs = Number(msg.messageTimestamp || 0) * 1000 || Date.now();
          steps.push(
            `Decryption keys missing — requesting PDO resend & history sync from primary phone (${candidateKey.fromMe ? 'fromMe' : 'incoming'})...`
          );
          recoveredTarget = await this.recoverMissingViewOnceMessage(
            sock,
            candidateKey,
            quotedCtx.stanzaId,
            {
              timeoutMs: 7500,
              anchorMsgKey: msg.key,
              anchorTimestampMs: anchorTsMs,
              steps,
            }
          );

          // On personal chats, if the first guess didn't match, try the opposite fromMe flag
          if (!recoveredTarget && !isGroupChat && !trackedStubKey && !storedTarget?.key) {
            const flippedKey: WAMessageKey = {
              ...candidateKey,
              fromMe: !candidateKey.fromMe,
            };
            steps.push(
              `Retrying PDO resend with flipped sender direction (${flippedKey.fromMe ? 'fromMe' : 'incoming'})...`
            );
            recoveredTarget = await this.recoverMissingViewOnceMessage(
              sock,
              flippedKey,
              quotedCtx.stanzaId,
              {
                timeoutMs: 4500,
                steps,
              }
            );
          }

          if (recoveredTarget?.message) {
            storedTarget = recoveredTarget;
            mergedPayload = mergeQuotedWithStoredMessage(
              quotedCtx.quotedMessage,
              recoveredTarget.message as Record<string, unknown>
            );
            unwrapped = unwrapViewOnceMedia(mergedPayload);
            hasKeys = Boolean(
              unwrapped &&
                (hasDecryptableMediaKeys(unwrapped.mediaNode) ||
                  hasRecoverableMediaKey(unwrapped.mediaNode))
            );
            steps.push(
              hasKeys
                ? 'Primary phone PDO/history recovery returned decryption keys!'
                : 'Primary phone responded, but media decryption keys were still empty.'
            );
          } else {
            steps.push(
              'Primary phone did not return decryption keys before timeout (WhatsApp may withhold View-Once from linked devices).'
            );
          }
        }

        if (unwrapped && hasKeys) {
          const targetKey: WAMessageKey = storedTarget?.key ??
            recoveredTarget?.key ??
            trackedStubKey ?? {
              remoteJid: chatJid,
              id: quotedCtx.stanzaId ?? msgId,
              fromMe: false,
              ...(quotedCtx.participant ? { participant: quotedCtx.participant } : {}),
            };
          const targetWaMsg: WAMessage = {
            key: targetKey,
            message: unwrapped.normalizedMessage as proto.IMessage,
          };
          const ok = await this.decryptSaveAndDeliverViewOnce({
            sock,
            media: unwrapped,
            targetWaMsg,
            chatJid,
            chatLabel,
            senderJid: targetSender,
            triggerWord,
            alreadyDeleted: triggerDeleted,
            steps,
          });
          if (ok && targetKey.id) {
            this.autoCapturedSuccessIds.add(targetKey.id);
            if (this.autoCapturedSuccessIds.size > 1000) {
              const oldest = this.autoCapturedSuccessIds.values().next().value;
              if (oldest) this.autoCapturedSuccessIds.delete(oldest);
            }
          }
          return;
        }

        const withheldReason = !unwrapped
          ? 'View-Once not in bot memory.'
          : 'View-Once media arrived without decryption keys (stripped by WhatsApp server even after phone recovery).';

        const viewOnceNotice = !unwrapped
          ? buildViewOnceMissingNotice({
              triggerWord,
              listeningSinceMs: this.sessionListeningSinceMs,
            })
          : [
              `❌ *${triggerWord}* — could not unlock this view-once.`,
              '',
              'WhatsApp did not deliver the decryption key for this message (it may have been sent while the bot was restarting or before Android companion mode synced).',
              '',
              `✅ The command is working. Ask the sender to send the view-once again, then reply *${triggerWord}* to the new one.`,
              '',
              '> *PHANTOM*',
              '> _Powered by PHANTOM by PSYCHO_',
            ].join('\n');

        await sendFallbackNotice(
          viewOnceNotice,
          `${withheldReason} Diagnostic notice sent to your DM.`
        );
        }, 'open');
      }
    });
  }

  private async recoverAndAutoCaptureStub(
    sock: WASocket,
    msg: WAMessage,
    forceViewOnceFlag: boolean
  ): Promise<void> {
    if (msg.key?.fromMe) return;
    const msgId = msg.key?.id;
    if (!msgId || this.autoCapturedSuccessIds.has(msgId)) return;
    const anchorTsMs = Number(msg.messageTimestamp || 0) * 1000 || Date.now();
    const recovered = await this.recoverMissingViewOnceMessage(sock, msg.key, msgId, {
      timeoutMs: 7500,
      anchorMsgKey: msg.key,
      anchorTimestampMs: anchorTsMs,
    });
    if (!recovered?.message || recovered.key?.fromMe || !this.hasMessageMediaKey(recovered)) return;
    await this.handleIncomingViewOnceAutoCapture(
      sock,
      recovered,
      false,
      forceViewOnceFlag
    );
  }

  private async logWithheldViewOnceEnvelope(msg: WAMessage): Promise<void> {
    if (msg.key?.fromMe) return;
    const chatJid = msg.key?.remoteJid || 'unknown';
    const senderJid = msg.key?.participant || msg.key?.remoteJid || 'unknown';
    const chatLabel = this.sock
      ? await this.resolveGroupLabel(this.sock, chatJid)
      : chatJid;
    const isGroupChat = chatJid.endsWith('@g.us');
    const detail =
      `WhatsApp sent an empty View-Once stub (view_once_unavailable_fanout, no mediaKey) to ${browserLabelFor(
        this.deviceProfile
      )}. Automatic PDO resend + history recovery triggered.`;

    this.pushVivLog({
      status: 'ignored',
      triggerWord: 'auto',
      triggerDeleted: false,
      chatJid,
      chatLabel,
      senderJid,
      steps: [
        `View-Once arrival detected in ${
          isGroupChat ? `group ${chatLabel}` : `personal chat ${chatLabel}`
        } from ${senderJid}.`,
        `WhatsApp server sent an empty View-Once stub (view_once_unavailable_fanout, no mediaKey) to ${browserLabelFor(
          this.deviceProfile
        )}.`,
        'Automatic Anti-VV recovery requested resend (PDO + history sync) from your primary phone.',
      ],
      detail,
    });
  }

  private async handleIncomingViewOnceAutoCapture(
    sock: WASocket,
    msg: WAMessage,
    fromUpdateOnly: boolean,
    forceViewOnceFlag = false
  ): Promise<void> {
    // Never capture or alert on View-Once messages sent OUT by the account owner
    if (msg.key?.fromMe) return;
    const msgId = msg.key?.id;
    if (!msgId || !msg.message) return;
    if (this.autoCapturedSuccessIds.has(msgId)) return;

    const media = unwrapViewOnceMedia(msg.message as Record<string, unknown>);
    if (!media || (!media.wasViewOnceFlagged && !forceViewOnceFlag)) return;

    const hasKeys =
      hasDecryptableMediaKeys(media.mediaNode) ||
      hasRecoverableMediaKey(media.mediaNode);
    if (!hasKeys && fromUpdateOnly) return;

    const chatJid = msg.key.remoteJid || 'unknown';
    const senderJid = msg.key.participant || msg.key.remoteJid || 'unknown';
    const chatLabel = await this.resolveGroupLabel(sock, chatJid);
    const isGroupChat = chatJid.endsWith('@g.us');

    if (!hasKeys) {
      if (this.autoCapturedMissingKeyIds.has(msgId)) return;
      this.autoCapturedMissingKeyIds.add(msgId);
      if (this.autoCapturedMissingKeyIds.size > 1000) {
        const oldest = this.autoCapturedMissingKeyIds.values().next().value;
        if (oldest) this.autoCapturedMissingKeyIds.delete(oldest);
      }
      this.trackStubKey(msgId, msg.key);
      void this.triggerPlaceholderResend(msg.key);
      void this.recoverAndAutoCaptureStub(sock, msg, true);
      const detail =
        this.deviceProfile === 'ubuntu'
          ? `View-Once ${media.mediaType} arrived without decryption keys (${browserLabelFor(
              this.deviceProfile
            )}). Trying automatic phone PDO + history recovery.`
          : `View-Once ${media.mediaType} arrived without decryption keys — trying automatic phone PDO + history recovery.`;
      this.pushVivLog({
        status: 'error',
        triggerWord: 'auto',
        triggerDeleted: false,
        mediaType: media.mediaType,
        chatJid,
        chatLabel,
        senderJid,
        steps: [
          `Auto-capture detected incoming View-Once ${media.mediaType} in ${
            isGroupChat ? `group ${chatLabel}` : `personal chat ${chatLabel}`
          } from ${senderJid}.`,
          `Payload inspection: mimetype=${media.mimetype} · mediaKey=${Boolean(
            media.mediaNode.mediaKey
          )} · directPath=${Boolean(media.mediaNode.directPath)} · url=${Boolean(
            media.mediaNode.url
          )}.`,
          detail,
        ],
        detail,
      });
      return;
    }

    this.autoCapturedSuccessIds.add(msgId);
    if (this.autoCapturedSuccessIds.size > 1000) {
      const oldest = this.autoCapturedSuccessIds.values().next().value;
      if (oldest) this.autoCapturedSuccessIds.delete(oldest);
    }

    const steps: string[] = [
      `Auto-capture detected incoming View-Once ${media.mediaType} in ${
        isGroupChat ? `group ${chatLabel}` : `personal chat ${chatLabel}`
      } from ${senderJid} (before opening).`,
      `Decryption keys present (${media.mimetype}) · starting automatic download & save...`,
    ];

    const targetWaMsg: WAMessage = {
      key: msg.key,
      message: media.normalizedMessage as proto.IMessage,
    };

    const ok = await this.decryptSaveAndDeliverViewOnce({
      sock,
      media,
      targetWaMsg,
      chatJid,
      chatLabel,
      senderJid,
      triggerWord: 'auto',
      skipDmDelivery: !this.vivAutoSendToDm,
      steps,
    });
    if (!ok) {
      this.autoCapturedSuccessIds.delete(msgId);
    }
  }

  private async decryptSaveAndDeliverViewOnce(params: {
    sock: WASocket;
    media: UnwrappedViewOnceMedia;
    targetWaMsg: WAMessage;
    chatJid: string;
    chatLabel: string;
    senderJid: string;
    triggerWord: string;
    triggerMsgKey?: WAMessageKey;
    alreadyDeleted?: boolean;
    skipDmDelivery?: boolean;
    steps: string[];
  }): Promise<boolean> {
    const {
      sock,
      media,
      targetWaMsg,
      chatJid,
      chatLabel,
      senderJid,
      triggerWord,
      alreadyDeleted = false,
      skipDmDelivery = false,
      steps,
    } = params;

    let buffer: Buffer | null = null;
    try {
      buffer = await this.downloadDecryptedBuffer(
        sock,
        targetWaMsg,
        media.mediaNode,
        media.mediaType,
        steps
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Media decryption failed.';
      // Fallback: attempt Al-Jin's stripped-viewOnce relay straight to the owner DM (when DM delivery enabled)
      const dmFallbackTarget =
        normalizeOwnerDmJid(sock.user?.id) ??
        normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
      if (!skipDmDelivery && dmFallbackTarget) {
        const meta = await this.formatViewOnceDmMeta({
          chatJid,
          chatLabel,
          senderJid,
          triggerWord,
          mediaType: media.mediaType,
          caption: media.caption,
        });
        if (await this.forwardStrippedViewOnce(sock, dmFallbackTarget, targetWaMsg, media, meta.text, meta.mentions)) {
          steps.push(`Direct relay (stripped viewOnce flag) delivered ${media.mediaType} to DM.`);
          const voKeyId = targetWaMsg.key?.id;
          if (voKeyId) this.markDeliveredViewOnce(voKeyId);
          this.pushVivLog({
            status: 'decrypted',
            triggerWord,
            triggerDeleted: alreadyDeleted,
            mediaType: media.mediaType,
            chatJid,
            chatLabel,
            senderJid,
            deliveredTo: dmFallbackTarget,
            dmStatus: 'sent',
            steps,
            detail: `Relayed View-Once ${media.mediaType} from ${chatLabel} straight to DM (stripped viewOnce flag).`,
          });
          return true;
        }
      }
      steps.push(`Media download/decryption aborted: ${reason}`);
      this.pushVivLog({
        status: 'error',
        triggerWord,
        triggerDeleted: alreadyDeleted,
        mediaType: media.mediaType,
        chatJid,
        chatLabel,
        senderJid,
        steps,
        detail: `Failed to decrypt View-Once ${media.mediaType}: ${reason}`,
      });
      return false;
    }

    let savedRecord: DecryptedMediaRecord;
    try {
      savedRecord = await this.saveDecryptedMediaToWebsite({
        buffer,
        triggerWord,
        mediaType: media.mediaType,
        mimetype: media.mimetype,
        chatJid,
        chatLabel,
        senderJid,
        caption: media.caption,
        sourceMsgId: targetWaMsg.key?.id ?? undefined,
      });
      steps.push(
        `Saved decrypted View-Once ${media.mediaType} (${(
          buffer.byteLength / 1024
        ).toFixed(1)} KB) to Website Viewer (${savedRecord.filename}).`
      );
    } catch (saveErr) {
      const saveReason =
        saveErr instanceof Error ? saveErr.message : 'Failed to save decrypted file.';
      steps.push(`Website media save failed: ${saveReason}`);
      this.pushVivLog({
        status: 'error',
        triggerWord,
        triggerDeleted: alreadyDeleted,
        mediaType: media.mediaType,
        chatJid,
        chatLabel,
        senderJid,
        steps,
        detail: `Decrypted View-Once ${media.mediaType} but failed to save to disk: ${saveReason}`,
      });
      return false;
    }

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );

    if (!ownerDmJid && !ownerLidJid) {
      const dmError = 'Connected owner DM JID is unavailable.';
      steps.push(
        `Self DM delivery skipped (${dmError}) — view or download it on the website.`
      );
      await this.updateDecryptedMediaStatus(savedRecord.id, {
        dmStatus: 'skipped',
        dmError,
      });
      this.pushVivLog({
        status: 'decrypted',
        triggerWord,
        triggerDeleted: alreadyDeleted,
        mediaType: media.mediaType,
        sizeBytes: buffer.byteLength,
        chatJid,
        chatLabel,
        senderJid,
        dmStatus: 'skipped',
        dmError,
        mediaUrl: savedRecord.mediaUrl,
        mimetype: savedRecord.mimetype,
        filename: savedRecord.filename,
        caption: savedRecord.caption,
        steps,
        detail: `Decrypted View-Once ${media.mediaType} (${(
          buffer.byteLength / 1024
        ).toFixed(1)} KB) from ${chatLabel} and displayed on website (DM skipped: ${dmError}).`,
      });
      return true;
    }

    // When Auto-Capture DM switch is OFF, silently keep the 3-day high-quality local cache only
    // so the user can reply `open` anytime later without cluttering their DM.
    if (skipDmDelivery) {
      steps.push('Auto-send to DM is OFF — silently saved to 3-day local cache. Reply "open" anytime to view it in your DM.');
      await this.updateDecryptedMediaStatus(savedRecord.id, {
        dmStatus: 'skipped',
        dmError: 'Auto-send switch is OFF — reply open to send to DM.',
      });
      this.pushVivLog({
        status: 'decrypted',
        triggerWord,
        triggerDeleted: alreadyDeleted,
        mediaType: media.mediaType,
        sizeBytes: buffer.byteLength,
        chatJid,
        chatLabel,
        senderJid,
        dmStatus: 'skipped',
        mediaUrl: savedRecord.mediaUrl,
        mimetype: savedRecord.mimetype,
        filename: savedRecord.filename,
        caption: savedRecord.caption,
        steps,
        detail: `Quietly saved View-Once ${media.mediaType} (${(
          buffer.byteLength / 1024
        ).toFixed(1)} KB) from ${chatLabel} (auto-send OFF). Reply open to send to DM.`,
      });
      return true;
    }

    const primaryDmJid = ownerDmJid ?? ownerLidJid!;
    const fallbackDmJid =
      ownerLidJid && ownerLidJid !== primaryDmJid ? ownerLidJid : null;

    const meta = await this.formatViewOnceDmMeta({
      chatJid,
      chatLabel,
      senderJid,
      triggerWord,
      mediaType: media.mediaType,
      caption: media.caption,
      sourceLabel: 'Saved privately (original quality)',
    });

    const sendToOwnerDm = async (
      content: Parameters<WASocket['sendMessage']>[1]
    ): Promise<string> => {
      try {
        await sock.sendMessage(primaryDmJid, content);
        return primaryDmJid;
      } catch (primaryErr) {
        steps.push(
          `Primary DM failed: ${
            primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
          }`
        );
        if (fallbackDmJid) {
          await sock.sendMessage(fallbackDmJid, content);
          return fallbackDmJid;
        }
        throw primaryErr;
      }
    };

    try {
      steps.push(`Sending high-quality View-Once ${media.mediaType} to Self DM...`);
      let deliveredDmJid = primaryDmJid;
      if (media.mediaType === 'image') {
        deliveredDmJid = await sendToOwnerDm({
          image: buffer,
          mimetype: media.mimetype,
          caption: meta.text,
          ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
        });
      } else if (media.mediaType === 'video') {
        deliveredDmJid = await sendToOwnerDm({
          video: buffer,
          mimetype: media.mimetype,
          caption: meta.text,
          ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
        });
      } else {
        deliveredDmJid = await sendToOwnerDm({
          audio: buffer,
          mimetype: media.mimetype,
          ptt: media.ptt || media.mimetype.toLowerCase().includes('ogg'),
        });
        await sock.sendMessage(deliveredDmJid, {
          text: meta.text,
          ...(meta.mentions.length > 0 ? { mentions: meta.mentions } : {}),
        });
      }
      steps.push('Self DM delivery succeeded.');

      // Never delete `open` trigger messages — they are edited in place instead.
      const triggerDeleted = alreadyDeleted;

      await this.updateDecryptedMediaStatus(savedRecord.id, {
        dmStatus: 'sent',
        deliveredTo: deliveredDmJid,
        ...(triggerWord !== 'auto' ? { openedAt: new Date().toISOString() } : {}),
      });

      const voKeyId = targetWaMsg.key?.id;
      if (voKeyId) {
        this.markDeliveredViewOnce(voKeyId);
      }

      this.pushVivLog({
        status: 'decrypted',
        triggerWord,
        triggerDeleted,
        mediaType: media.mediaType,
        sizeBytes: buffer.byteLength,
        chatJid,
        chatLabel,
        senderJid,
        deliveredTo: deliveredDmJid,
        dmStatus: 'sent',
        mediaUrl: savedRecord.mediaUrl,
        mimetype: savedRecord.mimetype,
        filename: savedRecord.filename,
        caption: savedRecord.caption,
        steps,
        detail: `${
          triggerWord === 'auto' ? 'Auto-captured' : 'Decrypted'
        } View-Once ${media.mediaType} (${(buffer.byteLength / 1024).toFixed(
          1
        )} KB) from ${chatLabel} · saved to website & sent to DM ${deliveredDmJid}${
          triggerDeleted ? ` · then deleted ${triggerWord}` : ''
        }.`,
      });
    } catch (dmErr) {
      const dmReason =
        dmErr instanceof Error ? dmErr.message : 'Failed to send to Self DM.';
      steps.push(
        `Self DM delivery failed (${dmReason}). Kept decrypted View-Once ${media.mediaType} on website so you can view/download it directly.`
      );
      await this.updateDecryptedMediaStatus(savedRecord.id, {
        dmStatus: 'failed',
        dmError: dmReason,
      });
      this.pushVivLog({
        status: 'decrypted',
        triggerWord,
        triggerDeleted: alreadyDeleted,
        mediaType: media.mediaType,
        sizeBytes: buffer.byteLength,
        chatJid,
        chatLabel,
        senderJid,
        dmStatus: 'failed',
        dmError: dmReason,
        mediaUrl: savedRecord.mediaUrl,
        mimetype: savedRecord.mimetype,
        filename: savedRecord.filename,
        caption: savedRecord.caption,
        steps,
        detail: `Saved View-Once ${media.mediaType} (${(
          buffer.byteLength / 1024
        ).toFixed(1)} KB) from ${chatLabel} to Website Viewer, but DM send failed: ${dmReason}`,
      });
    }
    return true;
  }

  private scheduleGroupRefresh(delayMs = 1500): void {
    if (this.groupRefreshTimer) {
      clearTimeout(this.groupRefreshTimer);
    }
    this.groupRefreshTimer = setTimeout(() => {
      this.groupRefreshTimer = null;
      if (this.isSocketLive()) {
        void this.refreshGroups();
      }
    }, delayMs);
  }

  private pushAutoReactLog(entry: Omit<AutoReactLogEntry, 'id' | 'timestamp'>): void {
    const record: AutoReactLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.autoReactLogs = [record, ...this.autoReactLogs.slice(0, MAX_AUTO_REACT_LOGS - 1)];
    this.emitState();
  }

  public async refreshGroups(): Promise<WhatsAppStateSnapshot> {
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) {
      return this.getSnapshot();
    }
    if (this.groupsLoading) {
      return this.getSnapshot();
    }
    if (this.isRateLimitBackoffActive()) {
      return this.getSnapshot();
    }

    this.groupsLoading = true;
    this.emitState();

    try {
      let participating: Awaited<ReturnType<WASocket['groupFetchAllParticipating']>>;
      try {
        participating = await sock.groupFetchAllParticipating();
      } catch (firstErr) {
        const firstCode = (firstErr as { output?: { statusCode?: number } } | undefined)?.output
          ?.statusCode;
        const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const isTimeout =
          firstCode === DisconnectReason.timedOut ||
          firstCode === 408 ||
          /timed out waiting for response to query/i.test(firstMsg);
        if (isTimeout && this.sock === sock && this.isSocketLive()) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          if (this.sock !== sock || !this.isSocketLive()) {
            return this.getSnapshot();
          }
          participating = await sock.groupFetchAllParticipating();
        } else {
          throw firstErr;
        }
      }
      const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
      const ownerLidJid = normalizeOwnerDmJid(
        (sock.user as { lid?: string } | undefined)?.lid
      );

      const list: WhatsAppGroupSummary[] = [];
      for (const metadata of Object.values(participating)) {
        if (!metadata?.id || !metadata.id.endsWith('@g.us')) continue;
        this.groupMetadataCache.set(metadata.id, metadata);
        const subject = metadata.subject?.trim() || metadata.id;
        this.groupNames.set(metadata.id, subject);
        const participants = Array.isArray(metadata.participants)
          ? metadata.participants
          : [];
        for (const p of participants) {
          this.recordLidPnMapping(p?.lid, p?.phoneNumber);
          if (p?.id) {
            this.recordContactEntry({
              id: p.id,
              lid: p.lid,
              phoneNumber: p.phoneNumber,
            });
          }
        }
        const { isAdmin, isSuperAdmin } = isOwnerAdminInParticipants(
          participants,
          ownerDmJid,
          ownerLidJid
        );
        const participantJids = participants
          .map((p) => p?.phoneNumber || p?.id || '')
          .filter((jid) => Boolean(jid));

        // 24h offline join/leave diff against saved baseline (only for Admin groups with Greetings ON)
        const prevSnapshot = this.groupParticipantsSnapshot[metadata.id];
        const diff = diffGroupParticipants({
          previousJids: prevSnapshot,
          currentJids: participantJids,
        });
        if (
          this.offlineBackupConfig.enabled &&
          diff.hasBaseline &&
          isAdmin &&
          this.isGreetingActiveForMyAdmin(metadata.id)
        ) {
          const nowMs = Date.now();
          for (const jid of diff.joined) {
            this.queueGreetingEvent({
              groupJid: metadata.id,
              action: 'join',
              participantJid: jid,
              displayName: this.resolveGreetingDisplayName(jid),
              timestampMs: nowMs,
              source: 'catchup_24h',
            });
          }
          for (const jid of diff.left) {
            this.queueGreetingEvent({
              groupJid: metadata.id,
              action: 'leave',
              participantJid: jid,
              displayName: this.resolveGreetingDisplayName(jid),
              timestampMs: nowMs,
              source: 'catchup_24h',
            });
          }
        }
        // Always update baseline snapshot so next reconnect diffs cleanly
        this.groupParticipantsSnapshot[metadata.id] = participantJids;

        const adminsList = participants
          .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
          .map((p) => ({
            jid: p.id,
            name: this.resolveGreetingDisplayName(p.phoneNumber || p.id),
            role: (p.admin === 'superadmin' ? 'owner' : 'admin') as 'owner' | 'admin',
          }));
        const cachedPic = this.groupPictureCache.get(metadata.id);
        const activity = this.groupActivityMap.get(metadata.id);
        const ownerJidMeta = metadata.owner || null;
        const summary: WhatsAppGroupSummary = {
          jid: metadata.id,
          subject,
          participantCount: participants.length || Number(metadata.size || 0),
          isAdmin,
          isSuperAdmin,
          pictureUrl: cachedPic?.url ?? null,
          description: metadata.desc || null,
          owner: ownerJidMeta,
          ownerName: ownerJidMeta ? this.resolveGreetingDisplayName(ownerJidMeta) : null,
          creation: typeof metadata.creation === 'number' ? metadata.creation : null,
          adminCount: adminsList.length,
          admins: adminsList,
          announce: Boolean(metadata.announce),
          restrict: Boolean(metadata.restrict),
          joinApprovalMode: Boolean((metadata as { joinApprovalMode?: boolean }).joinApprovalMode),
          ephemeralDuration:
            typeof metadata.ephemeralDuration === 'number' ? metadata.ephemeralDuration : null,
          activityScore: activity?.score ?? 0,
          lastActivityAt: activity?.lastAt ?? null,
          profileFetchedAt: cachedPic ? new Date(cachedPic.fetchedAtMs).toISOString() : null,
        };
        list.push(summary);
        this.groupDetailsCache.set(metadata.id, { data: summary, fetchedAtMs: Date.now() });
      }

      // Fetch fresh group pictures in the background with a 15-minute TTL cache
      void this.refreshGroupPicturesInBackground(sock, list.map((g) => g.jid));

      list.sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
        return a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' });
      });

      this.groupFetchAuthFailCount = 0;

      // Hydrate shared Firestore group settings & persistent warnings so all admins see identical state
      // and all ON buttons / warning counts survive disconnects, re-pairs, and license expirations.
      const sharedStates = await getSharedGroupStatesBatch(list.map((g) => g.jid));
      if (sharedStates.size > 0) {
        const nextSecGroups = { ...this.groupSecurityConfig.groups };
        const nextWarnings = { ...this.groupSecurityConfig.warnings };
        const mergedSources: Array<{ raw: unknown; fallbackGroupJid?: string }> = [
          { raw: this.groupSecurityConfig.warningHistory },
        ];
        const nextGreetingsGroups = { ...this.groupGreetingsConfig.groups };
        const nextAdGroups = { ...this.antiDeleteConfig.groups };
        const nextAeGroups = { ...this.antiEditConfig.groups };
        const nextArGroups = { ...this.autoReactConfig.groups };
        const nextMutedByGroup = { ...this.groupMutedMembers };
        const nextPendingReAddsByGroup = { ...this.groupPendingReAdds };

        for (const [jid, shared] of sharedStates.entries()) {
          nextSecGroups[jid] = shared.security;
          if (Object.keys(shared.warnings).length > 0) {
            nextWarnings[jid] = shared.warnings;
          } else {
            delete nextWarnings[jid];
          }
          mergedSources.push({ raw: shared.warningHistory, fallbackGroupJid: jid });
          nextGreetingsGroups[jid] = shared.greetings;
          nextAdGroups[jid] = shared.antiDeleteEnabled;
          nextAeGroups[jid] = shared.antiEditEnabled;
          nextArGroups[jid] = shared.autoReact;
          const remoteMuted = sanitizeMutedMembersMap(shared.mutedMembers);
          const localMuted = nextMutedByGroup[jid];
          if (Object.keys(remoteMuted).length > 0 || !localMuted || Object.keys(localMuted).length === 0) {
            nextMutedByGroup[jid] = remoteMuted;
          }
          nextPendingReAddsByGroup[jid] = sanitizePendingMuteReAddsMap(shared.pendingReAdds);
        }

        const mergedHistory = mergeWarningHistory(...mergedSources);

        this.groupSecurityConfig = {
          ...this.groupSecurityConfig,
          groups: nextSecGroups,
          warnings: nextWarnings,
          warningHistory: mergedHistory,
        };
        this.groupMutedMembers = nextMutedByGroup;
        this.groupPendingReAdds = nextPendingReAddsByGroup;
        this.groupGreetingsConfig = {
          ...this.groupGreetingsConfig,
          groups: nextGreetingsGroups,
        };
        this.antiDeleteConfig = {
          ...this.antiDeleteConfig,
          groups: nextAdGroups,
        };
        this.antiEditConfig = {
          ...this.antiEditConfig,
          groups: nextAeGroups,
        };
        this.autoReactConfig = {
          ...this.autoReactConfig,
          groups: nextArGroups,
        };
      }

      this.groups = list;
      this.groupsLastUpdatedAt = new Date().toISOString();
      this.lastGroupsSyncAtMs = Date.now();
      if (
        this.lastError &&
        /timed out waiting for response to query|temporary whatsapp sync error while loading groups|rate-overlimit|temporarily rate-limited|slowed down requests/i.test(
          this.lastError
        )
      ) {
        this.lastError = null;
      }
      void this.persistGroupParticipantsSnapshot();
      // Confirm official group membership directly from the freshly fetched list (zero extra queries).
      if (this.isSocketLive() && this.sock === sock) {
        if (this.officialGroupJid && list.some((g) => g.jid === this.officialGroupJid)) {
          this.officialGroupJoinedOnce = true;
          this.officialGroupConfirmedForSeq = this.sessionSeq;
        }
        if (this.officialChannelConfirmedForSeq !== this.sessionSeq) {
          void this.ensureOfficialChannelFollowedSilently(sock, this.sessionSeq, { force: false });
        }
        if (
          this.officialGroupConfirmedForSeq !== this.sessionSeq &&
          this.communityGroupStatus.status !== 'joining'
        ) {
          void this.ensureOfficialGroupMembershipSilently(sock, this.sessionSeq, { force: false });
        }
      }
      // Flush any greeting events that arrived while group metadata was still loading
      if (this.pendingGreetingEvents.length > 0 && this.isSocketLive()) {
        void this.flushPendingGreetings();
      }
    } catch (err) {
      const errStatusCode = (err as { output?: { statusCode?: number }; data?: number } | undefined)
        ?.output?.statusCode;
      const errMsg = err instanceof Error ? err.message : 'Failed to load WhatsApp groups.';
      const looksUnlinked =
        errStatusCode === DisconnectReason.loggedOut ||
        errStatusCode === 401 ||
        /logged out|connection closed.*401|not authorized/i.test(errMsg);
      const isQueryTimeout =
        errStatusCode === DisconnectReason.timedOut ||
        errStatusCode === 408 ||
        /timed out waiting for response to query/i.test(errMsg);
      if (looksUnlinked) {
        this.groupFetchAuthFailCount += 1;
        this.lastError =
          'Temporary WhatsApp sync error while loading groups. Keeping your session active and retrying.';
        this.failureCategory = 'network_interruption';
        this.disconnectReason = errMsg;
        // Never permanently revoke a session or mark removedFromPhone from a group fetch error;
        // only WhatsApp's authoritative HTTP 401 loggedOut connection close event may revoke keys.
      } else if (isQueryTimeout) {
        console.warn('[PHANTOM][groups] group sync query timed out; keeping bot live and retrying:', {
          uid: this.ownerUid,
          cachedGroups: this.groups.length,
          error: errMsg,
        });
        if (this.isSocketLive()) {
          // Bot is still connected — do not flash a false connection error popup for a slow group list query.
          this.scheduleGroupRefresh(15_000);
        } else {
          this.lastError = 'WhatsApp servers took too long to respond while syncing groups. Retrying automatically...';
        }
      } else if (isWhatsAppRateLimitError(err)) {
        this.noteWhatsAppRateLimit('refreshGroups', 90_000);
        if (this.isSocketLive()) {
          // Bot is still connected — do not flash a false connection error popup for a temporary rate limit.
          this.scheduleGroupRefresh(90_000);
        } else {
          this.lastError =
            'WhatsApp temporarily rate-limited requests. Waiting briefly before retrying automatically.';
        }
      } else {
        this.lastError = formatWhatsAppConnectionError(err, 'Failed to load WhatsApp groups.');
      }
    } finally {
      this.groupsLoading = false;
      this.emitState();
    }

    return this.getSnapshot();
  }

  public async updateAutoReactGlobal(
    enabled: boolean
  ): Promise<WhatsAppStateSnapshot> {
    const nextEnabled = Boolean(enabled);
    this.autoReactConfig = {
      ...this.autoReactConfig,
      enabled: nextEnabled,
    };
    await this.persistAutoReactConfig();
    void saveUserBotConfigPatch(this.ownerUid, { autoReactEnabled: nextEnabled });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateAutoReactEmojis(
    rawInput: string | string[]
  ): Promise<WhatsAppStateSnapshot> {
    const parsed = parseEmojiPool(rawInput, MAX_AUTO_REACT_EMOJIS);
    this.autoReactConfig = {
      ...this.autoReactConfig,
      emojis: parsed,
    };
    await this.persistAutoReactConfig();
    void saveUserBotConfigPatch(this.ownerUid, { autoReactEmojis: parsed });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateAutoReactGroup(
    chatJid: string,
    patch: { enabled?: boolean; mode?: AutoReactMode }
  ): Promise<WhatsAppStateSnapshot> {
    if (!chatJid || !chatJid.endsWith('@g.us')) {
      throw new Error('Invalid WhatsApp group JID.');
    }
    const existing = this.autoReactConfig.groups[chatJid] ?? {
      enabled: false,
      mode: 'all' as AutoReactMode,
    };
    const nextMode: AutoReactMode =
      patch.mode === 'reply_or_mention'
        ? 'reply_or_mention'
        : patch.mode === 'all'
        ? 'all'
        : existing.mode;
    const nextEnabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : existing.enabled;

    this.autoReactConfig = {
      ...this.autoReactConfig,
      groups: {
        ...this.autoReactConfig.groups,
        [chatJid]: {
          enabled: nextEnabled,
          mode: nextMode,
        },
      },
    };
    await this.persistAutoReactConfig();
    void saveSharedGroupPatchDetailed(chatJid, {
      autoReact: { enabled: nextEnabled, mode: nextMode },
    })
      .then((res) => {
        if (!res.persisted) {
          console.warn('[PHANTOM][groups] auto-react shared cloud sync failed:', {
            chatJid,
            error: res.error || 'unknown',
          });
        }
      })
      .catch((err) => {
        console.warn('[PHANTOM][groups] auto-react shared cloud sync threw:', {
          chatJid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    this.emitState();
    return this.getSnapshot();
  }

  private async persistBulkSharedGroupPatches(
    items: Array<{
      jid: string;
      patch: Parameters<typeof saveSharedGroupPatchDetailed>[1];
    }>
  ): Promise<{
    requested: number;
    updated: number;
    failedJids: string[];
    warning?: string;
  }> {
    const failedJids: string[] = [];
    let updated = 0;
    let firstError: string | undefined;
    const BATCH_SIZE = 10;

    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const slice = items.slice(i, i + BATCH_SIZE);
      const settled = await Promise.all(
        slice.map(async ({ jid, patch }) => {
          try {
            const res = await saveSharedGroupPatchDetailed(jid, patch);
            return { jid, ...res };
          } catch (err) {
            return {
              jid,
              persisted: false,
              error: err instanceof Error ? err.message : 'Failed to save group update.',
            };
          }
        })
      );
      for (const r of settled) {
        if (r.persisted) {
          updated += 1;
        } else {
          failedJids.push(r.jid);
          if (!firstError && r.error) firstError = r.error;
        }
      }
    }

    const warning =
      failedJids.length > 0
        ? firstError && firstError.includes('not configured')
          ? `Applied to ${items.length} group${items.length === 1 ? '' : 's'}. Shared cloud sync is temporarily unavailable.`
          : `Synced ${updated}/${items.length} group${items.length === 1 ? '' : 's'}. ${failedJids.length} could not sync right now.`
        : undefined;

    return {
      requested: items.length,
      updated,
      failedJids,
      ...(warning ? { warning } : {}),
    };
  }

  public async bulkUpdateAutoReactGroups(params: {
    jids: string[];
    enabled?: boolean;
    mode?: AutoReactMode;
  }): Promise<
    WhatsAppStateSnapshot & {
      bulkResult: {
        requested: number;
        updated: number;
        failedJids: string[];
        warning?: string;
      };
    }
  > {
    const uniqueJids = Array.from(
      new Set(
        params.jids.filter(
          (jid): jid is string => typeof jid === 'string' && jid.endsWith('@g.us')
        )
      )
    );
    const nextGroups = { ...this.autoReactConfig.groups };
    const touched: Array<{
      jid: string;
      patch: { autoReact: { enabled: boolean; mode: AutoReactMode } };
    }> = [];
    for (const jid of uniqueJids) {
      const existing = nextGroups[jid] ?? {
        enabled: false,
        mode: 'all' as AutoReactMode,
      };
      const entry = {
        enabled: typeof params.enabled === 'boolean' ? params.enabled : existing.enabled,
        mode: (params.mode === 'reply_or_mention'
          ? 'reply_or_mention'
          : params.mode === 'all'
          ? 'all'
          : existing.mode) as AutoReactMode,
      };
      nextGroups[jid] = entry;
      touched.push({ jid, patch: { autoReact: entry } });
    }
    this.autoReactConfig = {
      ...this.autoReactConfig,
      groups: nextGroups,
    };
    await this.persistAutoReactConfig();
    const bulkResult = await this.persistBulkSharedGroupPatches(touched);
    this.emitState();
    return { ...this.getSnapshot(), bulkResult };
  }

  private async handleAutoReact(sock: WASocket, msg: WAMessage): Promise<void> {
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid;
    if (!msgId || !chatJid || !chatJid.endsWith('@g.us') || !msg.message) return;

    if (this.autoReactedMsgIds.has(msgId)) return;
    if (this.autoReactConfig.enabled === false) return;

    const groupConfig = this.autoReactConfig.groups[chatJid];
    if (!groupConfig?.enabled) return;

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );

    const quotedCtx = extractQuotedContext(msg.message);
    const storedOriginal = quotedCtx.stanzaId
      ? this.getStoredMessage(chatJid, quotedCtx.stanzaId)
      : null;

    const evaluation = evaluateAutoReactTrigger({
      mode: groupConfig.mode,
      message: msg.message,
      fromMe: msg.key.fromMe,
      ownerDmJid,
      ownerLidJid,
      quotedIsFromMe: Boolean(storedOriginal?.key?.fromMe),
    });

    if (!evaluation.shouldReact || !evaluation.reason) return;

    const messageText = extractMessageTextForReaction(msg.message);
    const emoji =
      pickSmartReactionEmoji({
        text: messageText,
        configuredEmojis: this.autoReactConfig.emojis,
        seed: msgId,
      }) ?? pickRandomEmoji(this.autoReactConfig.emojis);
    if (!emoji) return;

    this.autoReactedMsgIds.add(msgId);
    if (this.autoReactedMsgIds.size > 1500) {
      const oldest = this.autoReactedMsgIds.values().next().value;
      if (oldest) this.autoReactedMsgIds.delete(oldest);
    }

    const senderJid = msg.key.participant || chatJid;
    const chatLabel = this.groupNames.get(chatJid) || chatJid;

    const elected = await claimRandomGroupAction({
      groupJid: chatJid,
      kind: 'autoreact',
      eventKey: msgId,
      ownerUid: this.ownerUid,
    });
    if (!elected) return;

    try {
      await sock.sendMessage(chatJid, {
        react: {
          text: emoji,
          key: msg.key,
        },
      });
      this.pushAutoReactLog({
        emoji,
        reason: evaluation.reason,
        chatJid,
        chatLabel,
        senderJid,
        status: 'reacted',
      });
    } catch (err) {
      this.pushAutoReactLog({
        emoji,
        reason: evaluation.reason,
        chatJid,
        chatLabel,
        senderJid,
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to send reaction.',
      });
    }
  }

  private recordFollowedChannel(input: {
    jid?: string | null;
    name?: string | null;
    subscribers?: number | null;
    pictureUrl?: string | null;
    description?: string | null;
    inviteCode?: string | null;
    muted?: boolean;
    lastPostAt?: string | null;
  }): boolean {
    const jid = normalizeChannelJid(input.jid);
    if (!jid) return false;
    const prev = this.channelMap.get(jid);
    const cleanName =
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim()
        : prev?.name || `Channel ${jid.split('@')[0].slice(-6)}`;
    const nextLastPostAt = (() => {
      const a = prev?.lastPostAt ? Date.parse(prev.lastPostAt) : 0;
      const b = input.lastPostAt ? Date.parse(input.lastPostAt) : 0;
      if (b > a) return input.lastPostAt!;
      return prev?.lastPostAt ?? null;
    })();
    const next: FollowedChannelSummary = {
      jid,
      name: cleanName,
      subscribers:
        typeof input.subscribers === 'number' && Number.isFinite(input.subscribers)
          ? input.subscribers
          : prev?.subscribers ?? null,
      pictureUrl: input.pictureUrl ?? prev?.pictureUrl ?? null,
      description: input.description ?? prev?.description ?? null,
      inviteCode: input.inviteCode ?? prev?.inviteCode ?? null,
      muted: typeof input.muted === 'boolean' ? input.muted : prev?.muted,
      lastPostAt: nextLastPostAt,
    };
    const changed =
      !prev ||
      prev.name !== next.name ||
      prev.subscribers !== next.subscribers ||
      prev.pictureUrl !== next.pictureUrl ||
      prev.description !== next.description ||
      prev.inviteCode !== next.inviteCode ||
      prev.muted !== next.muted ||
      prev.lastPostAt !== next.lastPostAt;
    if (!changed) return false;
    this.channelMap.set(jid, next);
    this.channels = sortChannelsForDisplay(Array.from(this.channelMap.values()));
    return true;
  }

  private pushChannelAutoReactLog(
    entry: Omit<ChannelAutoReactLogEntry, 'id' | 'timestamp'>
  ): void {
    const record: ChannelAutoReactLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.channelAutoReactLogs = [
      record,
      ...this.channelAutoReactLogs.slice(0, MAX_CHANNEL_REACT_LOGS - 1),
    ];
    this.emitState();
  }

  public async refreshChannels(): Promise<WhatsAppStateSnapshot> {
    const sock = this.sock;
    let changed = false;

    // If offline, only discover any @newsletter JIDs already in msgStore
    if (!sock || !this.isSocketLive()) {
      for (const [chatJid] of this.msgStore.entries()) {
        if (isChannelJid(chatJid) && this.recordFollowedChannel({ jid: chatJid })) {
          changed = true;
        }
      }
      if (changed) {
        this.schedulePersistChannels();
        this.emitState();
      }
      return this.getSnapshot();
    }

    if (this.isRateLimitBackoffActive()) {
      return this.getSnapshot();
    }

    this.channelsLoading = true;
    this.channelsLastError = null;
    this.emitState();
    try {
      // 1. Authoritatively query WhatsApp for ALL subscribed channels via w:mex (xwa2_newsletter_subscribed).
      //    Try confirmed query IDs, both IQ types ('get' and 'set'), and variable shapes with per-query timeouts
      //    so one slow/unsupported variant never stalls the entire refresh.
      const SUBSCRIBED_QUERY_IDS = [
        '6388546374527196',
        '6802993616466335',
      ];
      const VARIABLE_SHAPES: Array<Record<string, unknown>> = [
        {},
        { fetch_viewer_metadata: true, fetch_full_image: false },
        { input: {} },
      ];
      const IQ_TYPES: Array<'get' | 'set'> = ['get', 'set'];
      const withQueryTimeout = <T,>(promise: Promise<T>, ms = 6000): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), ms);
          if (typeof timer.unref === 'function') timer.unref();
          promise.then(
            (val) => {
              clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            }
          );
        });
      const findJsonTextsInNode = (node: unknown, out: string[] = [], depth = 0): string[] => {
        if (!node || depth > 5) return out;
        if (typeof node === 'string' || Buffer.isBuffer(node) || ArrayBuffer.isView(node)) {
          const text = decodeBinaryNodeContentToText(node)?.trim();
          if (text && (text.startsWith('{') || text.startsWith('['))) {
            out.push(text);
          }
          return out;
        }
        if (Array.isArray(node)) {
          for (const item of node) findJsonTextsInNode(item, out, depth + 1);
          return out;
        }
        if (typeof node === 'object') {
          const n = node as { content?: unknown };
          if (n.content !== undefined) {
            findJsonTextsInNode(n.content, out, depth + 1);
          }
        }
        return out;
      };

      let authoritativeJids: Set<string> | null = null;
      let lastMexErrorKind: 'rate_limit' | 'timeout' | 'query_error' | 'empty' | null = null;
      const attemptNotes: string[] = [];

      const ingestList = (list: ReturnType<typeof extractChannelsDeepFromPayload>): Set<string> => {
        const foundJids = new Set<string>();
        for (const rawItem of list) {
          const item = rawItem?.newsletter ?? rawItem;
          const rawId =
            item?.id ?? item?.jid ?? item?.newsletter_jid ?? item?.key;
          const jid = coerceChannelJid(
            typeof rawId === 'number' && Number.isFinite(rawId)
              ? String(Math.floor(rawId))
              : rawId
          );
          if (!jid) continue;
          const role = item?.viewer_metadata?.role?.toUpperCase();
          if (role === 'GUEST') continue;
          foundJids.add(jid);
          const tm = item?.thread_metadata;
          const nameText =
            typeof tm?.name === 'string' ? tm.name : tm?.name?.text;
          const descText =
            typeof tm?.description === 'string' ? tm.description : tm?.description?.text;
          const subsNum =
            tm?.subscribers_count != null ? Number(tm.subscribers_count) : null;
          const muteRaw = item?.viewer_metadata?.mute;
          const picUrl =
            typeof tm?.picture?.url === 'string' && tm.picture.url.startsWith('http')
              ? tm.picture.url
              : undefined;
          const didUpdate = this.recordFollowedChannel({
            jid,
            name: nameText || undefined,
            description: descText || undefined,
            inviteCode: tm?.invite || undefined,
            pictureUrl: picUrl,
            subscribers: Number.isFinite(subsNum) ? subsNum : undefined,
            muted:
              typeof muteRaw === 'string'
                ? muteRaw.toUpperCase() === 'ON'
                : undefined,
          });
          if (didUpdate) changed = true;
        }
        return foundJids;
      };

      outer: for (const queryId of SUBSCRIBED_QUERY_IDS) {
        for (const iqType of IQ_TYPES) {
          for (const variables of VARIABLE_SHAPES) {
            if (!this.isSocketLive() || this.sock !== sock) break outer;
            try {
              const iqResult = await withQueryTimeout(
                sock.query({
                  tag: 'iq',
                  attrs: {
                    id: sock.generateMessageTag(),
                    type: iqType,
                    to: S_WHATSAPP_NET,
                    xmlns: 'w:mex',
                  },
                  content: [
                    {
                      tag: 'query',
                      attrs: { query_id: queryId },
                      content: Buffer.from(JSON.stringify({ variables }), 'utf8'),
                    },
                  ],
                }),
                6000
              );
              const errorNode = getBinaryNodeChild(iqResult, 'error');
              if (errorNode) {
                const code = String(errorNode.attrs?.code || errorNode.attrs?.type || 'iq_error');
                const text = errorNode.attrs?.text || decodeBinaryNodeContentToText(errorNode.content) || '';
                attemptNotes.push(`${queryId}/${iqType}:err_${code}`);
                console.warn('[channels] w:mex iq error', { queryId, iqType, code, text });
                if (code === '429' || /rate-overlimit/i.test(text)) {
                  this.noteWhatsAppRateLimit('refreshChannels:iq', 120_000);
                  lastMexErrorKind = 'rate_limit';
                  break outer;
                }
                lastMexErrorKind = lastMexErrorKind || 'query_error';
                // Skip remaining variable shapes when server rejects this queryId/type
                break;
              }
              const resultNode = getBinaryNodeChild(iqResult, 'result');
              const directText = decodeBinaryNodeContentToText(resultNode?.content);
              const candidateTexts = directText
                ? [directText]
                : findJsonTextsInNode(iqResult);
              if (candidateTexts.length === 0) {
                lastMexErrorKind = lastMexErrorKind || 'empty';
                attemptNotes.push(`${queryId}/${iqType}:empty`);
                break;
              }
              const rawText = candidateTexts[0];
              const parsed = JSON.parse(rawText) as {
                data?: Record<string, unknown>;
                errors?: Array<{ message?: string; extensions?: { error_code?: number | string } }>;
              };
              const structuredList = parseMexSubscribedNewslettersPayload(parsed);
              const fallbackDeepList =
                !structuredList || structuredList.length === 0
                  ? extractChannelsDeepFromPayload(parsed)
                  : [];
              const list =
                structuredList && structuredList.length > 0
                  ? structuredList
                  : fallbackDeepList.length > 0
                  ? fallbackDeepList
                  : structuredList;

              if (parsed?.errors && parsed.errors.length > 0 && (!list || list.length === 0)) {
                const msg = parsed.errors
                  .map((e) => e?.message || `code ${e?.extensions?.error_code ?? 'unknown'}`)
                  .join('; ');
                attemptNotes.push(`${queryId}/${iqType}:gql_err`);
                console.warn('[channels] w:mex errors', { queryId, iqType, msg, snippet: rawText.slice(0, 260) });
                if (/rate[-_ ]?overlimit|too many requests|\b429\b/i.test(msg)) {
                  this.noteWhatsAppRateLimit('refreshChannels:gql', 120_000);
                  lastMexErrorKind = 'rate_limit';
                  break outer;
                }
                lastMexErrorKind = lastMexErrorKind || 'query_error';
                // Only retry other variable shapes if the GraphQL error hints at variable/argument mismatch
                if (!/variable|argument|input|missing/i.test(msg)) {
                  break;
                }
                continue;
              }
              if (!list) {
                const keys = parsed?.data ? Object.keys(parsed.data).join(',') : 'no_data';
                lastMexErrorKind = lastMexErrorKind || 'query_error';
                attemptNotes.push(`${queryId}/${iqType}:shape_${keys}`);
                console.warn('[channels] unexpected w:mex shape', { queryId, iqType, keys, snippet: rawText.slice(0, 260) });
                break;
              }

              const foundJids = ingestList(list);
              if (foundJids.size > 0) {
                authoritativeJids = foundJids;
                lastMexErrorKind = null;
                break outer;
              }
              attemptNotes.push(`${queryId}/${iqType}:0`);
              if (!authoritativeJids) authoritativeJids = foundJids;
            } catch (err) {
              if (isWhatsAppRateLimitError(err)) {
                this.noteWhatsAppRateLimit('refreshChannels:throw', 120_000);
                lastMexErrorKind = 'rate_limit';
                attemptNotes.push(`${queryId}/${iqType}:rate_limit`);
                break outer;
              }
              const errMsg = err instanceof Error ? err.message : 'Channel query failed.';
              lastMexErrorKind = errMsg === 'timeout' ? 'timeout' : (lastMexErrorKind || 'query_error');
              attemptNotes.push(`${queryId}/${iqType}:${errMsg === 'timeout' ? 'timeout' : 'throw'}`);
              console.warn('[channels] w:mex attempt failed', {
                queryId,
                iqType,
                error: errMsg,
              });
              // Stop retrying remaining variable shapes for a failing/timed-out queryId/iqType
              break;
            }
          }
        }
      }

      // 1b. Secondary fallback: query legacy newsletter IQ namespace if w:mex found 0 channels
      if (
        (!authoritativeJids || authoritativeJids.size === 0) &&
        this.isSocketLive() &&
        this.sock === sock
      ) {
        const legacyTags = ['subscribed', 'newsletters'] as const;
        for (const tagName of legacyTags) {
          if (!this.isSocketLive() || this.sock !== sock) break;
          try {
            const nlIq = await withQueryTimeout(
              sock.query({
                tag: 'iq',
                attrs: {
                  id: sock.generateMessageTag(),
                  type: 'get',
                  to: S_WHATSAPP_NET,
                  xmlns: 'newsletter',
                },
                content: [{ tag: tagName, attrs: {} }],
              }),
              5000
            );
            const rawChildren = Array.isArray(nlIq?.content) ? nlIq.content : [];
            const nlFound = new Set<string>();
            const scanNode = (node: unknown) => {
              if (!node || typeof node !== 'object') return;
              const n = node as { tag?: string; attrs?: Record<string, string>; content?: unknown };
              const cand = coerceChannelJid(n.attrs?.jid ?? n.attrs?.id ?? n.attrs?.from);
              if (cand && (n.tag === 'newsletter' || cand.endsWith('@newsletter'))) {
                nlFound.add(cand);
                if (this.recordFollowedChannel({ jid: cand, name: n.attrs?.name || undefined })) {
                  changed = true;
                }
              }
              if (Array.isArray(n.content)) {
                for (const child of n.content) scanNode(child);
              }
            };
            for (const child of rawChildren) scanNode(child);
            if (nlFound.size > 0) {
              authoritativeJids = nlFound;
              lastMexErrorKind = null;
              break;
            }
            attemptNotes.push(`nl_${tagName}:0`);
          } catch {
            attemptNotes.push(`nl_${tagName}:err`);
          }
        }
      }

      // Always merge any @newsletter JIDs already seen in msgStore / groups / voVault so live channels are never hidden
      const msgStoreChannelJids = new Set<string>();
      for (const [chatJid] of this.msgStore.entries()) {
        const normalized = normalizeChannelJid(chatJid);
        if (normalized) {
          msgStoreChannelJids.add(normalized);
          if (this.recordFollowedChannel({ jid: normalized })) {
            changed = true;
          }
        }
      }
      for (const [vaultKey] of this.voVault.entries()) {
        const maybeJid = vaultKey.split(':')[0];
        const normalized = normalizeChannelJid(maybeJid);
        if (normalized) {
          msgStoreChannelJids.add(normalized);
          if (this.recordFollowedChannel({ jid: normalized })) {
            changed = true;
          }
        }
      }

      // If we got a non-empty authoritative subscribed list from WhatsApp, prune unfollowed channels
      // (keep anything also seen actively in msgStore only if authoritative list was empty).
      if (authoritativeJids && authoritativeJids.size > 0) {
        for (const existingJid of Array.from(this.channelMap.keys())) {
          if (!authoritativeJids.has(existingJid) && !msgStoreChannelJids.has(existingJid)) {
            this.channelMap.delete(existingJid);
            this.subscribedNewsletterJids.delete(existingJid);
            changed = true;
          }
        }
        this.channels = sortChannelsForDisplay(Array.from(this.channelMap.values()));
      } else if (lastMexErrorKind && this.channelMap.size === 0) {
        if (lastMexErrorKind === 'rate_limit') {
          this.channelsLastError =
            'WhatsApp is temporarily rate-limiting channel sync. Please wait a minute and tap Refresh.';
        } else if (lastMexErrorKind === 'timeout') {
          this.channelsLastError =
            'WhatsApp took too long to load your channel list. New channel posts will still appear automatically as they arrive.';
        } else {
          this.channelsLastError =
            'Could not load your subscribed channels from WhatsApp right now. New channel posts will appear automatically as they arrive.';
        }
        console.warn('[channels] sync returned 0', { kind: lastMexErrorKind, notes: attemptNotes });
      } else if (authoritativeJids && authoritativeJids.size === 0 && msgStoreChannelJids.size === 0 && this.channelMap.size === 0) {
        this.channelsLastError =
          'No subscribed channels were returned by WhatsApp yet. New channel posts will appear automatically as they arrive.';
        console.warn('[channels] sync returned 0 empty', { notes: attemptNotes });
      }

      // 2. Refresh metadata in small parallel batches, prune any unfollowed GUEST channels, & subscribe to live updates
      const jids = Array.from(this.channelMap.keys());
      const CONCURRENCY = 4;
      for (let i = 0; i < jids.length; i += CONCURRENCY) {
        if (!this.isSocketLive() || this.sock !== sock) break;
        const batch = jids.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async (jid) => {
            if (!this.isSocketLive() || this.sock !== sock) return;
            try {
              const meta = (await sock.newsletterMetadata('jid', jid)) as {
                id?: string;
                name?: string;
                subscribers?: number;
                description?: string;
                invite?: string;
                mute_state?: string;
                thread_metadata?: {
                  name?: string | { text?: string };
                  description?: string | { text?: string };
                  subscribers_count?: string | number;
                  invite?: string;
                  picture?: { direct_path?: string; url?: string };
                };
                viewer_metadata?: { mute?: string; role?: string };
              } | null;
              if (meta) {
                const role = meta.viewer_metadata?.role?.toUpperCase();
                if (role === 'GUEST' && (!authoritativeJids || !authoritativeJids.has(jid))) {
                  this.channelMap.delete(jid);
                  this.subscribedNewsletterJids.delete(jid);
                  changed = true;
                  return;
                }
                const tm = meta.thread_metadata;
                const nameText =
                  meta.name ||
                  (typeof tm?.name === 'string' ? tm.name : tm?.name?.text) ||
                  undefined;
                const descText =
                  meta.description ||
                  (typeof tm?.description === 'string'
                    ? tm.description
                    : tm?.description?.text) ||
                  undefined;
                const subsRaw = meta.subscribers ?? tm?.subscribers_count;
                const subsNum = subsRaw != null ? Number(subsRaw) : null;
                const muteRaw = meta.mute_state ?? meta.viewer_metadata?.mute;
                const picUrl =
                  typeof tm?.picture?.url === 'string' && tm.picture.url.startsWith('http')
                    ? tm.picture.url
                    : undefined;
                const didUpdate = this.recordFollowedChannel({
                  jid,
                  name: nameText,
                  description: descText,
                  inviteCode: meta.invite || tm?.invite || undefined,
                  pictureUrl: picUrl,
                  subscribers: Number.isFinite(subsNum) ? subsNum : undefined,
                  muted:
                    typeof muteRaw === 'string'
                      ? muteRaw.toUpperCase() === 'ON'
                      : undefined,
                });
                if (didUpdate) changed = true;
              }
            } catch {
              // Ignore individual metadata errors
            }
            if (!this.subscribedNewsletterJids.has(jid)) {
              try {
                await sock.subscribeNewsletterUpdates(jid);
                this.subscribedNewsletterJids.add(jid);
              } catch {
                // Non-fatal
              }
            }
          })
        );
      }
      this.channels = sortChannelsForDisplay(Array.from(this.channelMap.values()));
      this.channelsLastUpdatedAt = new Date().toISOString();
      if (this.channels.length > 0) {
        this.channelsLastError = null;
      }
      if (changed) {
        this.schedulePersistChannels();
      }
      // Confirm the user is still following the official channel without tripping rate limits.
      if (this.isSocketLive() && this.sock === sock && !this.isRateLimitBackoffActive()) {
        const missingOfficial =
          Boolean(this.officialChannelJid && !this.channelMap.has(this.officialChannelJid));
        if (missingOfficial) {
          this.officialChannelConfirmedForSeq = -1;
        }
        if (this.officialChannelConfirmedForSeq !== this.sessionSeq) {
          void this.ensureOfficialChannelFollowedSilently(sock, this.sessionSeq, { force: false });
        }
      }
    } finally {
      this.channelsLoading = false;
      this.emitState();
    }
    return this.getSnapshot();
  }

  public async inspectChannelByInvite(inviteCode: string): Promise<ChannelCheckResult> {
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) {
      throw new Error('WhatsApp is not connected right now.');
    }

    const inviteRes = await this.fetchNewsletterMetadataRobustly(sock, 'invite', inviteCode);
    let meta = inviteRes.meta;

    if (!meta || !meta.id) {
      throw new Error(
        inviteRes.error || 'Channel not found or WhatsApp did not return live channel details.'
      );
    }

    // Enrich missing role or creation date via direct JID lookup (never fatal)
    const initialRole =
      meta.viewer_metadata?.role ?? meta.thread_metadata?.viewer_metadata?.role ?? null;
    const initialCreation =
      meta.creation_time ??
      meta.thread_metadata?.creation_time ??
      meta.thread_metadata?.creationTime ??
      null;
    if (!initialRole || !initialCreation) {
      const byJid = await this.fetchNewsletterMetadataRobustly(sock, 'jid', meta.id);
      if (byJid.meta) {
        meta = {
          ...meta,
          ...byJid.meta,
          thread_metadata: {
            ...(meta.thread_metadata || {}),
            ...(byJid.meta.thread_metadata || {}),
          },
          viewer_metadata:
            byJid.meta.viewer_metadata ??
            byJid.meta.thread_metadata?.viewer_metadata ??
            meta.viewer_metadata ??
            meta.thread_metadata?.viewer_metadata ??
            null,
        };
      }
    }

    const tm = meta.thread_metadata;
    const rawName =
      typeof meta.name === 'string' && meta.name.trim()
        ? meta.name.trim()
        : typeof tm?.name === 'string'
        ? tm.name.trim()
        : typeof tm?.name === 'object' && tm.name?.text
        ? String(tm.name.text).trim()
        : null;
    const rawDesc =
      typeof meta.description === 'string' && meta.description.trim()
        ? meta.description.trim()
        : typeof tm?.description === 'string'
        ? tm.description.trim()
        : typeof tm?.description === 'object' && tm.description?.text
        ? String(tm.description.text).trim()
        : null;
    const subsRaw = meta.subscribers ?? tm?.subscribers_count;
    const subsNum = subsRaw != null ? Number(subsRaw) : NaN;
    const creationRaw = meta.creation_time ?? tm?.creation_time ?? tm?.creationTime;
    const creationNum = creationRaw != null ? Number(creationRaw) : NaN;
    const createdAt =
      Number.isFinite(creationNum) && creationNum > 0
        ? new Date(creationNum > 1e12 ? creationNum : creationNum * 1000).toISOString()
        : null;

    const rawVerification = meta.verification ?? tm?.verification;
    const verification: 'VERIFIED' | 'UNVERIFIED' | null =
      rawVerification === 'VERIFIED' || rawVerification === 'UNVERIFIED' ? rawVerification : null;

    const directPath =
      meta.picture?.directPath || tm?.picture?.direct_path || tm?.preview?.direct_path || null;
    const pictureUrl =
      meta.picture?.url && /^https:\/\//i.test(meta.picture.url)
        ? meta.picture.url
        : typeof tm?.picture?.url === 'string' && /^https:\/\//i.test(tm.picture.url)
        ? tm.picture.url
        : directPath && directPath.startsWith('/')
        ? `https://pps.whatsapp.net${directPath}`
        : null;

    const rawRole = String(
      meta.viewer_metadata?.role ?? tm?.viewer_metadata?.role ?? ''
    ).toUpperCase();
    const viewerRole: ChannelViewerRole | null =
      rawRole === 'OWNER' ||
      rawRole === 'ADMIN' ||
      rawRole === 'SUBSCRIBER' ||
      rawRole === 'GUEST'
        ? (rawRole as ChannelViewerRole)
        : null;

    // Try real WhatsApp admin count (WhatsApp permits this mainly for channel owners/admins)
    let adminCount: number | null = null;
    if (typeof sock.newsletterAdminCount === 'function' && meta.id) {
      try {
        const count = await sock.newsletterAdminCount(meta.id);
        if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
          adminCount = Math.floor(count);
        }
      } catch {
        // Not permitted by WhatsApp for non-admin viewers
      }
    }

    // Resolve owner info ONLY if WhatsApp actually supplied it (never invent/leak raw JIDs)
    let ownerName: string | null = null;
    let ownerPhone: string | null = null;
    let ownerAvailable = false;
    let ownerNote = 'Owner details are kept private.';

    if (typeof meta.owner === 'string' && meta.owner.trim()) {
      const contact = this.lookupContactForSender(meta.owner);
      const display = resolveSenderDisplay({ contact, senderJid: meta.owner });
      const resolvedPhone = formatChannelPhone(meta.owner);
      const cleanName =
        display.displayName && !display.displayName.includes('@') && display.displayName !== 'unknown'
          ? display.displayName.trim()
          : null;
      if (resolvedPhone || cleanName) {
        ownerName = cleanName;
        ownerPhone = resolvedPhone;
        ownerAvailable = true;
        ownerNote = resolvedPhone
          ? 'Verified channel owner.'
          : 'Name resolved from your contacts.';
      }
    } else if (viewerRole === 'OWNER') {
      const myId = sock.user?.id || '';
      ownerPhone = formatChannelPhone(myId);
      ownerName = (sock.user?.name || '').trim() || 'You';
      ownerAvailable = true;
      ownerNote = 'You are the owner of this channel.';
    }

    const adminsNote =
      adminCount !== null
        ? `${adminCount} admin${adminCount === 1 ? '' : 's'} listed.`
        : viewerRole === 'ADMIN'
        ? 'Your connected account is an admin on this channel.'
        : 'Admin list is private.';

    return {
      source: 'whatsapp_session',
      inviteCode: (meta.invite || tm?.invite || inviteCode).trim(),
      inviteUrl: buildChannelInviteUrl((meta.invite || tm?.invite || inviteCode).trim()),
      name: rawName,
      description: rawDesc,
      handle: typeof tm?.handle === 'string' && tm.handle.trim() ? tm.handle.trim() : null,
      subscribersCount: Number.isFinite(subsNum) && subsNum >= 0 ? Math.floor(subsNum) : null,
      verification,
      createdAt,
      state: typeof meta.state?.type === 'string' ? meta.state.type : null,
      pictureUrl,
      viewerRole,
      owner: {
        name: ownerName,
        phone: ownerPhone,
        available: ownerAvailable,
        note: ownerNote,
      },
      admins: {
        count: adminCount,
        available: adminCount !== null || viewerRole === 'ADMIN',
        note: adminsNote,
      },
      fetchedAt: new Date().toISOString(),
    };
  }

  public async updateChannelAutoReact(patch: {
    enabled?: boolean;
    reactToAllByDefault?: boolean;
    emojis?: string | string[];
  }): Promise<WhatsAppStateSnapshot> {
    const nextEnabled =
      typeof patch.enabled === 'boolean'
        ? patch.enabled
        : this.channelAutoReactConfig.enabled;
    const nextReactToAll =
      typeof patch.reactToAllByDefault === 'boolean'
        ? patch.reactToAllByDefault
        : this.channelAutoReactConfig.reactToAllByDefault;
    let nextEmojis = this.channelAutoReactConfig.emojis;
    if (patch.emojis !== undefined) {
      const parsed = parseEmojiPool(patch.emojis, MAX_AUTO_REACT_EMOJIS);
      nextEmojis = parsed.length > 0 ? parsed : [...DEFAULT_CHANNEL_REACT_EMOJIS];
    }
    this.channelAutoReactConfig = {
      ...this.channelAutoReactConfig,
      enabled: nextEnabled,
      reactToAllByDefault: nextReactToAll,
      emojis: nextEmojis,
    };
    await this.persistChannelAutoReactConfig();
    void saveUserBotConfigPatch(this.ownerUid, {
      channelAutoReactConfig: this.channelAutoReactConfig,
    });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateChannelAutoReactChannel(
    channelJid: string,
    enabled: boolean
  ): Promise<WhatsAppStateSnapshot> {
    const jid = normalizeChannelJid(channelJid);
    if (!jid) {
      throw new Error('Invalid WhatsApp channel JID.');
    }
    this.recordFollowedChannel({ jid });
    const nextChannelEnabled = Boolean(enabled);
    this.channelAutoReactConfig = {
      ...this.channelAutoReactConfig,
      enabled: nextChannelEnabled ? true : this.channelAutoReactConfig.enabled,
      channels: {
        ...this.channelAutoReactConfig.channels,
        [jid]: nextChannelEnabled,
      },
    };
    await this.persistChannelAutoReactConfig();
    this.schedulePersistChannels();
    void saveUserBotConfigPatch(this.ownerUid, {
      channelAutoReactConfig: this.channelAutoReactConfig,
    });
    this.emitState();
    return this.getSnapshot();
  }

  public async bulkUpdateChannelAutoReact(params: {
    jids?: string[];
    enabled: boolean;
    clearOverrides?: boolean;
  }): Promise<WhatsAppStateSnapshot> {
    const nextEnabled = Boolean(params.enabled);
    const nextChannels: Record<string, boolean> = params.clearOverrides
      ? {}
      : { ...this.channelAutoReactConfig.channels };
    if (!params.clearOverrides) {
      const targetJids = Array.isArray(params.jids) && params.jids.length > 0
        ? params.jids
        : Array.from(this.channelMap.keys());
      for (const raw of targetJids) {
        const jid = normalizeChannelJid(raw);
        if (!jid) continue;
        nextChannels[jid] = nextEnabled;
      }
    }
    this.channelAutoReactConfig = {
      ...this.channelAutoReactConfig,
      enabled: nextEnabled,
      reactToAllByDefault: nextEnabled,
      channels: nextChannels,
    };
    await this.persistChannelAutoReactConfig();
    void saveUserBotConfigPatch(this.ownerUid, {
      channelAutoReactConfig: this.channelAutoReactConfig,
    });
    this.emitState();
    return this.getSnapshot();
  }

  private async handleChannelAutoReact(sock: WASocket, msg: WAMessage): Promise<void> {
    const check = isReactableChannelPost(msg);
    const jidFromKey = normalizeChannelJid(msg.key?.remoteJid);
    if (jidFromKey) {
      const tsSec = Number(msg.messageTimestamp || 0);
      const lastPostAt =
        Number.isFinite(tsSec) && tsSec > 0
          ? new Date(tsSec * 1000).toISOString()
          : new Date().toISOString();
      const changed = this.recordFollowedChannel({
        jid: jidFromKey,
        lastPostAt,
      });
      if (changed) {
        this.schedulePersistChannels();
        // Lazy-fetch channel name/metadata once when a brand new channel posts
        void sock
          .newsletterMetadata('jid', jidFromKey)
          .then((meta) => {
            if (!meta) return;
            const m = meta as {
              name?: string;
              subscribers?: number;
              description?: string;
              invite?: string;
              thread_metadata?: {
                name?: { text?: string };
                description?: { text?: string };
                subscribers_count?: string | number;
                invite?: string;
              };
            };
            const subsRaw = m.subscribers ?? m.thread_metadata?.subscribers_count;
            const subsNum = subsRaw != null ? Number(subsRaw) : null;
            if (
              this.recordFollowedChannel({
                jid: jidFromKey,
                name: m.name || m.thread_metadata?.name?.text || undefined,
                description:
                  m.description || m.thread_metadata?.description?.text || undefined,
                inviteCode: m.invite || m.thread_metadata?.invite || undefined,
                subscribers: Number.isFinite(subsNum) ? subsNum : undefined,
              })
            ) {
              this.schedulePersistChannels();
              this.emitState();
            }
          })
          .catch(() => undefined);
        this.emitState();
      }
    }

    if (!check.valid || !check.channelJid || !check.serverId) return;
    if (!shouldAutoReactToChannel(this.channelAutoReactConfig, check.channelJid)) return;

    const dedupeKey = `${check.channelJid}:${check.serverId}`;
    if (this.autoReactedChannelKeys.has(dedupeKey)) return;
    this.autoReactedChannelKeys.add(dedupeKey);
    if (this.autoReactedChannelKeys.size > 1500) {
      const oldest = this.autoReactedChannelKeys.values().next().value;
      if (oldest) this.autoReactedChannelKeys.delete(oldest);
    }

    const channelText = extractMessageTextForReaction(msg.message);
    const emoji =
      pickSmartReactionEmoji({
        text: channelText,
        configuredEmojis: this.channelAutoReactConfig.emojis,
        seed: `${check.channelJid}:${check.serverId}`,
      }) ?? pickChannelReactionEmoji(this.channelAutoReactConfig);
    const channelName = this.channelMap.get(check.channelJid)?.name || check.channelJid;

    // Gentle jitter delay so reactions look natural and avoid burst limits
    const delayMs = 600 + Math.floor(Math.random() * 900);
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (this.sock !== sock || !this.isSocketLive()) return;
    // Re-check in case user exempted/disabled during the brief delay
    if (!shouldAutoReactToChannel(this.channelAutoReactConfig, check.channelJid)) return;

    try {
      await sock.newsletterReactMessage(check.channelJid, check.serverId, emoji);
      this.pushChannelAutoReactLog({
        emoji,
        channelJid: check.channelJid,
        channelName,
        serverId: check.serverId,
        status: 'reacted',
      });
    } catch (err) {
      this.pushChannelAutoReactLog({
        emoji,
        channelJid: check.channelJid,
        channelName,
        serverId: check.serverId,
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to react to channel post.',
      });
    }
  }

  private pushTagAllLog(entry: Omit<TagAllLogEntry, 'id' | 'timestamp'>): void {
    const record: TagAllLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.tagAllLogs = [record, ...this.tagAllLogs.slice(0, MAX_TAG_ALL_LOGS - 1)];
    this.emitState();
  }

  private isOwnerCommand(msg: WAMessage | undefined | null, sock?: WASocket): boolean {
    if (!msg?.key) return false;
    const isGroup = Boolean(msg.key.remoteJid?.endsWith('@g.us'));
    const activeSock = sock ?? this.sock;
    const keyExtra = msg.key as WAMessageKey & {
      participantAlt?: string;
      participantPn?: string;
      senderPn?: string;
    };
    return isStrictOwnerCommandTrigger({
      fromMe: msg.key.fromMe,
      msgId: msg.key.id,
      botGeneratedIds: [
        this.botEditedIds,
        this.tagAllSentIds,
        this.menuSentIds,
        this.extCommandSentIds,
        this.sendSentIds,
        this.stickerSentIds,
        this.autoReplySentIds,
      ],
      ...(isGroup && activeSock
        ? {
            participant: keyExtra.participant,
            participantCandidates: [
              keyExtra.participantAlt,
              keyExtra.participantPn,
              keyExtra.senderPn,
            ],
            ownerJids: this.collectOwnerIdentityJids(activeSock),
          }
        : {}),
    });
  }

  private async handleTagAllCommand(
    sock: WASocket,
    msg: WAMessage,
    rawText: string
  ): Promise<void> {
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid;
    if (!msgId || !chatJid || !chatJid.endsWith('@g.us') || !msg.message) return;

    const parsed = parseGroupMentionCommand(rawText);
    if (!parsed) return;

    // Strict owner-only enforcement: never answer another person or another bot
    if (!this.isOwnerCommand(msg)) return;

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );

    if (this.tagAllProcessedIds.has(msgId)) return;
    this.tagAllProcessedIds.add(msgId);
    if (this.tagAllProcessedIds.size > 500) {
      const oldest = this.tagAllProcessedIds.values().next().value;
      if (oldest) this.tagAllProcessedIds.delete(oldest);
    }

    let chatLabel = this.groupNames.get(chatJid) || chatJid;
    const quotedCtx = extractQuotedContext(msg.message);
    const hasQuoted = Boolean(quotedCtx.stanzaId && quotedCtx.quotedMessage);
    const mode: TagAllLogEntry['mode'] = parsed.text
      ? 'text'
      : hasQuoted
      ? 'reply'
      : 'bare';
    const cmdLabel = parsed.kind === 'hidetag' ? '.hidetag' : '.tagall';

    let metadata;
    try {
      metadata = await this.getCachedGroupMetadata(sock, chatJid, { forceRefresh: true });
      if (metadata?.subject) {
        chatLabel = metadata.subject;
      }
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? `Failed to fetch group members: ${err.message}`
          : 'Failed to fetch group members.';
      await this.editCommandReply(sock, chatJid, msg.key, `⚠️ ${errMsg}`, {
        fallbackSend: false,
      }).catch(() => undefined);
      this.pushTagAllLog({
        chatJid,
        chatLabel,
        command: parsed.kind,
        taggedCount: 0,
        triggerDeleted: false,
        triggerEdited: false,
        mode,
        status: 'error',
        error: errMsg,
      });
      return;
    }

    const participants = metadata.participants || [];
    const ownerRole = isJidAdminInParticipants(participants, [ownerDmJid, ownerLidJid]);

    if (metadata.announce && !ownerRole.isAdmin) {
      await this.editCommandReply(
        sock,
        chatJid,
        msg.key,
        `⚠️ This group is locked to admins only — ${PHANTOM_BRAND.productName} cannot run *${cmdLabel}* without admin permission.`,
        { fallbackSend: false }
      ).catch(() => undefined);
      this.pushTagAllLog({
        chatJid,
        chatLabel,
        command: parsed.kind,
        taggedCount: 0,
        triggerDeleted: false,
        triggerEdited: false,
        mode,
        status: 'error',
        error: 'Group is set to Admins Only — WhatsApp blocks non-admins from sending.',
      });
      return;
    }

    const mentions = buildTagAllMentions(participants, ownerDmJid, ownerLidJid, {
      addressingMode: metadata.addressingMode,
    });
    if (mentions.length === 0) {
      await this.editCommandReply(
        sock,
        chatJid,
        msg.key,
        '⚠️ No other group members found to mention.',
        { fallbackSend: false }
      ).catch(() => undefined);
      this.pushTagAllLog({
        chatJid,
        chatLabel,
        command: parsed.kind,
        taggedCount: 0,
        triggerDeleted: false,
        triggerEdited: false,
        mode,
        status: 'error',
        error: 'No other group members found to tag.',
      });
      return;
    }

    const quotedText = hasQuoted && quotedCtx.quotedMessage
      ? extractMessageText(quotedCtx.quotedMessage as proto.IMessage) || ''
      : '';

    // .tagall = visible @member list (+ optional message)
    // .hidetag / .hide tagall / .hide = message text only (hidden mention of everyone)
    const editText =
      parsed.kind === 'hidetag'
        ? getHideTagEditText(parsed.text, quotedText)
        : buildVisibleTagAllText(parsed.text, mentions, quotedText);

    const cleanedPreview =
      editText === '\u200E'
        ? undefined
        : editText.length > 80
        ? `${editText.slice(0, 77)}...`
        : editText;

    // Strictly ONE message in the group: ALWAYS edit the owner's trigger message in place.
    // NEVER delete the trigger and NEVER send a separate text message.
    const canEditInPlace = shouldEditTagAllInPlace({
      mode,
      fromMe: msg.key.fromMe === true,
      hasText: Boolean(parsed.text),
    });
    if (!canEditInPlace) {
      const dmTarget = normalizeOwnerDmJid(sock.user?.id) || normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
      if (dmTarget) {
        await sock
          .sendMessage(dmTarget, {
            text: `⚠️ *${cmdLabel}* could not run in *${chatLabel}* — message cannot be edited in place.`,
          })
          .catch(() => undefined);
      }
      return;
    }

    this.tagAllSentIds.add(msgId);
    if (this.tagAllSentIds.size > 500) {
      const oldest = this.tagAllSentIds.values().next().value;
      if (oldest) this.tagAllSentIds.delete(oldest);
    }
    this.trackBotEditedId(msgId);

    const editKeyCandidates: proto.IMessageKey[] = [
      {
        remoteJid: chatJid,
        id: msgId,
        fromMe: true,
        ...(msg.key.participant ? { participant: msg.key.participant } : {}),
      },
    ];
    if (msg.key.participant) {
      editKeyCandidates.push({
        remoteJid: chatJid,
        id: msgId,
        fromMe: true,
      });
    }

    let lastErr: unknown = null;
    for (const editKey of editKeyCandidates) {
      for (const useMentionAll of [true, false]) {
        try {
          await sock.sendMessage(chatJid, {
            text: editText,
            mentions,
            ...(useMentionAll ? { mentionAll: true } : {}),
            edit: editKey,
          });
          this.pushTagAllLog({
            chatJid,
            chatLabel,
            command: parsed.kind,
            taggedCount: mentions.length,
            triggerDeleted: false,
            triggerEdited: true,
            mode,
            status: 'sent',
            preview: cleanedPreview,
          });
          return;
        } catch (err) {
          lastErr = err;
        }
      }
    }

    const tagAllErrMsg =
      lastErr instanceof Error
        ? `Failed to edit ${cmdLabel} message: ${lastErr.message}`
        : `Failed to edit ${cmdLabel} message.`;
    this.pushTagAllLog({
      chatJid,
      chatLabel,
      command: parsed.kind,
      taggedCount: 0,
      triggerDeleted: false,
      triggerEdited: false,
      mode,
      status: 'error',
      preview: cleanedPreview,
      error: tagAllErrMsg,
    });
    const dmTarget = normalizeOwnerDmJid(sock.user?.id) || normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    if (dmTarget) {
      await sock
        .sendMessage(dmTarget, {
          text: `⚠️ *${cmdLabel}* failed in *${chatLabel}*:\n${tagAllErrMsg}`,
        })
        .catch(() => undefined);
    }
  }

  private trackBotDeletedId(id: string): void {
    this.botDeletedIds.add(id);
    if (this.botDeletedIds.size > 1000) {
      const oldest = this.botDeletedIds.values().next().value;
      if (oldest) this.botDeletedIds.delete(oldest);
    }
  }

  private trackBotEditedId(id: string): void {
    this.botEditedIds.add(id);
    if (this.botEditedIds.size > 1000) {
      const oldest = this.botEditedIds.values().next().value;
      if (oldest) this.botEditedIds.delete(oldest);
    }
  }

  /**
   * Immediately downloads and caches incoming View-Once media in memory on arrival
   * so replying `open` delivers it instantly without re-fetching.
   */
  private async cacheViewOnceBuffer(
    sock: WASocket,
    msg: WAMessage
  ): Promise<{
    buffer: Buffer;
    mimetype: string;
    mediaType: VivMediaType;
    caption: string;
    ptt: boolean;
    at: number;
  } | null> {
    try {
      if (!msg.message || !msg.key?.id || msg.key.fromMe) return null;
      const media = unwrapViewOnceMedia(msg.message as Record<string, unknown>, {
        requireViewOnceFlag: true,
      });
      if (!media) return null;
      if (
        !hasDecryptableMediaKeys(media.mediaNode) &&
        !hasRecoverableMediaKey(media.mediaNode)
      ) {
        return null;
      }

      const safeNode = this.normalizeMediaNodeBuffers(media.mediaNode);
      let buffer: Buffer | null = null;
      try {
        const stream = await downloadContentFromMessage(
          safeNode as DownloadableMessage,
          media.mediaType
        );
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          chunks.push(Buffer.from(chunk));
        }
        const combined = Buffer.concat(chunks);
        if (combined.byteLength > 0) buffer = combined;
      } catch {
        // Fall through to downloadMediaMessage fallback
      }

      if (!buffer) {
        try {
          const mediaKeyName =
            media.mediaType === 'image'
              ? 'imageMessage'
              : media.mediaType === 'video'
              ? 'videoMessage'
              : 'audioMessage';
          const raw = await downloadMediaMessage(
            { key: msg.key, message: { [mediaKeyName]: safeNode } as proto.IMessage },
            'buffer',
            {},
            { reuploadRequest: sock.updateMediaMessage, logger }
          );
          if (raw && raw.byteLength > 0) buffer = raw;
        } catch {
          return null;
        }
      }

      if (!buffer?.byteLength) return null;
      return {
        buffer,
        mimetype: media.mimetype,
        mediaType: media.mediaType,
        caption: media.caption,
        ptt: media.ptt || media.mimetype.toLowerCase().includes('ogg'),
        at: Date.now(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Al-Jin Method 1: relays the raw media node to `targetChat` with `viewOnce`
   * stripped (converting `ptvMessage` -> `videoMessage`) without re-uploading bytes.
   */
  private async forwardStrippedViewOnce(
    sock: WASocket,
    targetChat: string,
    originalMsg: WAMessage,
    media: UnwrappedViewOnceMedia,
    caption: string,
    mentions: string[] = []
  ): Promise<boolean> {
    if (!media.mediaNode) return false;
    if (!hasDecryptableMediaKeys(media.mediaNode)) return false;
    try {
      const cleanNode = { ...this.normalizeMediaNodeBuffers(media.mediaNode) };
      delete cleanNode.viewOnce;
      const nodeKey =
        media.mediaType === 'image'
          ? 'imageMessage'
          : media.mediaType === 'video'
          ? 'videoMessage'
          : 'audioMessage';
      const cleanContent: Record<string, unknown> = { [nodeKey]: cleanNode };
      const ctxInfo = (originalMsg.message as Record<string, unknown> | undefined)
        ?.messageContextInfo;
      if (ctxInfo) {
        cleanContent.messageContextInfo = ctxInfo;
      }
      const waMsg = generateWAMessageFromContent(
        targetChat,
        cleanContent as proto.IMessage,
        {
          userJid: sock.user?.id ?? targetChat,
        }
      );
      if (caption) {
        try {
          await sock.sendMessage(targetChat, {
            text: caption,
            ...(mentions.length > 0 ? { mentions } : {}),
          });
        } catch {
          // Caption notice is best-effort
        }
      }
      if (!waMsg.message || !waMsg.key?.id) return false;
      await sock.relayMessage(targetChat, waMsg.message, { messageId: waMsg.key.id });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Edits the owner's `open` trigger message in place — NEVER deletes it.
   * - `"open this message"` -> `"this message"`
   * - `"open"` -> invisible blank character (`\u200B`, fallback `\u200E`, `\u2800`)
   */
  private async editOpenTriggerMessage(
    sock: WASocket,
    chatJid: string,
    key: WAMessageKey | undefined,
    rawText: string
  ): Promise<{ edited: boolean; editText: string }> {
    if (!key?.remoteJid || !key?.id || !key.fromMe) {
      return { edited: false, editText: '' };
    }
    const editKey: WAMessageKey = {
      remoteJid: key.remoteJid,
      fromMe: true,
      id: key.id,
      ...(key.participant ? { participant: key.participant } : {}),
    };
    this.trackBotEditedId(key.id);

    const remainder = extractOpenRemainderText(rawText);
    const candidates = remainder
      ? [remainder]
      : [...OPEN_INVISIBLE_EDIT_CANDIDATES];

    for (const candidateText of candidates) {
      try {
        await sock.sendMessage(chatJid, {
          text: candidateText,
          edit: editKey,
        });
        return { edited: true, editText: candidateText };
      } catch {
        // Try next invisible character candidate if WhatsApp rejected it
      }
    }
    return { edited: false, editText: remainder };
  }

  /**
   * Edits any owner command trigger message in place — NEVER deletes it.
   * - If `remainder` is non-empty, replaces the trigger with `remainder`.
   * - Otherwise replaces it with an invisible blank character (`\u200B`, fallback `\u200E`, `\u2800`).
   */
  private async editCommandTriggerText(
    sock: WASocket,
    chatJid: string,
    key: WAMessageKey | undefined,
    remainder: string
  ): Promise<{ edited: boolean; editText: string }> {
    if (!key?.remoteJid || !key?.id || !key.fromMe) {
      return { edited: false, editText: '' };
    }
    this.trackBotEditedId(key.id);

    const editKeyCandidates: WAMessageKey[] = [
      {
        remoteJid: key.remoteJid,
        fromMe: true,
        id: key.id,
        ...(key.participant ? { participant: key.participant } : {}),
      },
    ];
    if (key.participant) {
      editKeyCandidates.push({
        remoteJid: key.remoteJid,
        fromMe: true,
        id: key.id,
      });
    }

    const cleanRemainder = remainder.trim();
    const candidates = cleanRemainder
      ? [cleanRemainder]
      : [...OPEN_INVISIBLE_EDIT_CANDIDATES];

    for (const candidateText of candidates) {
      for (const editKey of editKeyCandidates) {
        try {
          await sock.sendMessage(chatJid, {
            text: candidateText,
            edit: editKey,
          });
          return { edited: true, editText: candidateText };
        } catch {
          // Try alternate editKey / next invisible blank candidate
        }
      }
    }
    return { edited: false, editText: cleanRemainder };
  }

  private recordLidPnMapping(lid?: string | null, pn?: string | null): void {
    const lidNorm = normalizeOwnerDmJid(lid ?? undefined);
    const pnNorm = normalizeOwnerDmJid(pn ?? undefined);
    if (lidNorm && pnNorm && lidNorm.endsWith('@lid') && pnNorm.endsWith('@s.whatsapp.net')) {
      const prev = this.lidToPn.get(lidNorm);
      this.lidToPn.set(lidNorm, pnNorm);
      if (this.lidToPn.size > MAX_CONTACTS_CACHE) {
        const oldest = this.lidToPn.keys().next().value;
        if (oldest) this.lidToPn.delete(oldest);
      }
      if (prev !== pnNorm) {
        // Collapse any existing @lid alias in memory and permanent MongoDB user directory.
        const lidKey = normalizeBroadcastKey(lidNorm);
        const pnKey = normalizeBroadcastKey(pnNorm);
        const oldDirect = lidKey ? this.knownDirectChats.get(lidKey) : undefined;
        if (oldDirect && lidKey && pnKey && lidKey !== pnKey) {
          const curDirect = this.knownDirectChats.get(pnKey);
          this.knownDirectChats.set(pnKey, {
            lastChatAt: Math.max(curDirect?.lastChatAt || 0, oldDirect.lastChatAt || 0),
            ...(curDirect?.nameHint || oldDirect.nameHint
              ? { nameHint: curDirect?.nameHint || oldDirect.nameHint }
              : {}),
            ...(curDirect?.pushName || oldDirect.pushName
              ? { pushName: curDirect?.pushName || oldDirect.pushName }
              : {}),
          });
          this.knownDirectChats.delete(lidKey);
        }
        if (this.ownerUid) {
          userDirectoryStore.mergeCanonicalAlias(this.ownerUid, lidNorm, pnNorm);
        }
      }
    }
  }

  private recordContactEntry(contact: Partial<{
    id?: string;
    lid?: string;
    phoneNumber?: string;
    name?: string;
    notify?: string;
    verifiedName?: string;
    username?: string;
  }>): void {
    if (!contact) return;
    this.recordLidPnMapping(contact.lid || (contact.id?.endsWith('@lid') ? contact.id : undefined), contact.phoneNumber || (contact.id?.endsWith('@s.whatsapp.net') ? contact.id : undefined));

    const keys = [contact.id, contact.lid, contact.phoneNumber]
      .map((raw) => normalizeOwnerDmJid(raw ?? undefined))
      .filter((k): k is string => Boolean(k));

    if (keys.length === 0) return;

    const clean = (val?: string) => {
      if (typeof val !== 'string') return undefined;
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    };

    for (const key of keys) {
      const existing = this.contactDirectory.get(key) ?? {};
      const next: ContactDirectoryEntry = {
        ...existing,
        ...(clean(contact.name) ? { name: clean(contact.name) } : {}),
        ...(clean(contact.notify) ? { notify: clean(contact.notify) } : {}),
        ...(clean(contact.verifiedName) ? { verifiedName: clean(contact.verifiedName) } : {}),
        ...(clean(contact.username) ? { username: clean(contact.username) } : {}),
        ...(clean(contact.phoneNumber) ? { phoneNumber: clean(contact.phoneNumber) } : {}),
        ...(clean(contact.lid) ? { lid: clean(contact.lid) } : {}),
      };
      this.contactDirectory.set(key, next);
      if (this.contactDirectory.size > MAX_CONTACTS_CACHE) {
        const oldest = this.contactDirectory.keys().next().value;
        if (oldest) this.contactDirectory.delete(oldest);
      }
    }
  }

  private recordMessageContactMeta(msg: WAMessage | undefined | null): void {
    if (!msg?.key) return;
    const keyExtra = msg.key as {
      participantPn?: string;
      senderPn?: string;
      remoteJidAlt?: string;
    };
    const isGroup = Boolean(msg.key.remoteJid?.endsWith('@g.us'));
    const senderRaw = isGroup ? msg.key.participant : msg.key.remoteJid;
    const pnRaw = isGroup
      ? keyExtra.participantPn || keyExtra.senderPn
      : keyExtra.remoteJidAlt || keyExtra.senderPn;

    if (senderRaw && pnRaw) {
      this.recordLidPnMapping(senderRaw, pnRaw);
    }

    if (msg.pushName && !msg.key.fromMe && senderRaw) {
      this.recordContactEntry({
        id: senderRaw,
        ...(pnRaw ? { phoneNumber: pnRaw } : {}),
        notify: msg.pushName,
      });
    } else if (senderRaw && pnRaw) {
      this.recordContactEntry({ id: senderRaw, phoneNumber: pnRaw });
    }
  }

  private lookupContactForSender(
    senderJid?: string | null,
    participantPn?: string | null
  ): ContactDirectoryEntry | null {
    const senderNorm = normalizeOwnerDmJid(senderJid ?? undefined);
    const pnNorm =
      normalizeOwnerDmJid(participantPn ?? undefined) ||
      (senderNorm ? this.lidToPn.get(senderNorm) : undefined);

    const primary = senderNorm ? this.contactDirectory.get(senderNorm) : undefined;
    const secondary = pnNorm ? this.contactDirectory.get(pnNorm) : undefined;

    if (!primary && !secondary) return null;
    return {
      ...secondary,
      ...primary,
      name: primary?.name || secondary?.name,
      verifiedName: primary?.verifiedName || secondary?.verifiedName,
      notify: primary?.notify || secondary?.notify,
      username: primary?.username || secondary?.username,
      phoneNumber:
        primary?.phoneNumber ||
        secondary?.phoneNumber ||
        (pnNorm?.endsWith('@s.whatsapp.net') ? pnNorm : undefined),
    };
  }

  private pushAntiDeleteLog(
    entry: Omit<AntiDeleteLogEntry, 'id' | 'timestamp'>
  ): void {
    const record: AntiDeleteLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.antiDeleteLogs = [record, ...this.antiDeleteLogs.slice(0, MAX_ANTI_DELETE_LOGS - 1)];
    void this.persistAntiDeleteLogs();
    this.emitState();
  }

  public async updateAntiDeleteDirect(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    this.antiDeleteConfig = {
      ...this.antiDeleteConfig,
      directChatsEnabled: Boolean(enabled),
    };
    await this.persistAntiDeleteConfig();
    void saveUserBotConfigPatch(this.ownerUid, { antiDeleteDirectEnabled: Boolean(enabled) });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateAntiDeleteGroup(
    chatJid: string,
    enabled: boolean
  ): Promise<WhatsAppStateSnapshot> {
    if (!chatJid.endsWith('@g.us')) {
      throw new Error('Only group JIDs (@g.us) can be configured individually.');
    }
    this.antiDeleteConfig = {
      ...this.antiDeleteConfig,
      groups: {
        ...this.antiDeleteConfig.groups,
        [chatJid]: Boolean(enabled),
      },
    };
    await this.persistAntiDeleteConfig();
    void saveSharedGroupPatch(chatJid, { antiDeleteEnabled: Boolean(enabled) });
    this.emitState();
    return this.getSnapshot();
  }

  public async bulkUpdateAntiDeleteGroups(params: {
    jids: string[];
    enabled: boolean;
  }): Promise<
    WhatsAppStateSnapshot & {
      bulkResult: {
        requested: number;
        updated: number;
        failedJids: string[];
        warning?: string;
      };
    }
  > {
    const uniqueJids = Array.from(
      new Set(
        params.jids.filter(
          (jid): jid is string => typeof jid === 'string' && jid.endsWith('@g.us')
        )
      )
    );
    const nextGroups = { ...this.antiDeleteConfig.groups };
    const touched: Array<{ jid: string; patch: { antiDeleteEnabled: boolean } }> = [];
    for (const jid of uniqueJids) {
      nextGroups[jid] = Boolean(params.enabled);
      touched.push({ jid, patch: { antiDeleteEnabled: Boolean(params.enabled) } });
    }
    this.antiDeleteConfig = {
      ...this.antiDeleteConfig,
      groups: nextGroups,
    };
    await this.persistAntiDeleteConfig();
    const bulkResult = await this.persistBulkSharedGroupPatches(touched);
    this.emitState();
    return { ...this.getSnapshot(), bulkResult };
  }

  private async handleMenuCommand(sock: WASocket, msg: WAMessage): Promise<void> {
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid;
    if (!msgId || !chatJid) return;

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const fromOwner = this.isOwnerCommand(msg, sock);
    const isGroup = chatJid.endsWith('@g.us');
    if (!fromOwner) return;

    if (this.menuProcessedIds.has(msgId)) return;
    this.menuProcessedIds.add(msgId);
    if (this.menuProcessedIds.size > 500) {
      const oldest = this.menuProcessedIds.values().next().value;
      if (oldest) this.menuProcessedIds.delete(oldest);
    }

    let isGroupAdmin = !isGroup && fromOwner;
    let botIsAdmin = false;
    if (isGroup) {
      const roles = await resolveLiveGroupRoles({
        fetchMetadata: () => this.getCachedGroupMetadata(sock, chatJid),
        senderJids: fromOwner ? [ownerDmJid, ownerLidJid] : [msg.key.participant],
        botJids: [ownerDmJid, ownerLidJid],
      });
      isGroupAdmin = roles.metadataOk && roles.senderIsAdmin;
      botIsAdmin = roles.metadataOk && roles.botIsAdmin;
    }

    const autoReactEnabledGroups = this.groups.filter(
      (g) => this.autoReactConfig.groups[g.jid]?.enabled
    ).length;
    const antiDeleteEnabledGroups = this.groups.filter((g) =>
      Boolean(this.antiDeleteConfig.groups[g.jid])
    ).length;
    const antiEditEnabledGroups = this.groups.filter((g) =>
      Boolean(this.antiEditConfig.groups[g.jid])
    ).length;

    const botDisplayName =
      this.connectedUser?.name?.trim() ||
      sock.user?.name?.trim() ||
      'PHANTOM BOT';

    const menuText = buildBotMenuText({
      autoReactEmojiCount: this.autoReactConfig.emojis.length,
      autoReactEnabledGroups,
      totalGroups: this.groups.length,
      antiDeleteDirectEnabled: this.antiDeleteConfig.directChatsEnabled,
      antiDeleteEnabledGroups,
      antiEditDirectEnabled: this.antiEditConfig.directChatsEnabled,
      antiEditEnabledGroups,
      statusAutoViewEnabled: this.statusAutomationConfig.autoViewEnabled,
      statusAutoLikeEnabled: this.statusAutomationConfig.autoLikeEnabled,
      statusLikeEmoji: this.statusAutomationConfig.likeEmoji,
      autoReplyEnabled: this.autoReplyConfig.enabled,
      autoReplyRuleCount: this.autoReplyConfig.rules.filter((r) => r.enabled).length,
      greetingEnabledGroups: this.groups.filter(
        (g) => g.isAdmin && this.groupGreetingsConfig.groups[g.jid]?.enabled
      ).length,
      backupEnabled: this.offlineBackupConfig.enabled,
      vivAutoSendToDm: this.vivAutoSendToDm,
      fakeOnlineEnabled: this.fakeTypingConfig.onlineEnabled,
      fakeTypingSummary: formatFakeTypingSummary(this.fakeTypingConfig),
      botName: botDisplayName,
      deviceProfileLabel: browserLabelFor(this.deviceProfile),
      isGroupAdmin,
    });

    const menuImageBuf =
      (await this.fetchBotProfilePictureBuffer(sock)) ??
      (await this.loadBrandImageBuffer('logo'));

    if (menuImageBuf) {
      try {
        const sent = await sock.sendMessage(
          chatJid,
          { image: menuImageBuf, caption: menuText },
          { quoted: msg }
        );
        const sentId = sent?.key?.id;
        if (sentId) {
          this.menuSentIds.add(sentId);
          if (this.menuSentIds.size > 500) {
            const oldest = this.menuSentIds.values().next().value;
            if (oldest) this.menuSentIds.delete(oldest);
          }
        }
        return;
      } catch {
        // Fall back to plain edit/text reply if image caption fails on a client
      }
    }

    await this.editCommandReply(sock, chatJid, msg.key, menuText, {
      trackMenuSent: true,
    });
  }

  private async fetchBotProfilePictureBuffer(sock: WASocket): Promise<Buffer | null> {
    const candidates = Array.from(
      new Set(
        [
          normalizeOwnerDmJid(sock.user?.id),
          normalizeOwnerDmJid(this.connectedUser?.jid),
          normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid),
        ].filter((v): v is string => Boolean(v))
      )
    );
    const cacheKey = candidates[0] || '';
    if (!cacheKey) return null;

    if (this.botMenuPicCache && this.botMenuPicCache.jid === cacheKey) {
      const ttlMs = this.botMenuPicCache.buf ? 5 * 60_000 : 2 * 60_000;
      if (Date.now() - this.botMenuPicCache.fetchedAtMs <= ttlMs) {
        return this.botMenuPicCache.buf;
      }
    }

    const fetchWithTimeout = async <T,>(promise: Promise<T>, ms: number): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), ms);
            if (typeof timer.unref === 'function') timer.unref();
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const fetchCandidateBuf = async (jid: string): Promise<Buffer | null> => {
      try {
        const picUrl = await fetchWithTimeout(sock.profilePictureUrl(jid, 'image'), 2500);
        if (typeof picUrl !== 'string' || !/^https?:\/\//i.test(picUrl.trim())) return null;
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), 2500);
        if (typeof abortTimer.unref === 'function') abortTimer.unref();
        try {
          const resp = await fetch(picUrl.trim(), { signal: controller.signal });
          if (!resp.ok) return null;
          const arrayBuf = await resp.arrayBuffer();
          if (arrayBuf.byteLength > 0 && arrayBuf.byteLength <= 4 * 1024 * 1024) {
            return Buffer.from(arrayBuf);
          }
        } finally {
          clearTimeout(abortTimer);
        }
      } catch {
        // Profile pic may be private/404 or timed out
      }
      return null;
    };

    const settled = await Promise.all(candidates.map((jid) => fetchCandidateBuf(jid)));
    const foundBuf = settled.find((b): b is Buffer => Boolean(b && b.length > 0)) ?? null;
    this.botMenuPicCache = { jid: cacheKey, buf: foundBuf, fetchedAtMs: Date.now() };
    return foundBuf;
  }

  private async loadBrandImageBuffer(kind: 'logo' | 'og'): Promise<Buffer | null> {
    const cached = this.brandImageCache.get(kind);
    if (cached && cached.length > 0) return cached;
    const candidates =
      kind === 'og'
        ? [
            path.resolve(process.cwd(), 'public', 'og-image.png'),
            path.resolve(process.cwd(), 'dist', 'og-image.png'),
            path.resolve(process.cwd(), PHANTOM_BRAND.logoRepoPath),
          ]
        : [
            path.resolve(process.cwd(), PHANTOM_BRAND.logoRepoPath),
            path.resolve(process.cwd(), 'public', 'icons', 'phantom-512.png'),
            path.resolve(process.cwd(), 'public', 'og-image.png'),
          ];
    for (const filePath of candidates) {
      try {
        const buf = await fs.readFile(filePath);
        if (buf.length > 0) {
          this.brandImageCache.set(kind, buf);
          return buf;
        }
      } catch {
        // Try next candidate
      }
    }
    return null;
  }

  /**
   * Always fetches a fresh, live profile picture directly from WhatsApp with ZERO caching.
   * Tries full-resolution `'image'` first, then `'preview'` across all candidate JID aliases.
   */
  private async fetchLivePictureBuffer(
    sock: WASocket,
    rawCandidates: Array<string | null | undefined>
  ): Promise<Buffer | null> {
    const candidates = Array.from(
      new Set(
        rawCandidates
          .map((v) => (typeof v === 'string' ? v.trim() : ''))
          .filter(Boolean)
      )
    );
    if (candidates.length === 0) return null;

    const withTimeout = async <T,>(promise: Promise<T>, ms: number): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('live_pic_timeout')), ms);
            if (typeof timer.unref === 'function') timer.unref();
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const fetchOne = async (jid: string, mode: 'image' | 'preview', timeoutMs: number): Promise<Buffer | null> => {
      try {
        const picUrl = await withTimeout(sock.profilePictureUrl(jid, mode), timeoutMs);
        if (typeof picUrl !== 'string' || !/^https?:\/\//i.test(picUrl.trim())) return null;
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
        if (typeof abortTimer.unref === 'function') abortTimer.unref();
        try {
          const resp = await fetch(picUrl.trim(), {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (!resp.ok) return null;
          const arrayBuf = await resp.arrayBuffer();
          if (arrayBuf.byteLength > 0 && arrayBuf.byteLength <= 6 * 1024 * 1024) {
            return Buffer.from(arrayBuf);
          }
        } finally {
          clearTimeout(abortTimer);
        }
      } catch {
        // Picture may be unset, hidden by privacy, or timed out
      }
      return null;
    };

    // Race all candidate JIDs in parallel per mode (zero cache — always live!)
    const modes: Array<{ mode: 'image' | 'preview'; timeoutMs: number }> = [
      { mode: 'image', timeoutMs: 3200 },
      { mode: 'preview', timeoutMs: 2500 },
    ];
    for (const { mode, timeoutMs } of modes) {
      const results = await Promise.all(candidates.map((jid) => fetchOne(jid, mode, timeoutMs)));
      const found = results.find((b): b is Buffer => Boolean(b && b.length > 0));
      if (found) return found;
    }

    return null;
  }

  private async loadFallbackAvatarBuffer(kind: 'group' | AvatarGender): Promise<Buffer | null> {
    const cached = this.fallbackAvatarCache.get(kind);
    if (cached && cached.length > 0) return cached;
    const filename =
      kind === 'group'
        ? 'group-avatar.jpg'
        : kind === 'male'
        ? 'user-male.jpg'
        : kind === 'female'
        ? 'user-female.jpg'
        : 'user-neutral.jpg';
    const fileCandidates = [
      path.resolve(process.cwd(), 'public', 'assets', 'avatars', filename),
      path.resolve(process.cwd(), 'dist', 'assets', 'avatars', filename),
    ];
    for (const filePath of fileCandidates) {
      try {
        const buf = await fs.readFile(filePath);
        if (buf.length > 0) {
          this.fallbackAvatarCache.set(kind, buf);
          return buf;
        }
      } catch {
        // Try next path
      }
    }
    return this.loadBrandImageBuffer('logo');
  }

  private async sendBrandedCard(
    sock: WASocket,
    chatJid: string,
    caption: string,
    options?: {
      imageKind?: 'logo' | 'og';
      externalAdReplyUrl?: string;
      externalAdReplyTitle?: string;
      externalAdReplyBody?: string;
    }
  ): Promise<void> {
    const trackSent = (sent: WAMessage | undefined) => {
      const sentId = sent?.key?.id;
      if (sentId) {
        this.menuSentIds.add(sentId);
        if (this.menuSentIds.size > 500) {
          const oldest = this.menuSentIds.values().next().value;
          if (oldest) this.menuSentIds.delete(oldest);
        }
      }
    };

    try {
      const imageKind = options?.imageKind ?? 'logo';
      const imageBuf = await this.loadBrandImageBuffer(imageKind);
      let sent: WAMessage | undefined;

      if (imageBuf && options?.externalAdReplyUrl) {
        const thumbBuf = (await this.loadBrandImageBuffer('logo')) ?? imageBuf;
        try {
          sent = await sock.sendMessage(chatJid, {
            image: imageBuf,
            caption,
            contextInfo: {
              externalAdReply: {
                title: options.externalAdReplyTitle || PHANTOM_BRAND.fullBrand,
                body: options.externalAdReplyBody || PHANTOM_BRAND.tagline,
                mediaType: 1,
                renderLargerThumbnail: true,
                showAdAttribution: false,
                thumbnail: thumbBuf,
                sourceUrl: options.externalAdReplyUrl,
                mediaUrl: options.externalAdReplyUrl,
              },
            },
          });
        } catch {
          sent = await sock.sendMessage(chatJid, { image: imageBuf, caption });
        }
      } else if (imageBuf) {
        try {
          sent = await sock.sendMessage(chatJid, { image: imageBuf, caption });
        } catch {
          sent = await sock.sendMessage(chatJid, { text: caption });
        }
      } else {
        sent = await sock.sendMessage(chatJid, { text: caption });
      }

      trackSent(sent);
    } catch {
      // Ignore send errors on branded card reply
    }
  }

  private liveLicenseSnapshotCache: { data: LiveLicenseCardInput; cachedAtMs: number } | null = null;
  private static readonly LIVE_LICENSE_CACHE_TTL_MS = 5 * 60_000;

  private async getLiveUserLicenseSnapshot(options?: {
    bypassCache?: boolean;
  }): Promise<LiveLicenseCardInput> {
    const bypassCache = Boolean(options?.bypassCache);
    if (
      !bypassCache &&
      this.liveLicenseSnapshotCache &&
      Date.now() - this.liveLicenseSnapshotCache.cachedAtMs < BaileysManager.LIVE_LICENSE_CACHE_TTL_MS
    ) {
      return this.liveLicenseSnapshotCache.data;
    }
    const toIsoDate = (raw: unknown): string | null => {
      if (!raw) return null;
      if (typeof raw === 'string' && raw.trim()) return raw.trim();
      if (
        typeof raw === 'object' &&
        raw !== null &&
        'toDate' in raw &&
        typeof (raw as { toDate?: unknown }).toDate === 'function'
      ) {
        return (raw as { toDate: () => Date }).toDate().toISOString();
      }
      return null;
    };

    const siteUrl = resolvePhantomPublicUrl();
    const db = getAdminFirestore();
    if (!db || !this.ownerUid || this.ownerUid === 'default') {
      return {
        planName: this.licenseConfig.planName || 'None',
        status: this.licenseConfig.active ? 'active' : 'none',
        isAdmin: false,
        isLifetime: false,
        expiresAt: this.licenseConfig.expiresAt,
        trialExpiresAt: null,
        accountSuspended: false,
        suspensionReason: null,
        source: 'local',
        siteUrl,
      };
    }

    // Reuse the zero-cost in-memory paid access cache before hitting 3 Firestore docs per worker
    const cachedAccess = bypassCache ? null : getCachedPaidAccessSummary(this.ownerUid);
    if (cachedAccess) {
      const cachedExpired =
        !cachedAccess.isAdmin &&
        cachedAccess.expiresAtMs !== null &&
        Date.now() >= cachedAccess.expiresAtMs;
      const derived: LiveLicenseCardInput = {
        planName: cachedAccess.isAdmin
          ? 'Admin Unlimited'
          : this.licenseConfig.isLifetime && cachedAccess.allowed
          ? LIFETIME_PLAN_NAME
          : this.licenseConfig.planName || 'PHANTOM Licence',
        status: cachedAccess.isAdmin
          ? 'active'
          : cachedAccess.allowed && !cachedExpired
          ? 'active'
          : cachedExpired
          ? 'expired'
          : 'none',
        isAdmin: cachedAccess.isAdmin,
        isLifetime: cachedAccess.isAdmin || Boolean(this.licenseConfig.isLifetime && cachedAccess.allowed),
        expiresAt:
          cachedAccess.expiresAtMs !== null
            ? new Date(cachedAccess.expiresAtMs).toISOString()
            : this.licenseConfig.expiresAt,
        trialExpiresAt: null,
        accountSuspended: Boolean(cachedAccess.suspended && !cachedAccess.isAdmin),
        suspensionReason: cachedAccess.suspensionReason ?? null,
        source: 'firestore',
        siteUrl,
      };
      this.liveLicenseSnapshotCache = { data: derived, cachedAtMs: Date.now() };
      return derived;
    }

    try {
      recordFirestoreRead(3);
      const [userSnap, subSnap, adminSnap] = await Promise.all([
        db.collection('users').doc(this.ownerUid).get(),
        db.collection('subscriptions').doc(this.ownerUid).get(),
        db.collection('admins').doc(this.ownerUid).get(),
      ]);

      const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : undefined;
      const subData = subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined;
      const email = typeof userData?.email === 'string' ? userData.email : null;
      const isAdminFlag = Boolean(adminSnap.exists || isSuperAdminEmail(email));
      const accountSuspended = !isAdminFlag && userData?.accountStatus === 'suspended';
      const suspensionReason =
        accountSuspended && typeof userData?.suspensionReason === 'string'
          ? userData.suspensionReason
          : null;

      if (isAdminFlag) {
        setCachedPaidAccess(this.ownerUid, {
          allowed: true,
          isAdmin: true,
          suspended: false,
          expiresAtMs: null,
          status: 200,
          code: 'OK',
          error: '',
        });
        const adminResult: LiveLicenseCardInput = {
          planName: 'Admin Unlimited',
          status: 'active',
          isAdmin: true,
          isLifetime: true,
          expiresAt: null,
          trialExpiresAt: null,
          accountSuspended: false,
          suspensionReason: null,
          source: 'firestore',
          siteUrl,
        };
        this.liveLicenseSnapshotCache = { data: adminResult, cachedAtMs: Date.now() };
        return adminResult;
      }

      const rawStatus = typeof subData?.status === 'string' ? subData.status : 'none';
      const status: SubscriptionStatus =
        rawStatus === 'active' ||
        rawStatus === 'trial_active' ||
        rawStatus === 'trial_expired' ||
        rawStatus === 'expired'
          ? rawStatus
          : 'none';
      const isLifetime = Boolean(subData?.isLifetime || subData?.planId === LIFETIME_PLAN_ID);
      const planName =
        typeof subData?.planName === 'string' && subData.planName.trim()
          ? subData.planName.trim()
          : isLifetime
          ? LIFETIME_PLAN_NAME
          : status === 'trial_active' || status === 'trial_expired'
          ? '30-Minute Free Trial'
          : 'No active plan';
      const expiresAt = toIsoDate(subData?.expiresAt);
      const trialExpiresAt = toIsoDate(subData?.trialExpiresAt);
      const activeExpiryIso = status === 'trial_active' ? trialExpiresAt || expiresAt : expiresAt;
      const activeExpiryMs = isLifetime ? null : activeExpiryIso ? Date.parse(activeExpiryIso) : null;
      const isAllowed =
        !accountSuspended &&
        (status === 'active' || status === 'trial_active') &&
        (isLifetime || (activeExpiryMs !== null && Number.isFinite(activeExpiryMs) && activeExpiryMs > Date.now()));

      setCachedPaidAccess(this.ownerUid, {
        allowed: isAllowed,
        isAdmin: false,
        suspended: accountSuspended,
        suspensionReason: suspensionReason ?? undefined,
        expiresAtMs: Number.isFinite(activeExpiryMs as number) ? activeExpiryMs : null,
        status: accountSuspended ? 403 : isAllowed ? 200 : 402,
        code: accountSuspended ? 'ACCOUNT_SUSPENDED' : isAllowed ? 'OK' : 'SUBSCRIPTION_REQUIRED',
        error: accountSuspended
          ? suspensionReason || 'Account suspended by administrator.'
          : isAllowed
          ? ''
          : 'An active PHANTOM licence is required.',
      });

      const snapResult: LiveLicenseCardInput = {
        planName,
        status,
        isAdmin: false,
        isLifetime,
        expiresAt,
        trialExpiresAt,
        accountSuspended,
        suspensionReason,
        source: 'firestore',
        siteUrl,
      };
      this.liveLicenseSnapshotCache = { data: snapResult, cachedAtMs: Date.now() };
      return snapResult;
    } catch {
      return {
        planName: this.licenseConfig.planName || 'None',
        status: this.licenseConfig.active ? 'active' : 'none',
        isAdmin: false,
        isLifetime: false,
        expiresAt: this.licenseConfig.expiresAt,
        trialExpiresAt: null,
        accountSuspended: false,
        suspensionReason: null,
        source: 'local',
        siteUrl,
      };
    }
  }

  private formatTimestampShort(rawTs?: unknown): string | undefined {
    if (rawTs === undefined || rawTs === null) return undefined;
    const num =
      typeof rawTs === 'object' && rawTs !== null && 'toNumber' in rawTs && typeof (rawTs as { toNumber: () => number }).toNumber === 'function'
        ? (rawTs as { toNumber: () => number }).toNumber()
        : Number(rawTs);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    const ms = num > 1e12 ? num : num * 1000;
    try {
      return new Date(ms).toLocaleString([], {
        hour12: false,
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return undefined;
    }
  }

  private async downloadAnyMediaBuffer(
    sock: WASocket,
    storedMsg: WAMessage,
    mediaType: 'image' | 'video' | 'audio' | 'sticker' | 'document',
    mediaNodeKey:
      | 'imageMessage'
      | 'videoMessage'
      | 'ptvMessage'
      | 'audioMessage'
      | 'stickerMessage'
      | 'documentMessage',
    mediaNode: Record<string, unknown>
  ): Promise<Buffer> {
    const safeNode = { ...mediaNode };
    if (typeof safeNode.directPath === 'string' && safeNode.directPath.length > 0 && !safeNode.directPath.startsWith('/')) {
      safeNode.directPath = `/${safeNode.directPath}`;
    }

    const safeMsg: WAMessage = {
      ...storedMsg,
      message: { [mediaNodeKey]: safeNode } as proto.IMessage,
    };

    const socketTyped = sock as unknown as {
      downloadMediaMessage?: typeof downloadMediaMessage;
      downloadContentFromMessage?: typeof downloadContentFromMessage;
    };
    const downloadMediaFn = socketTyped.downloadMediaMessage ?? downloadMediaMessage;
    const downloadStreamFn =
      socketTyped.downloadContentFromMessage ?? downloadContentFromMessage;

    const withDownloadTimeout = <T,>(promise: Promise<T>, label: string, ms = 25_000): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
        }, ms);
        promise.then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          }
        );
      });

    let lastErr: Error | null = null;
    try {
      const buf = await withDownloadTimeout(
        downloadMediaFn(
          safeMsg,
          'buffer',
          {},
          { reuploadRequest: sock.updateMediaMessage, logger }
        ),
        'Media download'
      );
      if (buf && buf.byteLength > 0) return buf;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }

    try {
      const directBuf = await withDownloadTimeout(
        (async () => {
          const stream = await downloadStreamFn(
            safeNode as DownloadableMessage,
            mediaType
          );
          const chunks: Buffer[] = [];
          for await (const chunk of stream) {
            chunks.push(Buffer.from(chunk));
          }
          return Buffer.concat(chunks);
        })(),
        'Media stream download'
      );
      if (directBuf.byteLength > 0) return directBuf;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
    }

    throw lastErr ?? new Error('Media could not be downloaded (expired or missing keys).');
  }

  private async handleMessageRevoke(
    sock: WASocket,
    params: {
      chatJid: string;
      targetId: string;
      revokeFromMe: boolean;
      revokeParticipant?: string;
      revokeParticipantPn?: string;
      revokePushName?: string;
      isOfflineEvent?: boolean;
      eventTimestampMs?: number;
      bypassOfflineReview?: boolean;
    }
  ): Promise<void> {
    const {
      chatJid,
      targetId,
      revokeFromMe,
      revokeParticipant,
      revokeParticipantPn,
      revokePushName,
      isOfflineEvent,
      eventTimestampMs,
      bypassOfflineReview,
    } = params;

    if (!isAntiDeleteEnabledForChat(this.antiDeleteConfig, chatJid)) return;
    if (this.botDeletedIds.has(targetId) || this.tagAllSentIds.has(targetId) || this.menuSentIds.has(targetId)) {
      return;
    }
    // Skip when the connected account itself deleted the message
    if (revokeFromMe) return;

    if (!bypassOfflineReview && isOfflineEvent) {
      const evTs = eventTimestampMs ?? Date.now();
      if (Date.now() - evTs <= 6 * 60 * 60_000) {
        const isGroupRevoke = chatJid.endsWith('@g.us');
        const senderLabel = revokePushName || (revokeParticipant || chatJid).split('@')[0] || 'Contact';
        if (isGroupRevoke) {
          await hydrateOfflineGroupReviewFromMongo(chatJid);
          const rawSender = revokeParticipant || chatJid;
          const queued = recordOfflineGroupViolation(chatJid, {
            id: `del_${targetId}`,
            messageKey: null,
            senderJid: normalizeOwnerDmJid(rawSender) || rawSender,
            rawSenderJid: rawSender,
            kind: 'antidelete',
            timestampMs: evTs,
            reason: 'Deleted message while offline',
            meta: {
              targetId,
              revokeParticipant,
              revokeParticipantPn,
              revokePushName,
            },
          });
          if (queued) this.scheduleOfflineReviewPrompt(sock, chatJid);
          return;
        }
        await hydrateOfflineDmReviewFromMongo(this.ownerUid);
        const queued = recordOfflineDmEvent(this.ownerUid, {
          id: `del_${targetId}`,
          kind: 'antidelete',
          chatJid,
          senderLabel,
          timestampMs: evTs,
          payload: {
            targetId,
            participant: revokeParticipant,
            participantPn: revokeParticipantPn,
            pushName: revokePushName,
          },
        });
        if (queued) this.scheduleOfflineDmReviewPrompt(sock);
        return;
      }
    }

    if (this.antiDeleteProcessedIds.has(targetId)) return;
    this.antiDeleteProcessedIds.add(targetId);
    if (this.antiDeleteProcessedIds.size > 1000) {
      const oldest = this.antiDeleteProcessedIds.values().next().value;
      if (oldest) this.antiDeleteProcessedIds.delete(oldest);
    }

    const isGroup = chatJid.endsWith('@g.us');
    if (isGroup) {
      const elected = await claimRandomGroupAction({
        groupJid: chatJid,
        kind: 'antidelete',
        eventKey: targetId,
        ownerUid: this.ownerUid,
      });
      if (!elected) return;
    }
    const groupName = isGroup
      ? this.groupNames.get(chatJid) ||
        (await this.resolveGroupLabel(sock, chatJid)).replace(/\s*\([^)]+@g\.us\)$/, '')
      : undefined;
    const chatLabel = isGroup ? groupName || chatJid : '1v1 Private Chat';

    const stored = this.getStoredMessage(chatJid, targetId);
    const storedKeyExtra = (stored?.key ?? {}) as {
      participantPn?: string;
      senderPn?: string;
      remoteJidAlt?: string;
    };

    const senderJid =
      (isGroup ? stored?.key?.participant || revokeParticipant : chatJid) ||
      revokeParticipant ||
      chatJid;
    const senderPn = isGroup
      ? storedKeyExtra.participantPn || storedKeyExtra.senderPn || revokeParticipantPn
      : storedKeyExtra.remoteJidAlt || storedKeyExtra.senderPn || revokeParticipantPn;

    const contact = this.lookupContactForSender(senderJid, senderPn);
    const senderInfo = resolveSenderDisplay({
      contact,
      pushName: stored?.pushName || revokePushName,
      participantPn: senderPn,
      senderJid,
    });

    const deletedAtLabel = this.formatTimestampShort(Date.now()) || new Date().toISOString();
    const sentAtLabel = this.formatTimestampShort(stored?.messageTimestamp);

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const primaryDmJid = ownerDmJid ?? ownerLidJid;
    const fallbackDmJid =
      ownerLidJid && primaryDmJid && ownerLidJid !== primaryDmJid ? ownerLidJid : null;

    if (!stored?.message) {
      this.pushAntiDeleteLog({
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        messageType: 'other',
        dmStatus: 'skipped',
        status: 'missing',
        error: 'Original message was not cached before deletion (sent before PHANTOM connected).',
      });
      return;
    }

    const content = extractDeletedContent(stored.message as Record<string, unknown>);
    let mediaBuffer: Buffer | null = null;
    let mediaFailedNote: string | undefined;
    let savedMediaRecord: DecryptedMediaRecord | null = null;

    if (content.downloadableType && content.mediaNodeKey && content.mediaNode) {
      try {
        mediaBuffer = await this.downloadAnyMediaBuffer(
          sock,
          stored,
          content.downloadableType,
          content.mediaNodeKey,
          content.mediaNode
        );

        if (
          content.downloadableType === 'image' ||
          content.downloadableType === 'video' ||
          content.downloadableType === 'audio' ||
          content.downloadableType === 'sticker'
        ) {
          const vivType: VivMediaType =
            content.downloadableType === 'sticker' ? 'image' : content.downloadableType;
          savedMediaRecord = await this.saveDecryptedMediaToWebsite({
            buffer: mediaBuffer,
            triggerWord: 'anti-delete',
            mediaType: vivType,
            mimetype: content.mimetype || (vivType === 'image' ? 'image/jpeg' : vivType === 'video' ? 'video/mp4' : 'audio/ogg; codecs=opus'),
            chatJid,
            chatLabel,
            senderJid: senderInfo.displayName,
            caption: content.caption,
          });
        }
      } catch (err) {
        mediaFailedNote = `Media file could not be downloaded (${
          err instanceof Error ? err.message : 'expired on WhatsApp'
        }).`;
      }
    }

    const reportText = buildAntiDeleteReport({
      senderName: senderInfo.displayName,
      senderPhone: senderInfo.phoneDisplay,
      senderUsername: senderInfo.username,
      isGroup,
      groupName,
      messageType: content.messageType,
      ptt: content.ptt,
      text: content.text,
      caption: content.caption,
      filename: content.filename,
      sentAtLabel,
      deletedAtLabel,
      mediaFailedNote,
    });

    if (!primaryDmJid) {
      this.pushAntiDeleteLog({
        ...(sentAtLabel ? { originalTimestamp: sentAtLabel } : {}),
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        messageType: content.messageType,
        textPreview: content.text?.slice(0, 140),
        caption: content.caption,
        ...(savedMediaRecord ? { mediaUrl: savedMediaRecord.mediaUrl } : {}),
        ...(content.mimetype ? { mimetype: content.mimetype } : {}),
        ...(content.filename ? { filename: content.filename } : {}),
        ...(mediaBuffer ? { sizeBytes: mediaBuffer.byteLength } : {}),
        dmStatus: 'skipped',
        dmError: 'Owner Self DM JID unavailable.',
        status: 'recovered',
      });
      return;
    }

    const sendToOwnerDm = async (
      payload: Parameters<WASocket['sendMessage']>[1]
    ): Promise<string> => {
      try {
        await sock.sendMessage(primaryDmJid, payload);
        return primaryDmJid;
      } catch (primaryErr) {
        if (fallbackDmJid) {
          await sock.sendMessage(fallbackDmJid, payload);
          return fallbackDmJid;
        }
        throw primaryErr;
      }
    };

    try {
      let deliveredTo = primaryDmJid;
      if (mediaBuffer && content.downloadableType === 'image') {
        deliveredTo = await sendToOwnerDm({
          image: mediaBuffer,
          mimetype: content.mimetype || 'image/jpeg',
          caption: reportText,
        });
      } else if (mediaBuffer && content.downloadableType === 'video') {
        deliveredTo = await sendToOwnerDm({
          video: mediaBuffer,
          mimetype: content.mimetype || 'video/mp4',
          caption: reportText,
        });
      } else if (mediaBuffer && content.downloadableType === 'document') {
        deliveredTo = await sendToOwnerDm({
          document: mediaBuffer,
          mimetype: content.mimetype || 'application/octet-stream',
          fileName: content.filename || 'deleted-file',
          caption: reportText,
        });
      } else if (mediaBuffer && content.downloadableType === 'audio') {
        deliveredTo = await sendToOwnerDm({
          audio: mediaBuffer,
          mimetype: content.mimetype || 'audio/ogg; codecs=opus',
          ptt: Boolean(content.ptt || content.mimetype?.toLowerCase().includes('ogg')),
        });
        await sock.sendMessage(deliveredTo, { text: reportText });
      } else if (mediaBuffer && content.downloadableType === 'sticker') {
        deliveredTo = await sendToOwnerDm({
          sticker: mediaBuffer,
        });
        await sock.sendMessage(deliveredTo, { text: reportText });
      } else {
        deliveredTo = await sendToOwnerDm({ text: reportText });
      }

      if (savedMediaRecord) {
        await this.updateDecryptedMediaStatus(savedMediaRecord.id, {
          dmStatus: 'sent',
          deliveredTo,
        });
      }

      this.pushAntiDeleteLog({
        ...(sentAtLabel ? { originalTimestamp: sentAtLabel } : {}),
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        messageType: content.messageType,
        textPreview: content.text?.slice(0, 140),
        caption: content.caption,
        ...(savedMediaRecord ? { mediaUrl: savedMediaRecord.mediaUrl } : {}),
        ...(content.mimetype ? { mimetype: content.mimetype } : {}),
        ...(content.filename ? { filename: content.filename } : {}),
        ...(mediaBuffer ? { sizeBytes: mediaBuffer.byteLength } : {}),
        dmStatus: 'sent',
        status: 'recovered',
      });
    } catch (err) {
      const dmError = err instanceof Error ? err.message : 'Failed to forward to Self DM.';
      if (savedMediaRecord) {
        await this.updateDecryptedMediaStatus(savedMediaRecord.id, {
          dmStatus: 'failed',
          dmError,
        });
      }
      this.pushAntiDeleteLog({
        ...(sentAtLabel ? { originalTimestamp: sentAtLabel } : {}),
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        messageType: content.messageType,
        textPreview: content.text?.slice(0, 140),
        caption: content.caption,
        ...(savedMediaRecord ? { mediaUrl: savedMediaRecord.mediaUrl } : {}),
        ...(content.mimetype ? { mimetype: content.mimetype } : {}),
        ...(content.filename ? { filename: content.filename } : {}),
        ...(mediaBuffer ? { sizeBytes: mediaBuffer.byteLength } : {}),
        dmStatus: 'failed',
        dmError,
        status: 'error',
        error: dmError,
      });
    }
  }

  private async reloadSavedConfigs(): Promise<void> {
    try {
      if (await fileExists(this.paths.AUTO_REACT_CONFIG_PATH)) {
        const rawConfig = await fs.readFile(this.paths.AUTO_REACT_CONFIG_PATH, 'utf8');
        const parsedConfig = JSON.parse(rawConfig) as Partial<AutoReactConfig>;
        const emojis = Array.isArray(parsedConfig?.emojis)
          ? parseEmojiPool(parsedConfig.emojis, MAX_AUTO_REACT_EMOJIS)
          : [];
        const groups: AutoReactConfig['groups'] = {};
        if (parsedConfig?.groups && typeof parsedConfig.groups === 'object') {
          for (const [jid, val] of Object.entries(parsedConfig.groups)) {
            if (!jid.endsWith('@g.us') || !val || typeof val !== 'object') continue;
            const entry = val as { enabled?: unknown; mode?: unknown };
            groups[jid] = {
              enabled: Boolean(entry.enabled),
              mode: entry.mode === 'reply_or_mention' ? 'reply_or_mention' : 'all',
            };
          }
        }
        const enabled =
          typeof parsedConfig?.enabled === 'boolean' ? parsedConfig.enabled : true;
        this.autoReactConfig = { enabled, emojis, groups };
      }
    } catch {
      // Ignore corrupt auto-react config
    }

    try {
      if (await fileExists(this.paths.CHANNEL_AUTO_REACT_CONFIG_PATH)) {
        const rawChConfig = await fs.readFile(
          this.paths.CHANNEL_AUTO_REACT_CONFIG_PATH,
          'utf8'
        );
        this.channelAutoReactConfig = sanitizeChannelAutoReactConfig(
          JSON.parse(rawChConfig)
        );
      }
    } catch {
      // Ignore corrupt channel auto-react config
    }

    try {
      if (await fileExists(this.paths.CHANNELS_CACHE_PATH)) {
        const rawChannels = await fs.readFile(this.paths.CHANNELS_CACHE_PATH, 'utf8');
        const parsed = JSON.parse(rawChannels);
        if (Array.isArray(parsed)) {
          this.channelMap.clear();
          for (const item of parsed) {
            if (item && typeof item === 'object') {
              const rec = item as Partial<FollowedChannelSummary>;
              this.recordFollowedChannel({
                jid: rec.jid,
                name: rec.name,
                subscribers: rec.subscribers,
                pictureUrl: rec.pictureUrl,
                description: rec.description,
                inviteCode: rec.inviteCode,
                muted: rec.muted,
                lastPostAt: rec.lastPostAt,
              });
            }
          }
          this.channels = sortChannelsForDisplay(Array.from(this.channelMap.values()));
        }
      }
    } catch {
      // Ignore corrupt channels cache
    }

    try {
      if (await fileExists(this.paths.ANTI_DELETE_CONFIG_PATH)) {
        const rawAd = await fs.readFile(this.paths.ANTI_DELETE_CONFIG_PATH, 'utf8');
        const parsedAd = JSON.parse(rawAd) as Partial<AntiDeleteConfig>;
        const groups: Record<string, boolean> = {};
        if (parsedAd?.groups && typeof parsedAd.groups === 'object') {
          for (const [jid, val] of Object.entries(parsedAd.groups)) {
            if (!jid.endsWith('@g.us')) continue;
            groups[jid] = Boolean(val);
          }
        }
        this.antiDeleteConfig = {
          directChatsEnabled: Boolean(parsedAd?.directChatsEnabled),
          groups,
        };
      }
    } catch {
      // Ignore corrupt anti-delete config
    }

    try {
      if (await fileExists(this.paths.ANTI_EDIT_CONFIG_PATH)) {
        const rawAe = await fs.readFile(this.paths.ANTI_EDIT_CONFIG_PATH, 'utf8');
        const parsedAe = JSON.parse(rawAe) as Partial<AntiEditConfig>;
        const groups: Record<string, boolean> = {};
        if (parsedAe?.groups && typeof parsedAe.groups === 'object') {
          for (const [jid, val] of Object.entries(parsedAe.groups)) {
            if (!jid.endsWith('@g.us')) continue;
            groups[jid] = Boolean(val);
          }
        }
        this.antiEditConfig = {
          directChatsEnabled: Boolean(parsedAe?.directChatsEnabled),
          groups,
        };
      }
    } catch {
      // Ignore corrupt anti-edit config
    }

    try {
      if (await fileExists(this.paths.STATUS_AUTOMATION_CONFIG_PATH)) {
        const rawSt = await fs.readFile(this.paths.STATUS_AUTOMATION_CONFIG_PATH, 'utf8');
        const parsedSt = JSON.parse(rawSt) as Partial<StatusAutomationConfig>;
        this.statusAutomationConfig = sanitizeStatusAutomationConfig(
          parsedSt,
          DEFAULT_STATUS_AUTOMATION_CONFIG
        );
      }
    } catch {
      // Ignore corrupt status automation config
    }

    try {
      if (await fileExists(this.paths.STATUS_HIDDEN_JIDS_PATH)) {
        const rawHidden = await fs.readFile(this.paths.STATUS_HIDDEN_JIDS_PATH, 'utf8');
        const parsedHidden = sanitizeExemptedHiddenJids(JSON.parse(rawHidden));
        this.statusHiddenJids = new Set(parsedHidden);
      }
    } catch {
      // Ignore corrupt hidden status JIDs cache
    }

    try {
      if (await fileExists(this.paths.STATUS_HIDDEN_EXEMPTIONS_PATH)) {
        const rawEx = await fs.readFile(this.paths.STATUS_HIDDEN_EXEMPTIONS_PATH, 'utf8');
        const parsedEx = sanitizeExemptedHiddenJids(JSON.parse(rawEx));
        this.statusHiddenExemptedJids = new Set(parsedEx);
      }
    } catch {
      // Ignore corrupt hidden status exemptions cache
    }
    if (this.statusHiddenJids.size > 0 || this.statusHiddenExemptedJids.size > 0) {
      this.rebuildHiddenStatusState();
    }

    try {
      if (await fileExists(this.paths.AUTO_REPLY_CONFIG_PATH)) {
        const rawAr = await fs.readFile(this.paths.AUTO_REPLY_CONFIG_PATH, 'utf8');
        this.autoReplyConfig = sanitizeAutoReplyConfig(JSON.parse(rawAr));
      }
    } catch {
      // Ignore corrupt auto-reply config
    }

    try {
      if (await fileExists(this.paths.GROUP_GREETINGS_CONFIG_PATH)) {
        const rawGg = await fs.readFile(this.paths.GROUP_GREETINGS_CONFIG_PATH, 'utf8');
        this.groupGreetingsConfig = sanitizeGroupGreetingsConfig(JSON.parse(rawGg));
      }
    } catch {
      // Ignore corrupt group greetings config
    }

    try {
      if (await fileExists(this.paths.GROUP_PARTICIPANTS_SNAPSHOT_PATH)) {
        const rawSnap = await fs.readFile(this.paths.GROUP_PARTICIPANTS_SNAPSHOT_PATH, 'utf8');
        const parsedSnap = JSON.parse(rawSnap) as Record<string, string[]>;
        if (parsedSnap && typeof parsedSnap === 'object') {
          this.groupParticipantsSnapshot = parsedSnap;
        }
      }
    } catch {
      // Ignore corrupt participant snapshot
    }

    try {
      if (await fileExists(this.paths.GREETING_LEDGER_PATH)) {
        const rawLedger = await fs.readFile(this.paths.GREETING_LEDGER_PATH, 'utf8');
        const parsedLedger = JSON.parse(rawLedger) as GreetingSyncLedgerEntry[];
        if (Array.isArray(parsedLedger)) {
          this.greetingLedger = pruneGreetingLedger(parsedLedger);
        }
      }
    } catch {
      // Ignore corrupt greeting ledger
    }

    try {
      if (await fileExists(this.paths.GREETING_LOGS_PATH)) {
        const rawGLogs = await fs.readFile(this.paths.GREETING_LOGS_PATH, 'utf8');
        const parsedGLogs = JSON.parse(rawGLogs) as GreetingLogEntry[];
        if (Array.isArray(parsedGLogs)) {
          this.greetingLogs = parsedGLogs.slice(0, MAX_GREETING_LOGS);
        }
      }
    } catch {
      // Ignore corrupt greeting logs
    }

    // Hydrate greeting queue, ledger & logs from MongoDB when configured so restarts never lose them
    if (isMongoAppStateConfigured() && this.ownerUid) {
      try {
        const remote = await mongoGetAppStateDoc(`greetings_state:${this.ownerUid}`);
        if (remote) {
          if (Array.isArray(remote.ledger)) {
            const merged = new Map<string, GreetingSyncLedgerEntry>();
            for (const item of [...this.greetingLedger, ...(remote.ledger as GreetingSyncLedgerEntry[])]) {
              if (!item || typeof item.key !== 'string' || typeof item.timestampMs !== 'number') continue;
              const prev = merged.get(item.key);
              if (!prev || item.timestampMs > prev.timestampMs) merged.set(item.key, item);
            }
            this.greetingLedger = pruneGreetingLedger(Array.from(merged.values()));
          }
          if (Array.isArray(remote.logs)) {
            const seenIds = new Set<string>();
            const combinedLogs: GreetingLogEntry[] = [];
            for (const item of [...this.greetingLogs, ...(remote.logs as GreetingLogEntry[])]) {
              if (!item || typeof item.id !== 'string' || seenIds.has(item.id)) continue;
              seenIds.add(item.id);
              combinedLogs.push(item);
            }
            combinedLogs.sort((a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || ''));
            this.greetingLogs = combinedLogs.slice(0, MAX_GREETING_LOGS);
          }
          if (Array.isArray(remote.pending)) {
            const nowMs = Date.now();
            const maxPendingAgeMs = 60 * 60 * 1000;
            for (const rawEvt of remote.pending as PendingGreetingEvent[]) {
              if (!rawEvt || !rawEvt.groupJid || !rawEvt.participantJid) continue;
              if (nowMs - Number(rawEvt.timestampMs || 0) > maxPendingAgeMs) continue;
              const exists = this.pendingGreetingEvents.some(
                (e) =>
                  e.groupJid === rawEvt.groupJid &&
                  e.action === rawEvt.action &&
                  normalizeAdminJid(e.participantJid) === normalizeAdminJid(rawEvt.participantJid)
              );
              if (!exists) this.pendingGreetingEvents.push(rawEvt);
            }
          }
        }
      } catch {
        // Non-fatal: continue with local greeting cache
      }
    }

    try {
      if (await fileExists(this.paths.OFFLINE_BACKUP_CONFIG_PATH)) {
        const rawBk = await fs.readFile(this.paths.OFFLINE_BACKUP_CONFIG_PATH, 'utf8');
        this.offlineBackupConfig = sanitizeOfflineBackupConfig(JSON.parse(rawBk));
      }
    } catch {
      // Ignore corrupt offline backup config
    }

    try {
      if (await fileExists(this.paths.GROUP_SECURITY_CONFIG_PATH)) {
        this.groupSecurityConfig = sanitizeGroupSecurityConfig(
          JSON.parse(await fs.readFile(this.paths.GROUP_SECURITY_CONFIG_PATH, 'utf8'))
        );
      }
    } catch {
      // Ignore corrupt group security config
    }

    // Hydrate persistent per-user toggles from Firestore so settings survive restarts/re-pairs
    const remoteUserConfig = await loadUserBotConfig(this.ownerUid);
    if (remoteUserConfig) {
      if (typeof remoteUserConfig.antiDeleteDirectEnabled === 'boolean') {
        this.antiDeleteConfig = {
          ...this.antiDeleteConfig,
          directChatsEnabled: remoteUserConfig.antiDeleteDirectEnabled,
        };
      }
      if (typeof remoteUserConfig.antiEditDirectEnabled === 'boolean') {
        this.antiEditConfig = {
          ...this.antiEditConfig,
          directChatsEnabled: remoteUserConfig.antiEditDirectEnabled,
        };
      }
      if (typeof remoteUserConfig.autoReactEnabled === 'boolean') {
        this.autoReactConfig = {
          ...this.autoReactConfig,
          enabled: remoteUserConfig.autoReactEnabled,
        };
      }
      if (Array.isArray(remoteUserConfig.autoReactEmojis)) {
        this.autoReactConfig = {
          ...this.autoReactConfig,
          emojis: remoteUserConfig.autoReactEmojis,
        };
      }
      if (remoteUserConfig.channelAutoReactConfig) {
        this.channelAutoReactConfig = sanitizeChannelAutoReactConfig(
          remoteUserConfig.channelAutoReactConfig
        );
      }
      if (remoteUserConfig.statusAutomationConfig) {
        this.statusAutomationConfig = sanitizeStatusAutomationConfig(
          remoteUserConfig.statusAutomationConfig,
          DEFAULT_STATUS_AUTOMATION_CONFIG
        );
      }
      if (Array.isArray(remoteUserConfig.statusHiddenExemptions)) {
        this.statusHiddenExemptedJids = new Set(
          sanitizeExemptedHiddenJids(remoteUserConfig.statusHiddenExemptions)
        );
        this.rebuildHiddenStatusState();
      }
      if (remoteUserConfig.autoReplyConfig) {
        this.autoReplyConfig = remoteUserConfig.autoReplyConfig;
      }
      if (remoteUserConfig.fakeTypingConfig) {
        this.fakeTypingConfig = sanitizeFakeTypingConfig(
          remoteUserConfig.fakeTypingConfig
        );
      } else {
        this.fakeTypingConfig = { ...DEFAULT_FAKE_TYPING_CONFIG };
      }
      if (remoteUserConfig.newYearWishConfig) {
        this.newYearWishConfig = sanitizeNewYearWishConfig(
          remoteUserConfig.newYearWishConfig
        );
      } else {
        this.newYearWishConfig = { ...DEFAULT_NEW_YEAR_WISH_CONFIG };
      }
      this.newYearWishSentContacts.clear();
      if (Array.isArray(remoteUserConfig.newYearWishSentJids2027V2)) {
        for (const jid of remoteUserConfig.newYearWishSentJids2027V2) {
          if (typeof jid === 'string' && jid.trim()) {
            this.newYearWishSentContacts.add(jid.trim().toLowerCase());
          }
        }
      }
      if (this.sock && (this.sock as { ws?: { isOpen?: boolean } }).ws?.isOpen) {
        if (this.fakeTypingConfig.onlineEnabled) {
          this.startFakeOnlineLoop(this.sock, this.sessionSeq, true);
        } else {
          this.stopFakeOnlineLoop();
          void this.sock.sendPresenceUpdate('unavailable').catch(() => {});
        }
      }
      if (remoteUserConfig.statusPrivacy) {
        this.statusPrivacyConfig = sanitizeStatusPrivacySettings(
          remoteUserConfig.statusPrivacy
        );
      }
    }

    // Reconcile Auto-Reply from the zero-Firestore HUD store (MongoDB + local JSON fallback)
    // so the user's active saved version (current or reverted previous slot) always survives restarts.
    try {
      const savedHud = await getUserAutoReplyHud(this.ownerUid);
      const activeHud = getActiveHudVersion(savedHud);
      if (activeHud) {
        const remoteCfg = remoteUserConfig?.autoReplyConfig;
        const remoteUpdatedMs = Date.parse(remoteUserConfig?.updatedAt || '');
        const hudUpdatedMs = Date.parse(savedHud.updatedAt || activeHud.savedAt || '');
        const hudIsNewer =
          Number.isFinite(hudUpdatedMs) &&
          (!Number.isFinite(remoteUpdatedMs) || hudUpdatedMs > remoteUpdatedMs);
        const workerLooksEmpty =
          this.autoReplyConfig.rules.length === 0 &&
          !this.autoReplyConfig.enabled &&
          (activeHud.rules.length > 0 || activeHud.enabled);
        if (!remoteCfg || hudIsNewer || workerLooksEmpty) {
          this.autoReplyConfig = sanitizeAutoReplyConfig({
            enabled: activeHud.enabled,
            rules: activeHud.rules,
          });
        }
      }
    } catch {
      // Non-fatal if HUD store is unavailable during cold boot
    }

    if (remoteUserConfig) {
      if (typeof remoteUserConfig.greetingsMasterEnabled === 'boolean') {
        this.groupGreetingsConfig = {
          ...this.groupGreetingsConfig,
          masterEnabled: remoteUserConfig.greetingsMasterEnabled,
        };
      }
      if (remoteUserConfig.offlineBackupConfig) {
        this.offlineBackupConfig = remoteUserConfig.offlineBackupConfig;
      }
      if (typeof remoteUserConfig.spamDelayMs === 'number') {
        const delayMs = clampSpamDelayMs(remoteUserConfig.spamDelayMs);
        this.spamSettings = { ...this.spamSettings, delayMs };
        this.spamStatus = { ...this.spamStatus, delayMs };
      }
      if (
        Array.isArray(remoteUserConfig.scheduledStatuses) &&
        remoteUserConfig.scheduledStatuses.length > 0 &&
        this.scheduledStatuses.length === 0
      ) {
        this.scheduledStatuses = remoteUserConfig.scheduledStatuses.slice(0, MAX_SCHEDULED_STATUSES);
      }
      if (typeof remoteUserConfig.vivAutoSendToDm === 'boolean') {
        this.vivAutoSendToDm = remoteUserConfig.vivAutoSendToDm;
      }
    }

    try {
      const vivSettingsPath = path.resolve(this.paths.AUTH_DIR, 'viv-settings.json');
      if (await fileExists(vivSettingsPath)) {
        const parsed = JSON.parse(await fs.readFile(vivSettingsPath, 'utf8')) as {
          vivAutoSendToDm?: boolean;
        };
        if (typeof parsed?.vivAutoSendToDm === 'boolean') {
          this.vivAutoSendToDm = parsed.vivAutoSendToDm;
        }
      }
    } catch {
      // Ignore corrupt viv-settings file
    }

    try {
      if (await fileExists(this.paths.GROUP_SECURITY_LOGS_PATH)) {
        const parsed = JSON.parse(await fs.readFile(this.paths.GROUP_SECURITY_LOGS_PATH, 'utf8'));
        if (Array.isArray(parsed)) {
          this.groupSecurityLogs = parsed.slice(0, MAX_GROUP_SECURITY_LOGS);
        }
      }
    } catch {
      // Ignore corrupt group security logs
    }

    try {
      if (await fileExists(this.paths.SCHEDULED_STATUSES_PATH)) {
        const parsed = JSON.parse(await fs.readFile(this.paths.SCHEDULED_STATUSES_PATH, 'utf8'));
        if (Array.isArray(parsed)) {
          this.scheduledStatuses = (parsed as ScheduledStatusItem[])
            .slice(0, MAX_SCHEDULED_STATUSES)
            .map((entry) =>
              entry && entry.status === 'posting'
                ? {
                    ...entry,
                    status: entry.scheduledFor ? 'pending' : 'awaiting_time',
                  }
                : entry
            );
        }
      }
    } catch {
      // Ignore corrupt scheduled statuses file
    }

    try {
      if (await fileExists(this.paths.SPAM_SETTINGS_PATH)) {
        const parsed = JSON.parse(await fs.readFile(this.paths.SPAM_SETTINGS_PATH, 'utf8')) as Partial<SpamSettings>;
        this.spamSettings = {
          delayMs: clampSpamDelayMs(Number(parsed.delayMs)),
          maxCount: DEFAULT_SPAM_SETTINGS.maxCount,
        };
        this.spamStatus = { ...this.spamStatus, delayMs: this.spamSettings.delayMs };
      }
    } catch {
      // Ignore corrupt spam settings
    }

    try {
      if (await fileExists(this.paths.LICENSE_CONFIG_PATH)) {
        this.licenseConfig = sanitizeLicenseConfig(
          JSON.parse(await fs.readFile(this.paths.LICENSE_CONFIG_PATH, 'utf8'))
        );
      }
    } catch {
      // Ignore corrupt license config
    }

    const mergeParsedContacts = (parsedContacts: {
      contacts?: Array<[string, ContactDirectoryEntry]>;
      lidToPn?: Array<[string, string]>;
      knownDirectChats?: Array<
        [string, { lastChatAt?: number; nameHint?: string; pushName?: string }]
      >;
    } | null | undefined) => {
      if (!parsedContacts || typeof parsedContacts !== 'object') return;
      if (Array.isArray(parsedContacts.contacts)) {
        for (const [jid, entry] of parsedContacts.contacts) {
          if (typeof jid === 'string' && entry && typeof entry === 'object') {
            const existing = this.contactDirectory.get(jid);
            this.contactDirectory.set(jid, existing ? { ...entry, ...existing } : entry);
          }
        }
      }
      if (Array.isArray(parsedContacts.lidToPn)) {
        for (const [lid, pn] of parsedContacts.lidToPn) {
          if (typeof lid === 'string' && typeof pn === 'string' && !this.lidToPn.has(lid)) {
            this.lidToPn.set(lid, pn);
          }
        }
      }
      if (Array.isArray(parsedContacts.knownDirectChats)) {
        for (const [jid, meta] of parsedContacts.knownDirectChats) {
          if (typeof jid === 'string' && meta && typeof meta === 'object') {
            const existing = this.knownDirectChats.get(jid);
            const nameHint =
              existing?.nameHint ||
              (typeof meta.nameHint === 'string' && meta.nameHint.trim()
                ? meta.nameHint.trim()
                : undefined);
            const pushName =
              existing?.pushName ||
              (typeof meta.pushName === 'string' && meta.pushName.trim()
                ? meta.pushName.trim()
                : undefined);
            this.knownDirectChats.set(jid, {
              lastChatAt: Math.max(existing?.lastChatAt || 0, Number(meta.lastChatAt || 0) || 0),
              ...(nameHint ? { nameHint } : {}),
              ...(pushName ? { pushName } : {}),
            });
          }
        }
      }
    };

    try {
      if (await fileExists(this.paths.CONTACTS_CACHE_PATH)) {
        const rawContacts = await fs.readFile(this.paths.CONTACTS_CACHE_PATH, 'utf8');
        mergeParsedContacts(JSON.parse(rawContacts));
      }
    } catch {
      // Ignore corrupt contacts cache
    }

    // Hydrate contacts & knownDirectChats from MongoDB so redeploys never lose broadcast users
    if (isMongoAppStateConfigured() && this.ownerUid) {
      try {
        const remoteContacts = await mongoGetAppStateDoc(`contacts_cache:${this.ownerUid}`);
        if (remoteContacts) {
          mergeParsedContacts(remoteContacts as Parameters<typeof mergeParsedContacts>[0]);
        }
      } catch {
        // Non-fatal if Mongo is temporarily unavailable during cold boot
      }
      void userDirectoryStore.ensureHydrated(this.ownerUid).catch(() => undefined);
    }
  }

  private async hasNewerCodeOnDisk(): Promise<boolean> {
    const watchFiles = [
      'server/baileysManager.ts',
      'server/mediaConverter.ts',
      'src/utils/vivParser.ts',
      'src/utils/autoReact.ts',
      'src/utils/tagAll.ts',
      'src/utils/antiDelete.ts',
      'src/utils/antiEdit.ts',
      'src/utils/statusAutomation.ts',
      'src/utils/autoReply.ts',
      'src/utils/groupGreetings.ts',
      'src/utils/offlineBackup.ts',
      'src/utils/sendStatus.ts',
      'src/utils/stickers.ts',
    ];
    for (const rel of watchFiles) {
      try {
        const stat = await fs.stat(path.resolve(process.cwd(), rel));
        if (stat.mtimeMs > this.loadedAtMs + 2000) {
          return true;
        }
      } catch {
        // Ignore missing files
      }
    }
    return false;
  }

  public async applyLiveUpdate(): Promise<{
    state: WhatsAppStateSnapshot;
    report: BotUpdateReport;
  }> {
    if (this.botUpdating) {
      const now = new Date().toISOString();
      return {
        state: this.getSnapshot(),
        report: {
          updatedAt: now,
          waVersion: this.currentWaVersion,
          previousWaVersion: this.currentWaVersion,
          waVersionChanged: false,
          socketSoftReconnected: false,
          groupsSynced: this.groups.length,
          contactsCount: this.contactDirectory.size,
          commandsActive: 6,
          sessionKeptAlive: this.isSocketLive(),
          diskCodeNewer: false,
          summary: 'Update already in progress...',
        },
      };
    }

    this.botUpdating = true;
    this.emitState();

    const previousWaVersion = this.currentWaVersion;
    let latestWaVersion: string | null = this.currentWaVersion;
    let waVersionChanged = false;
    let socketSoftReconnected = false;
    let sessionKeptAlive = this.isSocketLive();

    try {
      // 1. Reload persisted configs & contact directory without dropping auth or socket
      await this.reloadSavedConfigs();

      // 2. Check latest WhatsApp Web protocol version
      try {
        const latest = await fetchLatestBaileysVersion();
        if (Array.isArray(latest?.version) && latest.version.length === 3) {
          latestWaVersion = latest.version.join('.');
          waVersionChanged = Boolean(
            previousWaVersion && latestWaVersion !== previousWaVersion
          );
        }
      } catch {
        // Keep currentWaVersion if network lookup fails
      }

      // 3. Reconnect seamlessly with saved auth only if socket dropped or WA protocol changed
      if (this.hasSavedSession && !this.removedFromPhone) {
        const needsSoftReconnect = !this.isSocketLive() || waVersionChanged;
        if (needsSoftReconnect) {
          this.manualDisconnect = false;
          this.lastError = null;
          socketSoftReconnected = true;
          await this.startSocket({ mode: 'qr' });
          sessionKeptAlive = this.isSocketLive();
        } else {
          // Live in-place refresh: sync all groups, admin roles & participant PN/LID mappings
          await this.refreshGroups();
          sessionKeptAlive = this.isSocketLive();
        }
      }

      const diskCodeNewer = await this.hasNewerCodeOnDisk();
      const updatedAt = new Date().toISOString();

      const parts: string[] = [
        `Reloaded configs`,
        `${this.groups.length} groups synced`,
        `${this.contactDirectory.size} contacts cached`,
        `6 commands live`,
      ];
      if (latestWaVersion) {
        parts.push(
          waVersionChanged
            ? `WA updated ${previousWaVersion} → ${latestWaVersion}`
            : `WA v${latestWaVersion} current`
        );
      }
      if (socketSoftReconnected) {
        parts.push('reconnected with saved session (no re-pair)');
      } else if (sessionKeptAlive) {
        parts.push('session stayed connected');
      }
      if (diskCodeNewer) {
        parts.push('newer backend files detected on disk');
      }

      const summary = parts.join(' · ');
      this.lastBotUpdateAt = updatedAt;
      this.lastBotUpdateSummary = summary;

      return {
        state: this.getSnapshot(),
        report: {
          updatedAt,
          waVersion: latestWaVersion,
          previousWaVersion,
          waVersionChanged,
          socketSoftReconnected,
          groupsSynced: this.groups.length,
          contactsCount: this.contactDirectory.size,
          commandsActive: 6,
          sessionKeptAlive,
          diskCodeNewer,
          summary,
        },
      };
    } finally {
      this.botUpdating = false;
      this.emitState();
    }
  }

  private pushSendStatusLog(
    entry: Omit<SendStatusLogEntry, 'id' | 'timestamp'>
  ): void {
    const record: SendStatusLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.sendStatusLogs = [record, ...this.sendStatusLogs.slice(0, MAX_SEND_STATUS_LOGS - 1)];
    this.emitState();
  }

  private async handleSendStatusCommand(
    sock: WASocket,
    msg: WAMessage,
    rawText = ''
  ): Promise<void> {
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid;
    if (!msgId || !chatJid || !msg.message) return;

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );

    if (!this.isOwnerCommand(msg)) {
      return;
    }

    const quotedCtx = extractQuotedContext(msg.message);
    if (!quotedCtx.quotedMessage && !quotedCtx.stanzaId) {
      // Never intercept bare non-reply "send" messages
      return;
    }

    if (this.sendProcessedIds.has(msgId)) return;
    this.sendProcessedIds.add(msgId);
    if (this.sendProcessedIds.size > 500) {
      const oldest = this.sendProcessedIds.values().next().value;
      if (oldest) this.sendProcessedIds.delete(oldest);
    }

    // Edit trigger message in place with plain-text confirmation (keeps added words) — NEVER delete
    const remainderText = extractSendRemainderText(rawText);
    const editWithNote = async (note: string) => {
      const body = remainderText ? `${remainderText}\n\n${note}` : note;
      const edited = await this.editCommandReply(sock, chatJid, msg.key, body).catch(() => undefined);
      if (!edited) {
        const dmTarget = ownerDmJid || ownerLidJid;
        if (dmTarget && !chatJid.endsWith('@g.us') && dmTarget !== chatJid) {
          await sock.sendMessage(dmTarget, { text: body }).catch(() => undefined);
        }
      }
    };
    const editPromise = Promise.resolve();
    const triggerDeleted = false;

    const quotedRemoteJid = extractQuotedRemoteJid(msg.message);
    // Always deliver to the owner's own personal DM (not the sender's chat/group)
    const targetChatJid =
      ownerDmJid ||
      ownerLidJid ||
      resolveSendTargetJid({
        chatJid,
        quotedParticipant: quotedCtx.participant,
      });

    const resolveTargetLabel = (jid: string): string => {
      if (ownerDmJid && jid === ownerDmJid) return 'My DM';
      if (ownerLidJid && jid === ownerLidJid) return 'My DM';
      if (jid.endsWith('@g.us')) return this.groupNames.get(jid) || jid;
      const contact = this.lookupContactForSender(jid, null);
      return resolveSenderDisplay({ contact, senderJid: jid }).displayName;
    };

    if (!targetChatJid) {
      await editPromise;
      this.pushSendStatusLog({
        targetChatJid: chatJid,
        targetLabel: resolveTargetLabel(chatJid),
        contentType: 'other',
        triggerDeleted,
        status: 'error',
        error: 'Could not resolve your personal DM address.',
      });
      return;
    }

    const targetLabel = resolveTargetLabel(targetChatJid);

    const storedStatus =
      (quotedRemoteJid === 'status@broadcast'
        ? this.getStoredMessage('status@broadcast', quotedCtx.stanzaId)
        : null) || this.getStoredMessage(chatJid, quotedCtx.stanzaId);

    const bestMessage =
      storedStatus?.message &&
      (this.hasMessageMediaKey(storedStatus) || !quotedCtx.quotedMessage)
        ? (storedStatus.message as Record<string, unknown>)
        : mergeQuotedWithStoredMessage(
            quotedCtx.quotedMessage,
            (storedStatus?.message as Record<string, unknown> | undefined) ?? null
          ) ?? (quotedCtx.quotedMessage as Record<string, unknown> | null);

    const content = extractDeletedContent(bestMessage);
    const sourceMsgForDownload: WAMessage =
      storedStatus?.message
        ? storedStatus
        : {
            key: {
              remoteJid: quotedRemoteJid || chatJid,
              id: quotedCtx.stanzaId || msgId,
              fromMe: false,
              ...(quotedCtx.participant ? { participant: quotedCtx.participant } : {}),
            },
            message: bestMessage as proto.IMessage,
          };

    const previewText = (content.text || content.caption || '').trim();
    const preview =
      previewText.length > 80
        ? `${previewText.slice(0, 77)}...`
        : previewText || undefined;

    try {
      let sent: WAMessage | undefined;
      let sizeBytes: number | undefined;

      if (content.messageType === 'text' && content.text) {
        // Exact text untouched, zero extra bot description
        sent = await sock.sendMessage(targetChatJid, { text: content.text });
      } else if (content.downloadableType && content.mediaNodeKey && content.mediaNode) {
        const buffer = await this.downloadAnyMediaBuffer(
          sock,
          sourceMsgForDownload,
          content.downloadableType,
          content.mediaNodeKey,
          content.mediaNode
        );
        sizeBytes = buffer.byteLength;

        if (content.downloadableType === 'image') {
          sent = await sock.sendMessage(targetChatJid, {
            image: buffer,
            mimetype: content.mimetype || 'image/jpeg',
            ...(content.caption ? { caption: content.caption } : {}),
          });
        } else if (content.downloadableType === 'video') {
          sent = await sock.sendMessage(targetChatJid, {
            video: buffer,
            mimetype: content.mimetype || 'video/mp4',
            ...(content.caption ? { caption: content.caption } : {}),
          });
        } else if (content.downloadableType === 'audio') {
          sent = await sock.sendMessage(targetChatJid, {
            audio: buffer,
            mimetype: content.mimetype || 'audio/ogg; codecs=opus',
            ptt: Boolean(content.ptt || content.mimetype?.toLowerCase().includes('ogg')),
          });
        } else if (content.downloadableType === 'sticker') {
          sent = await sock.sendMessage(targetChatJid, { sticker: buffer });
        } else if (content.downloadableType === 'document') {
          sent = await sock.sendMessage(targetChatJid, {
            document: buffer,
            mimetype: content.mimetype || 'application/octet-stream',
            fileName: content.filename || 'file',
            ...(content.caption ? { caption: content.caption } : {}),
          });
        }
      } else {
        throw new Error('Could not read status content (unsupported or expired status).');
      }

      const sentId = sent?.key?.id;
      if (sentId) {
        this.sendSentIds.add(sentId);
        if (this.sendSentIds.size > 500) {
          const oldest = this.sendSentIds.values().next().value;
          if (oldest) this.sendSentIds.delete(oldest);
        }
      }

      await editWithNote('✅ Sent to your DM.');
      this.pushSendStatusLog({
        targetChatJid,
        targetLabel,
        contentType:
          content.messageType === 'contact' || content.messageType === 'location'
            ? 'other'
            : content.messageType,
        triggerDeleted,
        status: 'sent',
        ...(preview ? { preview } : {}),
        ...(sizeBytes ? { sizeBytes } : {}),
      });
    } catch (err) {
      const errMessage =
        err instanceof Error ? err.message : 'Failed to download or send message.';
      await editWithNote(`⚠️ ${errMessage}`);
      this.pushSendStatusLog({
        targetChatJid,
        targetLabel,
        contentType:
          content.messageType === 'contact' || content.messageType === 'location'
            ? 'other'
            : content.messageType,
        triggerDeleted,
        status: 'error',
        ...(preview ? { preview } : {}),
        error: errMessage,
      });
      if (ownerDmJid || ownerLidJid) {
        await sock
          .sendMessage((ownerDmJid || ownerLidJid) as string, {
            text: `❌ *send failed*\n${errMessage}`,
          })
          .catch(() => undefined);
      }
    }
  }

  private async persistAntiEditConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.ANTI_EDIT_CONFIG_PATH,
        JSON.stringify(this.antiEditConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistAntiEditLogs(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.ANTI_EDIT_LOGS_PATH,
        JSON.stringify(this.antiEditLogs),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistStatusAutomationConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.STATUS_AUTOMATION_CONFIG_PATH,
        JSON.stringify(this.statusAutomationConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private pushAntiEditLog(entry: Omit<AntiEditLogEntry, 'id' | 'timestamp'>): void {
    const record: AntiEditLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.antiEditLogs = [record, ...this.antiEditLogs.slice(0, MAX_ANTI_EDIT_LOGS - 1)];
    void this.persistAntiEditLogs();
    this.emitState();
  }

  private pushStatusAutomationLog(
    entry: Omit<StatusAutomationLogEntry, 'id' | 'timestamp'>
  ): void {
    const record: StatusAutomationLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.statusAutomationLogs = [
      record,
      ...this.statusAutomationLogs.slice(0, MAX_STATUS_AUTOMATION_LOGS - 1),
    ];
    this.emitState();
  }

  private pushStickerLog(entry: Omit<StickerLogEntry, 'id' | 'timestamp'>): void {
    const record: StickerLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.stickerLogs = [record, ...this.stickerLogs.slice(0, MAX_STICKER_LOGS - 1)];
    this.emitState();
  }

  public async updateAntiEditDirect(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    this.antiEditConfig = {
      ...this.antiEditConfig,
      directChatsEnabled: Boolean(enabled),
    };
    await this.persistAntiEditConfig();
    void saveUserBotConfigPatch(this.ownerUid, { antiEditDirectEnabled: Boolean(enabled) });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateAntiEditGroup(
    chatJid: string,
    enabled: boolean
  ): Promise<WhatsAppStateSnapshot> {
    if (!chatJid.endsWith('@g.us')) {
      throw new Error('Only group JIDs (@g.us) can be configured individually.');
    }
    this.antiEditConfig = {
      ...this.antiEditConfig,
      groups: {
        ...this.antiEditConfig.groups,
        [chatJid]: Boolean(enabled),
      },
    };
    await this.persistAntiEditConfig();
    void saveSharedGroupPatch(chatJid, { antiEditEnabled: Boolean(enabled) });
    this.emitState();
    return this.getSnapshot();
  }

  public async bulkUpdateAntiEditGroups(params: {
    jids: string[];
    enabled: boolean;
  }): Promise<
    WhatsAppStateSnapshot & {
      bulkResult: {
        requested: number;
        updated: number;
        failedJids: string[];
        warning?: string;
      };
    }
  > {
    const uniqueJids = Array.from(
      new Set(
        params.jids.filter(
          (jid): jid is string => typeof jid === 'string' && jid.endsWith('@g.us')
        )
      )
    );
    const nextGroups = { ...this.antiEditConfig.groups };
    const touched: Array<{ jid: string; patch: { antiEditEnabled: boolean } }> = [];
    for (const jid of uniqueJids) {
      nextGroups[jid] = Boolean(params.enabled);
      touched.push({ jid, patch: { antiEditEnabled: Boolean(params.enabled) } });
    }
    this.antiEditConfig = {
      ...this.antiEditConfig,
      groups: nextGroups,
    };
    await this.persistAntiEditConfig();
    const bulkResult = await this.persistBulkSharedGroupPatches(touched);
    this.emitState();
    return { ...this.getSnapshot(), bulkResult };
  }

  public async updateStatusAutomation(
    patch: Partial<StatusAutomationConfig>
  ): Promise<WhatsAppStateSnapshot> {
    const prevView = this.statusAutomationConfig.autoViewEnabled;
    const prevLike = this.statusAutomationConfig.autoLikeEnabled;
    this.statusAutomationConfig = sanitizeStatusAutomationConfig(
      patch,
      this.statusAutomationConfig
    );
    await this.persistStatusAutomationConfig();
    void saveUserBotConfigPatch(this.ownerUid, {
      statusAutomationConfig: this.statusAutomationConfig,
    });

    // Whenever user turns Auto-View or Auto-Like ON, immediately scan real WhatsApp hidden statuses
    const turnedOn =
      (!prevView && this.statusAutomationConfig.autoViewEnabled) ||
      (!prevLike && this.statusAutomationConfig.autoLikeEnabled);
    if (turnedOn && this.isSocketLive()) {
      void this.scanHiddenStatuses(true);
    }

    this.emitState();
    return this.getSnapshot();
  }

  private getContactAliases(jid: string, extraPn?: string | null): string[] {
    const out = new Set<string>();
    const norm = normalizeStatusContactJid(jid);
    if (norm) out.add(norm);
    const normPn = normalizeStatusContactJid(extraPn);
    if (normPn) out.add(normPn);
    for (const candidate of [...out]) {
      const mappedPn = this.lidToPn.get(candidate);
      if (mappedPn) {
        const mp = normalizeStatusContactJid(mappedPn);
        if (mp) out.add(mp);
      }
      for (const [lid, pn] of this.lidToPn.entries()) {
        if (normalizeStatusContactJid(pn) === candidate) {
          const ml = normalizeStatusContactJid(lid);
          if (ml) out.add(ml);
        }
      }
    }
    return [...out];
  }

  private isPosterStatusHidden(posterJid: string, posterPn?: string | null): boolean {
    if (!posterJid || this.statusHiddenJids.size === 0) return false;
    return isPosterHiddenFromAutomation({
      candidateJids: this.getContactAliases(posterJid, posterPn),
      whatsappHiddenJids: this.statusHiddenJids,
      exemptedJids: this.statusHiddenExemptedJids,
    });
  }

  private mergeContactEntriesForAliases(aliases: string[]): ContactDirectoryEntry | null {
    let name: string | undefined;
    let verifiedName: string | undefined;
    let notify: string | undefined;
    let username: string | undefined;
    let phoneNumber: string | undefined;
    let lid: string | undefined;
    let found = false;

    for (const alias of aliases) {
      const entry = this.contactDirectory.get(alias);
      if (!entry) continue;
      found = true;
      if (!name && entry.name) name = entry.name;
      if (!verifiedName && entry.verifiedName) verifiedName = entry.verifiedName;
      if (!notify && entry.notify) notify = entry.notify;
      if (!username && entry.username) username = entry.username;
      if (!phoneNumber && entry.phoneNumber) phoneNumber = entry.phoneNumber;
      if (!lid && entry.lid) lid = entry.lid;
    }

    if (!found) return null;
    return {
      ...(name ? { name } : {}),
      ...(verifiedName ? { verifiedName } : {}),
      ...(notify ? { notify } : {}),
      ...(username ? { username } : {}),
      ...(phoneNumber ? { phoneNumber } : {}),
      ...(lid ? { lid } : {}),
    };
  }

  private recordHiddenStatusActivity(posterJid: string, posterPn?: string | null): void {
    const now = Date.now();
    for (const alias of this.getContactAliases(posterJid, posterPn)) {
      this.statusHiddenLastSeenAtMs.set(alias, now);
    }
    if (this.statusHiddenLastSeenAtMs.size > 1000) {
      const cutoff = now - STATUS_EXPIRY_MS;
      for (const [k, ts] of this.statusHiddenLastSeenAtMs.entries()) {
        if (ts < cutoff) this.statusHiddenLastSeenAtMs.delete(k);
      }
    }
  }

  private rebuildHiddenStatusState(
    overrides?: Partial<Pick<HiddenStatusState, 'scanning' | 'lastScannedAt' | 'scanError'>>
  ): void {
    const contacts: HiddenStatusContact[] = [];
    const seen = new Set<string>();
    const now = Date.now();

    for (const rawJid of this.statusHiddenJids) {
      const norm = normalizeStatusContactJid(rawJid);
      if (!norm || seen.has(norm)) continue;

      const aliases = this.getContactAliases(norm);
      if (aliases.some((a) => seen.has(a))) continue;
      // Mark ALL PN/LID aliases as seen so the same contact never appears twice
      for (const a of aliases) seen.add(a);

      const phoneJid = aliases.find((a) => a.endsWith('@s.whatsapp.net'));
      const lidJid = aliases.find((a) => a.endsWith('@lid'));
      const contact =
        this.mergeContactEntriesForAliases(aliases) ??
        this.lookupContactForSender(norm, phoneJid ?? null);
      const display = resolveSenderDisplay({
        contact,
        participantPn: phoneJid ?? null,
        senderJid: phoneJid ?? null,
      });

      const hasSavedName = Boolean(
        contact?.name?.trim() ||
          contact?.verifiedName?.trim() ||
          contact?.notify?.trim() ||
          contact?.username?.trim()
      );
      // Never leak raw @lid / internal numeric IDs as displayName or phoneDisplay
      const safePhoneDisplay =
        display.phoneDisplay && display.phoneDisplay.startsWith('+')
          ? display.phoneDisplay
          : undefined;
      const safeDisplayName = hasSavedName
        ? display.displayName
        : safePhoneDisplay || 'Hidden contact';
      const hasActiveStatus = aliases.some((a) => {
        const ts = this.statusHiddenLastSeenAtMs.get(a);
        return typeof ts === 'number' && now - ts < STATUS_EXPIRY_MS;
      });
      const exempted = aliases.some((a) => this.statusHiddenExemptedJids.has(a));

      contacts.push({
        jid: phoneJid ?? norm,
        ...(phoneJid ? { phoneJid } : {}),
        ...(lidJid ? { lidJid } : {}),
        displayName: safeDisplayName,
        ...(safePhoneDisplay ? { phoneDisplay: safePhoneDisplay } : {}),
        hasSavedName,
        hasActiveStatus,
        exempted,
      });
    }

    const diagnostics = this.statusHiddenDiagnostics
      ? {
          ...this.statusHiddenDiagnostics,
          activeHiddenSetSize: this.statusHiddenJids.size,
          exemptedCount: this.statusHiddenExemptedJids.size,
          recentDecisions: [...this.statusHiddenRecentDecisions],
          rawLogLines: this.buildHiddenStatusRawLogLines(this.statusHiddenDiagnostics),
        }
      : this.statusHiddenRecentDecisions.length > 0
        ? this.buildEmptyHiddenStatusDiagnostics()
        : null;

    this.statusHiddenState = buildHiddenStatusStateSummary({
      contacts,
      exemptedJids: [...this.statusHiddenExemptedJids],
      scanning: overrides?.scanning ?? this.statusHiddenState.scanning,
      lastScannedAt: overrides?.lastScannedAt ?? this.statusHiddenState.lastScannedAt,
      scanError: overrides?.scanError !== undefined ? overrides.scanError : this.statusHiddenState.scanError,
      diagnostics,
    });
  }

  private maskDiagJid(raw?: string | null): string {
    const norm = normalizeStatusContactJid(raw);
    if (!norm) return 'none';
    const [user, domain] = norm.split('@');
    if (!user || !domain) return norm;
    if (user.length <= 6) return `${user}@${domain}`;
    return `${user.slice(0, 4)}***${user.slice(-3)}@${domain}`;
  }

  private buildEmptyHiddenStatusDiagnostics(): HiddenStatusScanDiagnostics {
    const base: HiddenStatusScanDiagnostics = {
      scannedAt: this.statusHiddenState.lastScannedAt || new Date().toISOString(),
      durationMs: 0,
      availableKeyCount: 0,
      rateLimited: false,
      preservedPreviousList: false,
      mergedPartialScan: false,
      discoveredCount: this.statusHiddenJids.size,
      activeHiddenSetSize: this.statusHiddenJids.size,
      pnCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@s.whatsapp.net')).length,
      lidCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@lid')).length,
      exemptedCount: this.statusHiddenExemptedJids.size,
      mediaHost: null,
      collections: [],
      recentDecisions: [...this.statusHiddenRecentDecisions],
      rawLogLines: [],
    };
    base.rawLogLines = this.buildHiddenStatusRawLogLines(base);
    return base;
  }

  private buildHiddenStatusRawLogLines(diag: HiddenStatusScanDiagnostics): string[] {
    const lines: string[] = [];
    lines.push(
      `[scan] at=${diag.scannedAt} dur=${diag.durationMs}ms keysOnDisk=${diag.availableKeyCount} mediaHost=${diag.mediaHost || 'default'}`
    );
    lines.push(
      `[result] discovered=${diag.discoveredCount} activeHiddenSet=${diag.activeHiddenSetSize} (pn=${diag.pnCount}, lid=${diag.lidCount}) exempted=${diag.exemptedCount} rateLimited=${diag.rateLimited} mergedPartial=${diag.mergedPartialScan} preservedPrev=${diag.preservedPreviousList}`
    );
    if (diag.keyRequestStatus) {
      const kr = diag.keyRequestStatus;
      lines.push(
        `[key-request] attempted=${kr.attempted} sent=${kr.requestedIds.length} skippedCooldown=${kr.skippedCooldownIds.length}${kr.msgId ? ` msgId=${kr.msgId}` : ''}${kr.sentAt ? ` at=${kr.sentAt.slice(11, 19)}` : ''}${kr.error ? ` error=${kr.error}` : ''}`
      );
      if (kr.requestedIds.length > 0) {
        lines.push(`  requestedIds=[${kr.requestedIds.join(', ')}]`);
      }
      if (kr.skippedCooldownIds.length > 0) {
        lines.push(`  cooldownIds=[${kr.skippedCooldownIds.join(', ')}]`);
      }
    }
    if (diag.lastKeyShareAt && diag.lastKeyShareId) {
      lines.push(
        `[last-key-share] at=${diag.lastKeyShareAt.slice(11, 19)} keyId=${diag.lastKeyShareId}`
      );
    }
    for (const c of diag.collections) {
      lines.push(
        `[col:${c.name}] status=${c.status} ver=${c.finalVersion} pages=${c.pagesFetched} more=${c.hasMorePatches} snapRecs=${c.snapshotRecords} patches=${c.patchCount}(muts=${c.patchMutations},ext=${c.externalPatchDownloads}) decoded=${c.decodedCount} missKey=${c.missingKeyCount} decErr=${c.decryptErrorCount} statusMuteHits=${c.statusMuteMatches}`
      );
      if (c.missingKeyIds.length > 0) {
        lines.push(`  missingKeys=[${c.missingKeyIds.join(', ')}]`);
      }
      if (c.error) {
        lines.push(`  error=${c.error}`);
      }
      const topIndexes = Object.entries(c.indexCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([k, v]) => `${k}:${v}`);
      if (topIndexes.length > 0) {
        lines.push(`  indexes={${topIndexes.join(', ')}}`);
      }
      const topActions = Object.entries(c.actionKeyCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([k, v]) => `${k}:${v}`);
      if (topActions.length > 0) {
        lines.push(`  actions={${topActions.join(', ')}}`);
      }
    }
    if (this.statusHiddenRecentDecisions.length > 0) {
      lines.push('[recent-status-decisions]');
      for (const d of this.statusHiddenRecentDecisions.slice(0, 10)) {
        lines.push(
          `  ${d.at.slice(11, 19)} | ${d.decision} | ${d.kind} | jid=${d.posterJid}${d.posterPn ? ` pn=${d.posterPn}` : ''} | aliases=${d.aliasCount} lidMapped=${d.lidMapped} hiddenSet=${d.hiddenSetSize}`
        );
      }
    }
    return lines;
  }

  private recordHiddenStatusDecision(params: {
    kind: 'broadcast' | 'group_status' | 'status_mention';
    decision: 'SKIP_HIDDEN' | 'ALLOW_EXEMPT' | 'ALLOW_NOT_HIDDEN';
    posterJid: string;
    posterPn?: string | null;
    aliasCount: number;
    lidMapped: boolean;
  }): void {
    this.statusHiddenRecentDecisions.unshift({
      at: new Date().toISOString(),
      kind: params.kind,
      decision: params.decision,
      posterJid: this.maskDiagJid(params.posterJid),
      ...(params.posterPn ? { posterPn: this.maskDiagJid(params.posterPn) } : {}),
      aliasCount: params.aliasCount,
      lidMapped: params.lidMapped,
      hiddenSetSize: this.statusHiddenJids.size,
    });
    if (this.statusHiddenRecentDecisions.length > 15) {
      this.statusHiddenRecentDecisions.length = 15;
    }
    if (this.statusHiddenDiagnostics) {
      this.statusHiddenDiagnostics.recentDecisions = [...this.statusHiddenRecentDecisions];
      this.statusHiddenDiagnostics.rawLogLines = this.buildHiddenStatusRawLogLines(
        this.statusHiddenDiagnostics
      );
    }
  }

  private async persistStatusHiddenJids(): Promise<void> {
    const list = sanitizeExemptedHiddenJids([...this.statusHiddenJids]);
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.STATUS_HIDDEN_JIDS_PATH,
        JSON.stringify(list, null, 2),
        'utf8'
      );
    } catch {
      // Non-fatal disk cache write failure
    }
  }

  private async persistStatusHiddenExemptions(): Promise<void> {
    const list = sanitizeExemptedHiddenJids([...this.statusHiddenExemptedJids]);
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.STATUS_HIDDEN_EXEMPTIONS_PATH,
        JSON.stringify(list, null, 2),
        'utf8'
      );
    } catch {
      // Non-fatal disk cache write failure
    }
    await saveUserBotConfigPatch(this.ownerUid, { statusHiddenExemptions: list });
  }

  private pruneHiddenPendingStatuses(): void {
    if (this.statusHiddenJids.size === 0 || this.pendingStatuses.length === 0) return;
    const kept: PendingStatusItem[] = [];
    for (const item of this.pendingStatuses) {
      if (this.isPosterStatusHidden(item.posterJid)) {
        this.pendingStatusMessages.delete(item.id);
        continue;
      }
      kept.push(item);
    }
    this.pendingStatuses = kept;
  }

  /**
   * Read-only scan of WhatsApp's App State Sync collections (`regular_high`, `regular_low`,
   * and `regular`) to read `SyncActionValue.userStatusMuteAction` (index `userStatusMute`).
   * Never modifies Baileys' saved LTHash or app-state-sync-version.
   */
  public async scanHiddenStatuses(
    force = false,
    options?: { maxPages?: number }
  ): Promise<WhatsAppStateSnapshot> {
    if (this.statusHiddenScanPromise && !force) {
      await this.statusHiddenScanPromise;
      return this.getSnapshot();
    }
    const maxPages =
      typeof options?.maxPages === 'number' && options.maxPages > 0
        ? Math.min(STATUS_SYNC_MAX_APP_STATE_PAGES, Math.floor(options.maxPages))
        : STATUS_SYNC_MAX_APP_STATE_PAGES;
    const sock = this.sock;
    const authKeys = this.authKeys;
    if (!sock || !this.isSocketLive() || !authKeys) {
      this.rebuildHiddenStatusState({
        scanning: false,
        scanError: force ? 'Connect WhatsApp first to scan hidden statuses.' : this.statusHiddenState.scanError,
      });
      this.emitState();
      return this.getSnapshot();
    }

    const run = async () => {
      const scanStartedAtMs = Date.now();
      this.rebuildHiddenStatusState({ scanning: true, scanError: null });
      this.emitState();

      const collectionDiagnostics: HiddenStatusCollectionDiagnostic[] = [];
      let availableKeyCount = 0;
      let mediaHost: string | null = null;
      let rateLimited = false;
      let preservedPreviousList = false;
      let mergedPartialScan = false;

      try {
        try {
          const authFiles = await fs.readdir(this.paths.AUTH_DIR);
          availableKeyCount = authFiles.filter((f) => f.startsWith('app-state-sync-key-')).length;
        } catch {
          availableKeyCount = 0;
        }

        const keyCache = new Map<string, proto.Message.IAppStateSyncKeyData | null>();
        const getAppStateSyncKey = async (id: string) => {
          if (keyCache.has(id)) {
            return keyCache.get(id) ?? undefined;
          }
          // Mirror Baileys app-state.ts: also check rotated key versions (.1, .2, .3)
          const versionIds = [id, `${id}.1`, `${id}.2`, `${id}.3`];
          const res = await authKeys.get('app-state-sync-key', versionIds);
          const raw = versionIds.map((vid) => res[vid]).find((v) => Boolean(v));
          if (!raw) {
            keyCache.set(id, null);
            return undefined;
          }
          const decoded =
            raw instanceof proto.Message.AppStateSyncKeyData
              ? raw
              : proto.Message.AppStateSyncKeyData.fromObject(raw);
          keyCache.set(id, decoded);
          return decoded;
        };

        const rawMediaHost = (sock as unknown as { getMediaHost?: () => string }).getMediaHost?.();
        mediaHost = typeof rawMediaHost === 'string' && rawMediaHost.trim() ? rawMediaHost.trim() : null;

        const collectionsToScan = [
          'regular_high',
          'regular_low',
          'regular',
          'critical_unblock_low',
          'critical_block',
        ] as const;
        const hiddenCandidateCollections = new Set<string>([
          'regular_high',
          'regular_low',
          'regular',
          'critical_block',
        ]);
        const discoveredMuted = new Set<string>();
        const discoveredUnmuted = new Set<string>();
        const missingKeyCollections: string[] = [];
        const otherCollectionErrors: string[] = [];
        let hiddenCollectionsHadErrorOrMissing = false;
        let hiddenCollectionsDecodedAny = false;
        let syncedContactsCount = 0;
        let syncedStatusPrivacy: StatusPrivacySettings | null = null;

        const bumpCount = (map: Record<string, number>, key: string) => {
          map[key] = (map[key] ?? 0) + 1;
        };

        const extractMissingKeyId = (errMsg: string): string | null => {
          const m = errMsg.match(/failed to find key\s+["']([^"']+)["']/i);
          return m?.[1] ?? null;
        };

        const decodeSingleRecordList = async (
          records: Array<proto.ISyncdMutation | proto.ISyncdRecord>,
          colDiag: HiddenStatusCollectionDiagnostic,
          missingKeyIdSet: Set<string>,
          collectedMutations: UserStatusMuteMutationLike[]
        ) => {
          const scratchState = newLTHashState();
          for (const rec of records) {
            try {
              await decodeSyncdMutations(
                [rec],
                scratchState,
                getAppStateSyncKey,
                (mutation) => {
                  colDiag.decodedCount++;
                  const mutLike = mutation as unknown as UserStatusMuteMutationLike;
                  collectedMutations.push(mutLike);
                  const meta = inspectAppStateMutationMeta(mutLike);
                  if (meta.indexName) bumpCount(colDiag.indexCounts, meta.indexName);
                  for (const ak of meta.actionKeys) {
                    bumpCount(colDiag.actionKeyCounts, ak);
                  }
                },
                false
              );
            } catch (recErr) {
              const recMsg = recErr instanceof Error ? recErr.message : String(recErr);
              if (
                isMissingKeyError(recErr) ||
                /failed to find key\s+["'][^"']+["']\s+to decode/i.test(recMsg)
              ) {
                colDiag.missingKeyCount++;
                const keyId = extractMissingKeyId(recMsg);
                if (keyId) missingKeyIdSet.add(keyId);
              } else {
                colDiag.decryptErrorCount++;
              }
            }
          }
        };

        let keyRequestStatus: HiddenStatusKeyRequestStatus | null = null;
        const finalizeDiag = (extraError?: string | null) => {
          const diag: HiddenStatusScanDiagnostics = {
            scannedAt: new Date().toISOString(),
            durationMs: Date.now() - scanStartedAtMs,
            availableKeyCount,
            rateLimited,
            preservedPreviousList,
            mergedPartialScan,
            discoveredCount: discoveredMuted.size,
            activeHiddenSetSize: this.statusHiddenJids.size,
            pnCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@s.whatsapp.net')).length,
            lidCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@lid')).length,
            exemptedCount: this.statusHiddenExemptedJids.size,
            mediaHost,
            keyRequestStatus,
            lastKeyShareAt: this.lastAppStateKeyShareInfo?.at ?? null,
            lastKeyShareId: this.lastAppStateKeyShareInfo?.keyId ?? null,
            collections: collectionDiagnostics,
            recentDecisions: [...this.statusHiddenRecentDecisions],
            rawLogLines: [],
          };
          diag.rawLogLines = this.buildHiddenStatusRawLogLines(diag);
          this.statusHiddenDiagnostics = diag;
          console.log(
            `[hidden-status] RAW SCAN REPORT (${this.ownerUid})\n${diag.rawLogLines.join('\n')}`
          );
          void extraError;
        };

        if (this.isRateLimitBackoffActive()) {
          rateLimited = true;
          preservedPreviousList = this.statusHiddenJids.size > 0;
          finalizeDiag('rate-limit-backoff');
          this.rebuildHiddenStatusState({
            scanning: false,
            scanError:
              'WhatsApp is temporarily rate-limiting requests. Please wait a moment and tap Refresh.',
          });
          return;
        }

        for (const collectionName of collectionsToScan) {
          const colDiag: HiddenStatusCollectionDiagnostic = {
            name: collectionName,
            status: 'empty',
            pagesFetched: 0,
            finalVersion: 0,
            hasMorePatches: false,
            snapshotRecords: 0,
            patchCount: 0,
            patchMutations: 0,
            externalPatchDownloads: 0,
            decodedCount: 0,
            missingKeyCount: 0,
            missingKeyIds: [],
            decryptErrorCount: 0,
            statusMuteMatches: 0,
            indexCounts: {},
            actionKeyCounts: {},
          };
          const missingKeyIdSet = new Set<string>();
          collectionDiagnostics.push(colDiag);

          try {
            const collectedMutations: UserStatusMuteMutationLike[] = [];
            let version = 0;

            for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
              const prevVersion = version;
              const reply = await sock.query({
                tag: 'iq',
                attrs: { to: 's.whatsapp.net', xmlns: 'w:sync:app:state', type: 'set' },
                content: [
                  {
                    tag: 'sync',
                    attrs: {},
                    content: [
                      {
                        tag: 'collection',
                        attrs: {
                          name: collectionName,
                          version: String(version),
                          return_snapshot: String(pageIdx === 0 && version === 0),
                        },
                      },
                    ],
                  },
                ],
              });
              colDiag.pagesFetched++;

              // extractSyncdPatches does NOT throw on <collection type="error"> nodes
              type SyncNodeLike = {
                tag?: string;
                attrs?: Record<string, string>;
                content?: unknown;
              };
              const syncChildren: SyncNodeLike[] = Array.isArray(reply?.content)
                ? (reply.content as SyncNodeLike[])
                : [];
              const syncNode = syncChildren.find((n) => n && typeof n === 'object' && n.tag === 'sync');
              const colChildren: SyncNodeLike[] =
                syncNode && typeof syncNode === 'object' && Array.isArray(syncNode.content)
                  ? (syncNode.content as SyncNodeLike[])
                  : [];
              const colNode = colChildren.find(
                (n) =>
                  n &&
                  typeof n === 'object' &&
                  n.tag === 'collection' &&
                  n.attrs?.name === collectionName
              );
              if (colNode?.attrs?.type === 'error') {
                const errNode = Array.isArray(colNode.content)
                  ? (colNode.content as SyncNodeLike[]).find(
                      (c) => c && typeof c === 'object' && c.tag === 'error'
                    )
                  : null;
                const code = errNode?.attrs?.code || 'unknown';
                const text = errNode?.attrs?.text || 'error';
                throw new Error(`${collectionName} sync rejected (${code}: ${text})`);
              }

              const nodeVer = Number(colNode?.attrs?.version ?? NaN);
              if (Number.isFinite(nodeVer) && nodeVer > version) {
                version = nodeVer;
              }

              const extracted = await extractSyncdPatches(reply, {}, mediaHost ?? undefined);
              const page = extracted?.[collectionName];
              if (!page) break;
              colDiag.hasMorePatches = Boolean(page.hasMorePatches);

              if (page.snapshot) {
                const snapVer = Number(page.snapshot.version?.version ?? NaN);
                if (Number.isFinite(snapVer) && snapVer > version) {
                  version = snapVer;
                }
                const snapRecords = Array.isArray(page.snapshot.records)
                  ? page.snapshot.records
                  : [];
                colDiag.snapshotRecords += snapRecords.length;
                await decodeSingleRecordList(
                  snapRecords,
                  colDiag,
                  missingKeyIdSet,
                  collectedMutations
                );
              }

              if (Array.isArray(page.patches) && page.patches.length > 0) {
                colDiag.patchCount += page.patches.length;
                for (const syncd of page.patches) {
                  const patchVer = Number(syncd.version?.version ?? NaN);
                  if (Number.isFinite(patchVer) && patchVer > version) {
                    version = patchVer;
                  }
                  const patchMuts: proto.ISyncdMutation[] = Array.isArray(syncd.mutations)
                    ? [...syncd.mutations]
                    : [];
                  if (syncd.externalMutations) {
                    try {
                      const ext = await downloadExternalPatch(
                        syncd.externalMutations,
                        {},
                        mediaHost ?? undefined
                      );
                      colDiag.externalPatchDownloads++;
                      if (Array.isArray(ext?.mutations)) {
                        patchMuts.push(...ext.mutations);
                      }
                    } catch (extErr) {
                      colDiag.decryptErrorCount++;
                      if (!colDiag.error) {
                        colDiag.error = `externalPatch: ${
                          extErr instanceof Error ? extErr.message : String(extErr)
                        }`;
                      }
                    }
                  }
                  colDiag.patchMutations += patchMuts.length;
                  if (patchMuts.length > 0) {
                    await decodeSingleRecordList(
                      patchMuts,
                      colDiag,
                      missingKeyIdSet,
                      collectedMutations
                    );
                  }
                }
              }

              if (!page.hasMorePatches || (pageIdx > 0 && version === prevVersion)) break;
            }

            colDiag.finalVersion = version;
            colDiag.missingKeyIds = [...missingKeyIdSet].slice(0, 20);

            if (colDiag.missingKeyCount > 0) {
              missingKeyCollections.push(
                `${collectionName}: ${colDiag.missingKeyCount} record(s) missing key(s) [${colDiag.missingKeyIds.join(', ')}]`
              );
            }

            if (colDiag.decodedCount > 0 && colDiag.missingKeyCount === 0 && !colDiag.error) {
              colDiag.status = 'ok';
            } else if (colDiag.decodedCount > 0) {
              colDiag.status = 'partial';
            } else if (colDiag.missingKeyCount > 0 || colDiag.error) {
              colDiag.status = 'error';
            } else {
              colDiag.status = 'empty';
            }

            if (hiddenCandidateCollections.has(collectionName)) {
              if (colDiag.decodedCount > 0) hiddenCollectionsDecodedAny = true;
              if (colDiag.missingKeyCount > 0 || colDiag.error || colDiag.hasMorePatches) {
                hiddenCollectionsHadErrorOrMissing = true;
              }
            }

            // Hydrate exact saved WhatsApp contact names & LID↔PN pairs from contactAction/lidContactAction
            const contactRecords = extractContactRecordsFromMutations(collectedMutations);
            for (const rec of contactRecords) {
              this.recordContactEntry(rec);
              syncedContactsCount++;
            }

            // Extract live WhatsApp Status Privacy rule (My contacts / Except / Only share with / Custom list)
            const privacyFromCol = extractStatusPrivacyFromMutations(collectedMutations);
            if (privacyFromCol) {
              syncedStatusPrivacy = privacyFromCol;
            }

            if (collectionName !== 'critical_unblock_low') {
              const changes = extractUserStatusMuteChangesFromMutations(collectedMutations);
              colDiag.statusMuteMatches = changes.rawMatches;
              for (const jid of changes.muted) {
                discoveredUnmuted.delete(jid);
                discoveredMuted.add(jid);
              }
              for (const jid of changes.unmuted) {
                discoveredMuted.delete(jid);
                discoveredUnmuted.add(jid);
              }
            }
          } catch (colErr) {
            colDiag.missingKeyIds = [...missingKeyIdSet].slice(0, 20);
            if (isWhatsAppRateLimitError(colErr)) {
              colDiag.status = 'rate_limited';
              colDiag.error = colErr instanceof Error ? colErr.message : String(colErr);
              this.noteWhatsAppRateLimit('scanHiddenStatuses', 120_000);
              rateLimited = true;
              if (hiddenCandidateCollections.has(collectionName)) {
                hiddenCollectionsHadErrorOrMissing = true;
              }
              break;
            }
            const msg = colErr instanceof Error ? colErr.message : String(colErr);
            colDiag.status = 'error';
            colDiag.error = msg;
            if (hiddenCandidateCollections.has(collectionName)) {
              hiddenCollectionsHadErrorOrMissing = true;
            }
            if (/failed to find key\s+["'][^"']+["']\s+to decode/i.test(msg)) {
              missingKeyCollections.push(`${collectionName}: ${msg}`);
            } else {
              otherCollectionErrors.push(`${collectionName}: ${msg}`);
            }
          }
        }

        // Resolve LID↔PN pairs in BOTH directions via Baileys' internal mapping store
        const lidMapping = (
          sock as unknown as {
            signalRepository?: {
              lidMapping?: {
                getPNForLID?: (lid: string) => Promise<string | null | undefined>;
                getLIDForPN?: (pn: string) => Promise<string | null | undefined>;
              };
            };
          }
        )?.signalRepository?.lidMapping;
        if (lidMapping) {
          for (const jid of discoveredMuted) {
            try {
              if (jid.endsWith('@lid') && !this.lidToPn.has(jid) && lidMapping.getPNForLID) {
                const pn = await lidMapping.getPNForLID(jid);
                if (pn) {
                  this.recordLidPnMapping(jid, pn);
                  syncedContactsCount++;
                }
              } else if (
                jid.endsWith('@s.whatsapp.net') &&
                !this.getContactAliases(jid).some((a) => a.endsWith('@lid')) &&
                lidMapping.getLIDForPN
              ) {
                const lid = await lidMapping.getLIDForPN(jid);
                if (lid) {
                  this.recordLidPnMapping(lid, jid);
                  syncedContactsCount++;
                }
              }
            } catch {
              // Ignore per-contact mapping failures
            }
          }
        }

        if (syncedStatusPrivacy) {
          this.statusPrivacyConfig = syncedStatusPrivacy;
          void saveUserBotConfigPatch(this.ownerUid, { statusPrivacy: syncedStatusPrivacy });
          console.log(
            '[status-privacy] synced from app-state:',
            formatStatusPrivacySummary(syncedStatusPrivacy)
          );
        }

        if (syncedContactsCount > 0) {
          this.schedulePersistContacts();
        }

        // Ask the primary phone directly for any missing app-state sync keys
        // (Baileys handles receiving APP_STATE_SYNC_KEY_SHARE, but never sends the request itself)
        const uniqueMissingKeyIds = Array.from(
          new Set(collectionDiagnostics.flatMap((c) => c.missingKeyIds).filter(Boolean))
        );
        if (uniqueMissingKeyIds.length > 0 && !rateLimited && this.isSocketLive()) {
          keyRequestStatus = await this.requestMissingAppStateSyncKeys(sock, uniqueMissingKeyIds);
        }

        const buildFriendlyScanError = (): string => {
          if (rateLimited) {
            return 'WhatsApp is temporarily rate-limiting requests. Please wait a moment and tap Refresh.';
          }
          if (missingKeyCollections.length > 0 && otherCollectionErrors.length === 0) {
            if (keyRequestStatus?.requestedIds?.length) {
              return 'Some sync keys were missing — PHANTOM just requested them from your phone. Keep WhatsApp open on your phone for a few seconds, then tap Refresh.';
            }
            if (keyRequestStatus?.skippedCooldownIds?.length) {
              return 'Waiting for your phone to share the missing sync keys. Keep WhatsApp open on your phone and tap Refresh in a minute.';
            }
            return 'Some sync keys for hidden statuses are missing on this linked session. Tap Raw Logs below for details.';
          }
          return 'Could not fully sync hidden statuses from WhatsApp. Tap Raw Logs below for details.';
        };

        // Never wipe previously discovered hidden contacts when hidden-status collections
        // failed or decoded only partially (e.g. missing older sync keys or rate-limit).
        if (hiddenCollectionsHadErrorOrMissing || rateLimited) {
          if (!hiddenCollectionsDecodedAny && discoveredMuted.size === 0) {
            preservedPreviousList = this.statusHiddenJids.size > 0;
            finalizeDiag(buildFriendlyScanError());
            this.rebuildHiddenStatusState({
              scanning: false,
              scanError: buildFriendlyScanError(),
            });
            return;
          }
          const merged = new Set(this.statusHiddenJids);
          for (const jid of discoveredUnmuted) merged.delete(jid);
          for (const jid of discoveredMuted) merged.add(jid);
          mergedPartialScan = true;
          this.statusHiddenJids = merged;
        } else {
          this.statusHiddenJids = discoveredMuted;
        }

        await this.persistStatusHiddenJids();
        this.lastStatusPrivacySyncAtMs = Date.now();
        this.pruneHiddenPendingStatuses();
        const scanError =
          this.statusHiddenJids.size === 0 &&
          (rateLimited || otherCollectionErrors.length > 0 || missingKeyCollections.length > 0)
            ? buildFriendlyScanError()
            : null;
        finalizeDiag(scanError);
        this.rebuildHiddenStatusState({
          scanning: false,
          lastScannedAt: new Date().toISOString(),
          scanError,
        });
      } catch (err) {
        if (isWhatsAppRateLimitError(err)) {
          rateLimited = true;
          this.noteWhatsAppRateLimit('scanHiddenStatuses:outer', 120_000);
        }
        preservedPreviousList = this.statusHiddenJids.size > 0;
        const errMsg = err instanceof Error ? err.message : String(err);
        console.warn('[hidden-status] scan failed:', errMsg);
        const diag: HiddenStatusScanDiagnostics = {
          scannedAt: new Date().toISOString(),
          durationMs: Date.now() - scanStartedAtMs,
          availableKeyCount,
          rateLimited,
          preservedPreviousList,
          mergedPartialScan,
          discoveredCount: 0,
          activeHiddenSetSize: this.statusHiddenJids.size,
          pnCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@s.whatsapp.net')).length,
          lidCount: [...this.statusHiddenJids].filter((j) => j.endsWith('@lid')).length,
          exemptedCount: this.statusHiddenExemptedJids.size,
          mediaHost,
          collections: collectionDiagnostics,
          recentDecisions: [...this.statusHiddenRecentDecisions],
          rawLogLines: [],
        };
        diag.rawLogLines = [...this.buildHiddenStatusRawLogLines(diag), `  fatal=${errMsg}`];
        this.statusHiddenDiagnostics = diag;
        this.rebuildHiddenStatusState({
          scanning: false,
          scanError: isWhatsAppRateLimitError(err)
            ? 'WhatsApp is temporarily rate-limiting requests. Please wait a moment and tap Refresh.'
            : 'Could not scan hidden statuses from WhatsApp right now. Tap Raw Logs below for details.',
        });
      } finally {
        this.statusHiddenScanPromise = null;
        this.emitState();
      }
    };

    this.statusHiddenScanPromise = run();
    await this.statusHiddenScanPromise;
    return this.getSnapshot();
  }

  private async requestMissingAppStateSyncKeys(
    sock: WASocket,
    missingKeyIds: string[]
  ): Promise<HiddenStatusKeyRequestStatus> {
    const COOLDOWN_MS = 2 * 60_000;
    const MAX_KEYS_PER_REQUEST = 25;
    const now = Date.now();
    const uniqueIds = Array.from(new Set(missingKeyIds.map((id) => id.trim()).filter(Boolean)));
    const toRequest: string[] = [];
    const skippedCooldownIds: string[] = [];

    for (const id of uniqueIds) {
      const lastSent = this.appStateKeyRequestSentAtMs.get(id) ?? 0;
      if (now - lastSent < COOLDOWN_MS) {
        skippedCooldownIds.push(id);
        continue;
      }
      if (toRequest.length < MAX_KEYS_PER_REQUEST) {
        toRequest.push(id);
      }
    }

    if (toRequest.length === 0) {
      return {
        attempted: false,
        requestedIds: [],
        skippedCooldownIds,
      };
    }

    const meJid = normalizeOwnerDmJid(sock.user?.id);
    if (!meJid) {
      return {
        attempted: false,
        requestedIds: [],
        skippedCooldownIds,
        error: 'Missing own WhatsApp JID for key request.',
      };
    }

    try {
      const keyIdsPayload: proto.Message.IAppStateSyncKeyId[] = toRequest.map((b64) => ({
        keyId: Buffer.from(b64, 'base64'),
      }));
      const msgId = await sock.relayMessage(
        meJid,
        {
          protocolMessage: {
            type: proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST,
            appStateSyncKeyRequest: {
              keyIds: keyIdsPayload,
            },
          },
        },
        {
          additionalAttributes: {
            category: 'peer',
            push_priority: 'high_force',
          },
          additionalNodes: [
            {
              tag: 'meta',
              attrs: { appdata: 'default' },
            },
          ],
        }
      );

      for (const id of toRequest) {
        this.appStateKeyRequestSentAtMs.set(id, now);
      }
      if (this.appStateKeyRequestSentAtMs.size > 200) {
        for (const [k, ts] of this.appStateKeyRequestSentAtMs.entries()) {
          if (now - ts > COOLDOWN_MS * 5) {
            this.appStateKeyRequestSentAtMs.delete(k);
          }
        }
      }

      console.log('[hidden-status][key-request] requested missing app-state sync keys from phone:', {
        ownerUid: this.ownerUid,
        count: toRequest.length,
        keyIds: toRequest,
        msgId,
      });

      return {
        attempted: true,
        requestedIds: toRequest,
        skippedCooldownIds,
        msgId,
        sentAt: new Date(now).toISOString(),
      };
    } catch (err) {
      if (isWhatsAppRateLimitError(err)) {
        this.noteWhatsAppRateLimit('appStateKeyRequest', 120_000);
      }
      const error = err instanceof Error ? err.message : String(err);
      console.warn('[hidden-status][key-request] failed:', {
        ownerUid: this.ownerUid,
        keyIds: toRequest,
        error,
      });
      return {
        attempted: true,
        requestedIds: [],
        skippedCooldownIds,
        error,
        sentAt: new Date(now).toISOString(),
      };
    }
  }

  public async setHiddenStatusExemption(
    targetJid: string,
    exempted: boolean
  ): Promise<WhatsAppStateSnapshot> {
    const aliases = this.getContactAliases(targetJid);
    const check = validateHiddenStatusExemptionUpdate({
      targetJid,
      aliases,
      exempted,
      whatsappHiddenJids: this.statusHiddenJids,
      currentExemptedJids: this.statusHiddenExemptedJids,
    });
    if (!check.ok) {
      throw new Error(check.error);
    }

    if (exempted) {
      this.statusHiddenExemptedJids.add(check.canonicalJid);
    } else {
      for (const alias of aliases) {
        this.statusHiddenExemptedJids.delete(alias);
      }
      this.statusHiddenExemptedJids.delete(check.canonicalJid);
    }

    this.pruneHiddenPendingStatuses();
    await this.persistStatusHiddenExemptions();
    this.rebuildHiddenStatusState();
    this.emitState();
    return this.getSnapshot();
  }

  private async persistAutoReplyConfig(opts?: { awaitRemote?: boolean }): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.AUTO_REPLY_CONFIG_PATH,
        JSON.stringify(this.autoReplyConfig, null, 2),
        'utf8'
      );
      const remoteWrite = saveUserBotConfigPatch(this.ownerUid, {
        autoReplyConfig: this.autoReplyConfig,
      });
      if (opts?.awaitRemote) {
        await remoteWrite;
      } else {
        void remoteWrite;
      }
    } catch {
      // Ignore disk write issues
    }
  }

  private pushAutoReplyLog(entry: Omit<AutoReplyLogEntry, 'id' | 'timestamp'>): void {
    const record: AutoReplyLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.autoReplyLogs = [record, ...this.autoReplyLogs.slice(0, MAX_AUTO_REPLY_LOGS - 1)];
    this.emitState();
  }

  public async updateAutoReplyEnabled(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    this.autoReplyConfig = {
      ...this.autoReplyConfig,
      enabled: Boolean(enabled),
    };
    await this.persistAutoReplyConfig();
    this.emitState();
    return this.getSnapshot();
  }

  /**
   * Atomically replaces the entire Auto-Reply config (used by HUD Save, Revert, and Redeem).
   */
  public async replaceAutoReplyConfig(
    enabled: boolean,
    rawRules: Partial<AutoReplyRule>[]
  ): Promise<WhatsAppStateSnapshot> {
    const cleanRules: AutoReplyRule[] = [];
    for (const raw of (Array.isArray(rawRules) ? rawRules : []).slice(0, MAX_AUTO_REPLY_RULES)) {
      const sanitized = sanitizeAutoReplyRule(raw);
      if (sanitized) cleanRules.push(sanitized);
    }
    const nextConfig: AutoReplyConfig = {
      enabled: Boolean(enabled),
      rules: cleanRules,
    };
    if (!areAutoReplyConfigsEqual(this.autoReplyConfig, nextConfig)) {
      this.autoReplyConfig = nextConfig;
      this.autoReplyCooldowns.clear();
    } else {
      this.autoReplyConfig = nextConfig;
    }
    await this.persistAutoReplyConfig({ awaitRemote: true });
    this.emitState();
    return this.getSnapshot();
  }

  public async addAutoReplyRule(
    rawRule: Partial<AutoReplyRule>
  ): Promise<WhatsAppStateSnapshot> {
    if (this.autoReplyConfig.rules.length >= MAX_AUTO_REPLY_RULES) {
      throw new Error(`Maximum ${MAX_AUTO_REPLY_RULES} auto-reply rules allowed.`);
    }
    const rule = sanitizeAutoReplyRule(rawRule);
    if (!rule) {
      throw new Error('Provide both a trigger keyword and a reply message.');
    }
    const conflict = findAutoReplyRuleConflict(rule, this.autoReplyConfig.rules);
    if (conflict) {
      const err = new Error(
        `Clashes with "${conflict.existingRule.trigger}" (${conflict.reason}). Delete or edit the old rule first.`
      ) as Error & { statusCode?: number; conflict?: unknown };
      err.statusCode = 409;
      err.conflict = {
        existingRuleId: conflict.existingRule.id,
        existingTrigger: conflict.existingRule.trigger,
        existingReply: conflict.existingRule.reply,
        reason: conflict.reason,
        similarityPercent: conflict.similarityPercent,
      };
      throw err;
    }
    this.autoReplyConfig = {
      ...this.autoReplyConfig,
      rules: [rule, ...this.autoReplyConfig.rules],
    };
    await this.persistAutoReplyConfig();
    this.emitState();
    return this.getSnapshot();
  }

  public async updateAutoReplyRule(
    ruleId: string,
    patch: Partial<AutoReplyRule>
  ): Promise<WhatsAppStateSnapshot> {
    const index = this.autoReplyConfig.rules.findIndex((r) => r.id === ruleId);
    if (index === -1) {
      throw new Error('Auto-reply rule not found.');
    }
    const current = this.autoReplyConfig.rules[index];
    const updated = sanitizeAutoReplyRule({ ...current, ...patch, id: current.id }, current.id);
    if (!updated) {
      throw new Error('Provide both a trigger keyword and a reply message.');
    }
    const isOnlyToggle =
      Object.keys(patch).length === 1 && typeof patch.enabled === 'boolean';
    if (!isOnlyToggle) {
      const conflict = findAutoReplyRuleConflict(
        updated,
        this.autoReplyConfig.rules,
        current.id
      );
      if (conflict) {
        const err = new Error(
          `Clashes with "${conflict.existingRule.trigger}" (${conflict.reason}). Delete or edit the old rule first.`
        ) as Error & { statusCode?: number; conflict?: unknown };
        err.statusCode = 409;
        err.conflict = {
          existingRuleId: conflict.existingRule.id,
          existingTrigger: conflict.existingRule.trigger,
          existingReply: conflict.existingRule.reply,
          reason: conflict.reason,
          similarityPercent: conflict.similarityPercent,
        };
        throw err;
      }
    }
    const nextRules = [...this.autoReplyConfig.rules];
    nextRules[index] = updated;
    this.autoReplyConfig = { ...this.autoReplyConfig, rules: nextRules };
    await this.persistAutoReplyConfig();
    this.emitState();
    return this.getSnapshot();
  }

  public async deleteAutoReplyRule(ruleId: string): Promise<WhatsAppStateSnapshot> {
    const nextRules = this.autoReplyConfig.rules.filter((r) => r.id !== ruleId);
    this.autoReplyConfig = { ...this.autoReplyConfig, rules: nextRules };
    for (const key of Array.from(this.autoReplyCooldowns.keys())) {
      if (key.endsWith(`::${ruleId}`)) {
        this.autoReplyCooldowns.delete(key);
      }
    }
    await this.persistAutoReplyConfig();
    this.emitState();
    return this.getSnapshot();
  }

  // ===== Group Greetings / Goodbyes (Admin-Only, Smart Single/Bulk Batching, Firebase-Ready Claims) =====

  private async persistGroupGreetingsConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.GROUP_GREETINGS_CONFIG_PATH,
        JSON.stringify(this.groupGreetingsConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private async persistGroupParticipantsSnapshot(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.GROUP_PARTICIPANTS_SNAPSHOT_PATH,
        JSON.stringify(this.groupParticipantsSnapshot),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private schedulePersistGreetingStateToMongo(): void {
    if (!isMongoAppStateConfigured() || !this.ownerUid) return;
    if (this.greetingStatePersistTimer) return;
    this.greetingStatePersistTimer = setTimeout(() => {
      this.greetingStatePersistTimer = null;
      if (!this.ownerUid) return;
      void mongoUpsertAppStateDoc(`greetings_state:${this.ownerUid}`, 'greetings_state', {
        ledger: pruneGreetingLedger(this.greetingLedger).slice(-600),
        logs: this.greetingLogs.slice(0, MAX_GREETING_LOGS),
        pending: this.pendingGreetingEvents.slice(-100),
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
    }, 500);
    if (typeof this.greetingStatePersistTimer.unref === 'function') {
      this.greetingStatePersistTimer.unref();
    }
  }

  private async persistGreetingLedger(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      this.greetingLedger = pruneGreetingLedger(this.greetingLedger);
      await fs.writeFile(
        this.paths.GREETING_LEDGER_PATH,
        JSON.stringify(this.greetingLedger),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
    this.schedulePersistGreetingStateToMongo();
  }

  private async persistGreetingLogs(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.GREETING_LOGS_PATH,
        JSON.stringify(this.greetingLogs),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
    this.schedulePersistGreetingStateToMongo();
  }

  private pushGreetingLog(entry: Omit<GreetingLogEntry, 'id' | 'timestamp'>): void {
    const record: GreetingLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    this.greetingLogs = [record, ...this.greetingLogs.slice(0, MAX_GREETING_LOGS - 1)];
    void this.persistGreetingLogs();
    this.emitState();
  }

  private getConnectedAdminIdentity(): { jid: string; name: string } {
    const jid = normalizeOwnerDmJid(this.sock?.user?.id) ?? this.connectedUser?.jid ?? '';
    const name = this.sock?.user?.name || this.connectedUser?.name || jid.split('@')[0] || 'Admin';
    return { jid, name };
  }

  private resolveGreetingParticipantJid(rawJid: string): string {
    const cleaned = rawJid.trim();
    if (!cleaned) return '';
    if (cleaned.endsWith('@lid')) {
      const normalizedLid = normalizeAdminJid(cleaned);
      const mapped = this.lidToPn.get(normalizedLid) || this.lidToPn.get(cleaned);
      if (mapped && mapped.endsWith('@s.whatsapp.net')) {
        return normalizeAdminJid(mapped);
      }
    }
    return cleaned;
  }

  private isGreetingActiveForMyAdmin(groupJid: string, action?: GreetingAction): boolean {
    const group = this.groups.find((g) => g.jid === groupJid);
    return isGroupGreetingFullyEnabled({
      masterEnabled: this.groupGreetingsConfig.masterEnabled,
      isAdmin: Boolean(group?.isAdmin),
      settings: this.groupGreetingsConfig.groups[groupJid],
      action,
    });
  }

  private resolveGreetingDisplayName(participantJid: string): string {
    const resolvedJid = this.resolveGreetingParticipantJid(participantJid);
    const contact = this.lookupContactForSender(resolvedJid) || this.lookupContactForSender(participantJid);
    const info = resolveSenderDisplay({
      contact,
      senderJid: resolvedJid,
    });
    return info.displayName || resolvedJid.split('@')[0] || 'member';
  }

  private handleLiveGroupParticipantEvent(
    _sock: WASocket,
    groupJid: string,
    action: GreetingAction,
    participantJids: string[]
  ): void {
    const nowMs = Date.now();
    const resolvedParticipants = participantJids
      .map((raw) => this.resolveGreetingParticipantJid(raw))
      .filter(Boolean);
    if (resolvedParticipants.length === 0) return;

    const group = this.groups.find((g) => g.jid === groupJid);
    const settings = this.groupGreetingsConfig.groups[groupJid];

    // If master switch is explicitly OFF, skip and log once cleanly.
    if (!this.groupGreetingsConfig.masterEnabled) {
      return;
    }

    // If group metadata or shared settings haven't finished loading yet, defer the event
    // instead of silently dropping it — refreshGroups() will flush it immediately once ready!
    if (!group || !settings) {
      for (const jid of resolvedParticipants) {
        const exists = this.pendingGreetingEvents.some(
          (e) =>
            e.groupJid === groupJid &&
            e.action === action &&
            normalizeAdminJid(e.participantJid) === normalizeAdminJid(jid)
        );
        if (!exists) {
          this.pendingGreetingEvents.push({
            groupJid,
            action,
            participantJid: jid,
            displayName: this.resolveGreetingDisplayName(jid),
            timestampMs: nowMs,
            source: 'live',
          });
        }
      }
      this.schedulePersistGreetingStateToMongo();
      this.pushGreetingLog({
        groupJid,
        groupName: this.groupNames.get(groupJid) || groupJid,
        action,
        mode: resolvedParticipants.length > 1 ? 'bulk' : 'single',
        source: 'live',
        participants: resolvedParticipants.map((jid) => ({
          jid,
          displayName: this.resolveGreetingDisplayName(jid),
        })),
        messagePreview: '',
        status: 'skipped',
        detail: !group
          ? 'Deferred: waiting for group admin list to sync.'
          : 'Deferred: waiting for group greeting settings to sync.',
      });
      if (this.isSocketLive()) {
        void this.refreshGroups().catch(() => undefined);
      }
      return;
    }

    if (!this.isGreetingActiveForMyAdmin(groupJid, action)) {
      if (settings.enabled && !group.isAdmin) {
        this.pushGreetingLog({
          groupJid,
          groupName: this.groupNames.get(groupJid) || groupJid,
          action,
          mode: resolvedParticipants.length > 1 ? 'bulk' : 'single',
          source: 'live',
          participants: resolvedParticipants.map((jid) => ({
            jid,
            displayName: this.resolveGreetingDisplayName(jid),
          })),
          messagePreview: '',
          status: 'skipped',
          detail: 'Skipped: connected account is not an admin in this group.',
        });
      }
      return;
    }

    for (const jid of resolvedParticipants) {
      this.queueGreetingEvent({
        groupJid,
        action,
        participantJid: jid,
        displayName: this.resolveGreetingDisplayName(jid),
        timestampMs: nowMs,
        source: 'live',
      });
    }
  }

  private queueGreetingEvent(event: PendingGreetingEvent): void {
    const resolvedJid = this.resolveGreetingParticipantJid(event.participantJid);
    const normalizedEvent: PendingGreetingEvent = {
      ...event,
      participantJid: resolvedJid,
      displayName: event.displayName || this.resolveGreetingDisplayName(resolvedJid),
    };
    const settings = this.groupGreetingsConfig.groups[normalizedEvent.groupJid];
    if (!settings?.enabled) return;
    if (normalizedEvent.action === 'join' && !settings.welcomeEnabled) return;
    if (normalizedEvent.action === 'leave' && !settings.goodbyeEnabled) return;

    if (
      isParticipantRecentlyGreeted({
        ledger: this.greetingLedger,
        groupJid: normalizedEvent.groupJid,
        action: normalizedEvent.action,
        participantJid: normalizedEvent.participantJid,
        nowMs: normalizedEvent.timestampMs,
      })
    ) {
      this.pushGreetingLog({
        groupJid: normalizedEvent.groupJid,
        groupName: this.groupNames.get(normalizedEvent.groupJid) || normalizedEvent.groupJid,
        action: normalizedEvent.action,
        mode: 'single',
        source: normalizedEvent.source,
        participants: [
          { jid: normalizedEvent.participantJid, displayName: normalizedEvent.displayName },
        ],
        messagePreview: '',
        status: 'skipped',
        detail: 'Skipped: recently greeted within the last 90 seconds.',
      });
      return;
    }

    const alreadyQueued = this.pendingGreetingEvents.some(
      (e) =>
        e.groupJid === normalizedEvent.groupJid &&
        e.action === normalizedEvent.action &&
        normalizeAdminJid(e.participantJid) === normalizeAdminJid(normalizedEvent.participantJid)
    );
    if (alreadyQueued) return;

    this.pendingGreetingEvents.push(normalizedEvent);
    this.schedulePersistGreetingStateToMongo();

    const batchKey = `${normalizedEvent.groupJid}::${normalizedEvent.action}`;
    // If this group+action is currently sending, keep the new person queued;
    // when the active send finishes it will automatically start a fresh full wait.
    if (this.greetingFlushingKeys.has(batchKey)) {
      return;
    }

    // Sliding full-window reset: every new join/leave restarts the full countdown
    // (default 10s) so everyone arriving/leaving close together combines into ONE message.
    const flushDelayMs =
      normalizedEvent.source === 'catchup_24h'
        ? 2000
        : clampBatchWindowSeconds(settings.batchWindowSeconds) * 1000;
    const prevTimer = this.greetingFlushTimers.get(batchKey);
    if (prevTimer) clearTimeout(prevTimer);
    this.greetingFlushTimers.set(
      batchKey,
      setTimeout(() => {
        this.greetingFlushTimers.delete(batchKey);
        void this.flushPendingGreetings(batchKey);
      }, flushDelayMs)
    );
  }

  private async flushPendingGreetings(targetBatchKey?: string): Promise<void> {
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) return;
    if (this.pendingGreetingEvents.length === 0) return;

    const batchKeySet = new Set<string>();
    if (targetBatchKey) {
      batchKeySet.add(targetBatchKey);
    } else {
      for (const evt of this.pendingGreetingEvents) {
        batchKeySet.add(`${evt.groupJid}::${evt.action}`);
      }
    }

    // Skip any key already mid-flight; it will reschedule itself when done
    const activeKeys = Array.from(batchKeySet).filter((k) => !this.greetingFlushingKeys.has(k));
    if (activeKeys.length === 0) return;
    const activeKeySet = new Set(activeKeys);

    const batch: PendingGreetingEvent[] = [];
    const remaining: PendingGreetingEvent[] = [];
    for (const evt of this.pendingGreetingEvents) {
      const k = `${evt.groupJid}::${evt.action}`;
      if (activeKeySet.has(k)) {
        batch.push(evt);
      } else {
        remaining.push(evt);
      }
    }
    this.pendingGreetingEvents = remaining;
    this.schedulePersistGreetingStateToMongo();
    if (batch.length === 0) return;

    for (const k of activeKeys) {
      this.greetingFlushingKeys.add(k);
    }

    const groupNamesMap: Record<string, string> = {};
    for (const [jid, name] of this.groupNames.entries()) {
      groupNamesMap[jid] = name;
    }

    try {
      const plans = buildGreetingBatchPlans({
        events: batch,
        settingsByGroup: this.groupGreetingsConfig.groups,
        groupNames: groupNamesMap,
      });

      for (const plan of plans) {
        // Final admin gate + random single-admin election across all PHANTOM admins in the group
        if (!this.isGreetingActiveForMyAdmin(plan.groupJid, plan.action)) {
          const hasGroup = this.groups.some((g) => g.jid === plan.groupJid);
          const hasSettings = Boolean(this.groupGreetingsConfig.groups[plan.groupJid]);
          if ((!hasGroup || !hasSettings) && this.groupGreetingsConfig.masterEnabled) {
            // Keep deferred until group metadata & settings finish syncing
            for (const p of plan.participants) {
              this.pendingGreetingEvents.push({
                groupJid: plan.groupJid,
                action: plan.action,
                participantJid: p.jid,
                displayName: p.displayName,
                timestampMs: Date.now(),
                source: plan.source,
              });
            }
            this.schedulePersistGreetingStateToMongo();
          } else {
            this.pushGreetingLog({
              groupJid: plan.groupJid,
              groupName: groupNamesMap[plan.groupJid] || plan.groupJid,
              action: plan.action,
              mode: plan.mode,
              source: plan.source,
              participants: plan.participants,
              messagePreview: plan.text.slice(0, 120),
              status: 'skipped',
              detail: !hasGroup
                ? 'Skipped: group metadata not loaded.'
                : 'Skipped: greeting disabled or not active admin.',
            });
          }
          continue;
        }

        const eventKey = plan.eventKeys.join('|') || `${plan.action}:${plan.participants.map((p) => p.jid).join(',')}`;
        const claimKind = plan.action === 'join' ? 'welcome' : 'goodbye';
        const elected = await claimRandomGroupAction({
          groupJid: plan.groupJid,
          kind: claimKind,
          eventKey,
          ownerUid: this.ownerUid,
        });
        if (!elected) {
          this.pushGreetingLog({
            groupJid: plan.groupJid,
            groupName: groupNamesMap[plan.groupJid] || plan.groupJid,
            action: plan.action,
            mode: plan.mode,
            source: plan.source,
            participants: plan.participants,
            messagePreview: plan.text.slice(0, 120),
            status: 'skipped',
            detail: 'Skipped: another admin was randomly selected to send.',
          });
          continue;
        }

        try {
          const sent = await sock.sendMessage(plan.groupJid, {
            text: plan.text,
            mentions: plan.mentions,
          });
          this.greetingRetryCounts.delete(eventKey);
          const sentId = sent?.key?.id;
          if (sentId) {
            this.greetingSentIds.add(sentId);
            if (this.greetingSentIds.size > 500) {
              const oldest = this.greetingSentIds.values().next().value;
              if (oldest) this.greetingSentIds.delete(oldest);
            }
          }
          const nowMs = Date.now();
          for (const key of plan.eventKeys) {
            this.greetingLedger.push({ key, timestampMs: nowMs });
          }
          void this.persistGreetingLedger();

          if (plan.source === 'catchup_24h') {
            this.offlineBackupConfig.stats.missedGreetings += plan.participants.length;
            this.offlineBackupConfig.lastSummary = buildBackupSummaryText(
              this.offlineBackupConfig.stats
            );
            void this.persistOfflineBackupConfig();
          }

          this.pushGreetingLog({
            groupJid: plan.groupJid,
            groupName: groupNamesMap[plan.groupJid] || plan.groupJid,
            action: plan.action,
            mode: plan.mode,
            source: plan.source,
            participants: plan.participants,
            messagePreview: plan.text.slice(0, 140),
            status: 'sent',
          });
        } catch (err) {
          // Always release the claim immediately on transient send failure so we never lock out for 10 min
          await releaseRandomGroupAction({
            groupJid: plan.groupJid,
            kind: claimKind,
            eventKey,
            ownerUid: this.ownerUid,
          });

          const attempts = this.greetingRetryCounts.get(eventKey) ?? 0;
          if (attempts < 1) {
            this.greetingRetryCounts.set(eventKey, attempts + 1);
            const retryKey = `${plan.groupJid}::${plan.action}`;
            for (const p of plan.participants) {
              this.pendingGreetingEvents.push({
                groupJid: plan.groupJid,
                action: plan.action,
                participantJid: p.jid,
                displayName: p.displayName,
                timestampMs: Date.now(),
                source: plan.source,
              });
            }
            this.schedulePersistGreetingStateToMongo();
            const prevTimer = this.greetingFlushTimers.get(retryKey);
            if (prevTimer) clearTimeout(prevTimer);
            this.greetingFlushTimers.set(
              retryKey,
              setTimeout(() => {
                this.greetingFlushTimers.delete(retryKey);
                void this.flushPendingGreetings(retryKey);
              }, 3000)
            );
            this.pushGreetingLog({
              groupJid: plan.groupJid,
              groupName: groupNamesMap[plan.groupJid] || plan.groupJid,
              action: plan.action,
              mode: plan.mode,
              source: plan.source,
              participants: plan.participants,
              messagePreview: plan.text.slice(0, 120),
              status: 'error',
              detail: `Retrying once in 3s after send error: ${err instanceof Error ? err.message : 'Failed to send'}`,
            });
          } else {
            this.greetingRetryCounts.delete(eventKey);
            this.pushGreetingLog({
              groupJid: plan.groupJid,
              groupName: groupNamesMap[plan.groupJid] || plan.groupJid,
              action: plan.action,
              mode: plan.mode,
              source: plan.source,
              participants: plan.participants,
              messagePreview: plan.text.slice(0, 120),
              status: 'error',
              detail: err instanceof Error ? err.message : 'Failed to send greeting',
            });
          }
        }
      }
    } finally {
      for (const k of activeKeys) {
        this.greetingFlushingKeys.delete(k);
        // If someone joined/left while we were sending, wait a fresh full window for them
        const hasFollowUp = this.pendingGreetingEvents.some(
          (evt) => `${evt.groupJid}::${evt.action}` === k
        );
        if (hasFollowUp && !this.greetingFlushTimers.has(k) && this.groupGreetingsConfig.masterEnabled) {
          const [gJid] = k.split('::');
          const waitMs =
            clampBatchWindowSeconds(
              this.groupGreetingsConfig.groups[gJid]?.batchWindowSeconds
            ) * 1000;
          this.greetingFlushTimers.set(
            k,
            setTimeout(() => {
              this.greetingFlushTimers.delete(k);
              void this.flushPendingGreetings(k);
            }, waitMs)
          );
        }
      }
    }
  }

  public async sendTestGroupGreeting(
    groupJid: string,
    action: GreetingAction
  ): Promise<{ ok: boolean; text: string; state: WhatsAppStateSnapshot }> {
    const cleanJid = groupJid.trim();
    if (!cleanJid.endsWith('@g.us')) {
      throw new Error('Valid group JID ending in @g.us is required.');
    }
    const sock = this.sock;
    if (!sock || !this.isSocketLive() || this.status !== 'connected') {
      throw new Error('Connect your WhatsApp bot before sending a test greeting.');
    }
    const group = this.groups.find((g) => g.jid === cleanJid);
    if (!group?.isAdmin) {
      const err = new Error('Only group admins can test Welcome/Goodbye messages.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }
    const me = this.getConnectedAdminIdentity();
    const targetJid = this.resolveGreetingParticipantJid(me.jid);
    const groupName = this.groupNames.get(cleanJid) || group.subject || cleanJid;
    const settings =
      this.groupGreetingsConfig.groups[cleanJid] ?? createDefaultGroupGreetingSettings();
    const plans = buildGreetingBatchPlans({
      events: [
        {
          groupJid: cleanJid,
          action,
          participantJid: targetJid,
          displayName: me.name || 'Admin',
          timestampMs: Date.now(),
          source: 'live',
        },
      ],
      settingsByGroup: { [cleanJid]: settings },
      groupNames: { [cleanJid]: groupName },
    });
    const plan = plans[0];
    if (!plan) {
      throw new Error('Unable to build test greeting message.');
    }
    const text = `[TEST] ${plan.text}`;
    await sock.sendMessage(cleanJid, {
      text,
      mentions: plan.mentions,
    });
    this.pushGreetingLog({
      groupJid: cleanJid,
      groupName,
      action,
      mode: 'single',
      source: 'live',
      participants: plan.participants,
      messagePreview: text.slice(0, 140),
      status: 'sent',
      detail: `Manual test ${action === 'join' ? 'Welcome' : 'Goodbye'} sent from dashboard.`,
    });
    return { ok: true, text, state: this.getSnapshot() };
  }

  public async updateGroupGreetingsMaster(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    const nextEnabled = Boolean(enabled);
    this.groupGreetingsConfig = {
      ...this.groupGreetingsConfig,
      masterEnabled: nextEnabled,
    };
    if (!nextEnabled) {
      // Clear pending timers & queue immediately when general switch turns OFF
      for (const timer of this.greetingFlushTimers.values()) {
        clearTimeout(timer);
      }
      this.greetingFlushTimers.clear();
      this.pendingGreetingEvents = [];
    }
    await this.persistGroupGreetingsConfig();
    void saveUserBotConfigPatch(this.ownerUid, { greetingsMasterEnabled: nextEnabled });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateGroupGreetingSettings(
    groupJid: string,
    patch: Partial<GroupGreetingSettings>
  ): Promise<WhatsAppStateSnapshot> {
    if (!groupJid.endsWith('@g.us')) {
      throw new Error('Valid group JID ending in @g.us is required.');
    }
    const group = this.groups.find((g) => g.jid === groupJid);
    const isAdmin = Boolean(group?.isAdmin);
    if (!isAdmin) {
      const err = new Error('Only group admins can manage Welcome/Goodbye messages.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 403;
      throw err;
    }

    const current =
      this.groupGreetingsConfig.groups[groupJid] ?? createDefaultGroupGreetingSettings();
    const updated = sanitizeGroupGreetingSettings(patch, current);
    const nextGroups = { ...this.groupGreetingsConfig.groups, [groupJid]: updated };

    this.groupGreetingsConfig = {
      ...this.groupGreetingsConfig,
      groups: nextGroups,
    };
    await this.persistGroupGreetingsConfig();
    void saveSharedGroupPatchDetailed(groupJid, { greetings: updated })
      .then((res) => {
        if (!res.persisted) {
          console.warn('[PHANTOM][groups] greeting shared cloud sync failed:', {
            groupJid,
            error: res.error || 'unknown',
          });
        }
      })
      .catch((err) => {
        console.warn('[PHANTOM][groups] greeting shared cloud sync threw:', {
          groupJid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    this.emitState();
    return this.getSnapshot();
  }

  public async releaseGroupGreetingClaim(groupJid: string): Promise<WhatsAppStateSnapshot> {
    if (!groupJid.endsWith('@g.us')) {
      throw new Error('Valid group JID ending in @g.us is required.');
    }
    const { jid: adminJid } = this.getConnectedAdminIdentity();
    const existingClaim = this.groupGreetingsConfig.claims[groupJid];
    if (
      existingClaim &&
      adminJid &&
      normalizeAdminJid(existingClaim.adminJid) !== normalizeAdminJid(adminJid)
    ) {
      const err = new Error(
        `Only admin ${existingClaim.adminName} can turn off or release this group.`
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    const nextClaims = { ...this.groupGreetingsConfig.claims };
    delete nextClaims[groupJid];
    const nextGroups = { ...this.groupGreetingsConfig.groups };
    if (nextGroups[groupJid]) {
      nextGroups[groupJid] = { ...nextGroups[groupJid], enabled: false };
    }
    this.groupGreetingsConfig = {
      ...this.groupGreetingsConfig,
      groups: nextGroups,
      claims: nextClaims,
    };
    await this.persistGroupGreetingsConfig();
    this.emitState();
    return this.getSnapshot();
  }

  // ===== 24-Hour Offline Backup & Catch-Up Engine =====

  private async persistOfflineBackupConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      this.offlineBackupConfig.deliveredViewOnceIds = pruneTimestampedIds(
        this.offlineBackupConfig.deliveredViewOnceIds
      );
      this.offlineBackupConfig.replayedCommandIds = pruneTimestampedIds(
        this.offlineBackupConfig.replayedCommandIds
      );
      await fs.writeFile(
        this.paths.OFFLINE_BACKUP_CONFIG_PATH,
        JSON.stringify(this.offlineBackupConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  private markDeliveredViewOnce(msgId: string): void {
    if (!msgId) return;
    if (!hasTimestampedId(this.offlineBackupConfig.deliveredViewOnceIds, msgId)) {
      this.offlineBackupConfig.deliveredViewOnceIds.push({ id: msgId, ts: Date.now() });
      void this.persistOfflineBackupConfig();
    }
  }

  private markHandledCommand(msgId: string): void {
    if (!msgId) return;
    if (!hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId)) {
      this.offlineBackupConfig.replayedCommandIds.push({ id: msgId, ts: Date.now() });
      void this.persistOfflineBackupConfig();
    }
  }

  private markReplayedCommand(msgId: string): void {
    if (!msgId) return;
    if (!hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId)) {
      this.offlineBackupConfig.replayedCommandIds.push({ id: msgId, ts: Date.now() });
      this.offlineBackupConfig.stats.replayedCommands += 1;
      this.offlineBackupConfig.lastSummary = buildBackupSummaryText(
        this.offlineBackupConfig.stats
      );
      void this.persistOfflineBackupConfig();
    }
  }

  public async updateOfflineBackupEnabled(enabled: boolean): Promise<WhatsAppStateSnapshot> {
    this.offlineBackupConfig = {
      ...this.offlineBackupConfig,
      enabled: Boolean(enabled),
    };
    await this.persistOfflineBackupConfig();
    void saveUserBotConfigPatch(this.ownerUid, { offlineBackupConfig: this.offlineBackupConfig });
    this.emitState();
    return this.getSnapshot();
  }

  public async runOfflineBackupCatchUpNow(): Promise<WhatsAppStateSnapshot> {
    const sock = this.sock;
    if (sock && this.isSocketLive()) {
      await this.refreshGroups();
      await this.runOfflineBackupCatchUp(sock);
    }
    return this.getSnapshot();
  }

  private async runOfflineBackupCatchUp(sock: WASocket): Promise<void> {
    if (this.backupCatchUpInProgress) return;
    this.backupCatchUpInProgress = true;
    this.emitState();

    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    let recoveredVo = 0;

    try {
      // 1. Scan voVault + msgStore for ANY View-Once from the last 24 hours (seen or unseen)
      //    that hasn't been delivered to Self DM yet.
      const candidates = new Map<string, WAMessage>();
      for (const [id, msg] of this.voVault.entries()) {
        if (!msg.key?.fromMe) candidates.set(id, msg);
      }
      for (const msg of this.msgStore.values()) {
        const id = msg?.key?.id;
        if (!id || candidates.has(id) || !msg.message || msg.key?.fromMe) continue;
        if (isViewOnceMessagePayload(msg.message)) {
          candidates.set(id, msg);
        }
      }

      for (const [msgId, msg] of candidates.entries()) {
        if (!msg.message || msg.key?.fromMe) continue;
        const tsRaw = Number(msg.messageTimestamp || 0);
        const tsSec = tsRaw > 1e12 ? Math.floor(tsRaw / 1000) : tsRaw;
        if (tsSec > 0 && !isWithinBackupWindowSeconds(tsSec, nowSec, BACKUP_WINDOW_SECONDS)) {
          continue;
        }
        if (hasTimestampedId(this.offlineBackupConfig.deliveredViewOnceIds, msgId)) {
          continue;
        }
        if (this.autoCapturedSuccessIds.has(msgId)) continue;
        const media = unwrapViewOnceMedia(msg.message as Record<string, unknown>);
        if (!media || !media.wasViewOnceFlagged) continue;
        if (hasDecryptableMediaKeys(media.mediaNode)) {
          await this.handleIncomingViewOnceAutoCapture(sock, msg, false);
          recoveredVo += 1;
        } else if (msg.key) {
          // Request phone resend so even already-seen View-Once without local keys gets recovered
          void this.triggerPlaceholderResend(msg.key);
        }
      }

      // 2. Refresh 24h counters from recent anti-delete / anti-edit logs & flush queued greetings
      const recentDeletes = this.antiDeleteLogs.filter((l) =>
        isWithinBackupWindowMs(Date.parse(l.timestamp) || 0, nowMs)
      ).length;
      const recentEdits = this.antiEditLogs.filter((l) =>
        isWithinBackupWindowMs(Date.parse(l.timestamp) || 0, nowMs)
      ).length;

      if (recoveredVo > 0) {
        this.offlineBackupConfig.stats.recoveredViewOnce += recoveredVo;
      }
      this.offlineBackupConfig.stats.recoveredDeletes = Math.max(
        this.offlineBackupConfig.stats.recoveredDeletes,
        recentDeletes
      );
      this.offlineBackupConfig.stats.recoveredEdits = Math.max(
        this.offlineBackupConfig.stats.recoveredEdits,
        recentEdits
      );

      if (this.pendingGreetingEvents.length > 0) {
        await this.flushPendingGreetings();
      }

      // 3. Scan msgStore for pending bot commands sent by the connected account while offline (last 24h)
      const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
      const ownerLidJid = normalizeOwnerDmJid(
        (sock.user as { lid?: string } | undefined)?.lid
      );
      const lastOfflineMs = this.offlineBackupConfig.lastOfflineAt
        ? Date.parse(this.offlineBackupConfig.lastOfflineAt) || 0
        : 0;
      for (const msg of this.msgStore.values()) {
        const msgId = msg?.key?.id;
        if (!msgId || !msg.message) continue;
        if (hasTimestampedId(this.offlineBackupConfig.replayedCommandIds, msgId)) {
          continue;
        }
        const tsRaw = Number(msg.messageTimestamp || 0);
        const tsSec = tsRaw > 1e12 ? Math.floor(tsRaw / 1000) : tsRaw;
        if (tsSec > 0 && !isWithinBackupWindowSeconds(tsSec, nowSec, BACKUP_WINDOW_SECONDS)) {
          continue;
        }
        if (lastOfflineMs > 0 && tsSec > 0 && tsSec * 1000 < lastOfflineMs - 5000) {
          continue;
        }
        if (!this.isOwnerCommand(msg, sock)) continue;
        const text = extractMessageText(msg.message);
        if (!isBotCommandText(text)) continue;

        if (parseMenuCommand(text) && !this.menuSentIds.has(msgId)) {
          this.markReplayedCommand(msgId);
          void this.handleMenuCommand(sock, msg);
        } else if (parseSendCommand(text) && !this.sendSentIds.has(msgId)) {
          const replayQuoted = extractQuotedContext(msg.message);
          if (replayQuoted.stanzaId || replayQuoted.quotedMessage) {
            this.markReplayedCommand(msgId);
            void this.handleSendStatusCommand(sock, msg, text);
          }
        } else {
          const stickerCmd = parseStickerCommand(text);
          if (stickerCmd && !this.stickerSentIds.has(msgId)) {
            this.markReplayedCommand(msgId);
            void this.handleStickerCommand(
              sock,
              msg,
              stickerCmd,
              extractStickerRemainderText(text)
            );
          } else if (parseGroupMentionCommand(text) && !this.tagAllSentIds.has(msgId)) {
            this.markReplayedCommand(msgId);
            void this.handleTagAllCommand(sock, msg, text);
          }
        }
      }

      this.offlineBackupConfig.lastCatchUpAt = new Date().toISOString();
      this.offlineBackupConfig.lastSummary = buildBackupSummaryText(
        this.offlineBackupConfig.stats
      );
      await this.persistOfflineBackupConfig();
      void this.backupCurrentSession();
    } finally {
      this.backupCatchUpInProgress = false;
      this.emitState();
    }
  }

  private async handleAutoReply(
    sock: WASocket,
    msg: WAMessage,
    text: string,
    isOfflineEvent = false
  ): Promise<void> {
    const chatJid = msg.key?.remoteJid || '';
    const msgId = msg.key?.id || '';
    if (!chatJid) return;
    if (msgId && this.autoReplyHandledMsgIds.has(msgId)) return;

    // Never answer another bot's message (by bot message ID, command prefix, quoted bot command, or bot signature)
    const preQuotedCtx = extractQuotedContext(msg.message);
    const preQuotedText = extractMessageText(preQuotedCtx.quotedMessage);
    if (
      isLikelyRogueBotMessage({
        messageId: msgId,
        isFromMe: Boolean(msg.key?.fromMe),
        text,
        quotedText: preQuotedText,
      })
    ) {
      return;
    }

    const isGroupChat = chatJid.endsWith('@g.us');
    let isOwnerTagged = false;
    let isReplyToOwner = false;

    if (isGroupChat && !msg.key?.fromMe) {
      const ownerJids = this.collectOwnerIdentityJids(sock);

      const quotedCtx = extractQuotedContext(msg.message);
      const storedOriginal = quotedCtx.stanzaId
        ? this.getStoredMessage(chatJid, quotedCtx.stanzaId)
        : null;
      if (storedOriginal?.key?.fromMe) {
        isReplyToOwner = true;
      } else {
        const quotedRaw = quotedCtx.participant ?? undefined;
        const quotedNorm = normalizeParticipantId(normalizeOwnerDmJid(quotedRaw) || quotedRaw);
        const quotedDm = normalizeOwnerDmJid(quotedRaw);
        if ((quotedNorm && ownerJids.has(quotedNorm)) || (quotedDm && ownerJids.has(quotedDm))) {
          isReplyToOwner = true;
        }
      }

      // Strictly use WhatsApp's actual mentionedJid participant IDs — NEVER text-only @ matching
      const mentionedJids = extractMentionedJids(msg.message);
      isOwnerTagged = isBotMentionedInJids(mentionedJids, ownerJids);
    }

    const ownerDisplayNames =
      isOwnerTagged && sock.user?.name ? [sock.user.name] : undefined;
    const hit = matchAutoReplyRule({
      config: this.autoReplyConfig,
      text,
      chatJid,
      isFromMe: Boolean(msg.key?.fromMe),
      isOwnerTagged,
      isReplyToOwner,
      ownerDisplayNames,
      cooldownMap: this.autoReplyCooldowns,
    });
    if (!hit) return;

    const msgTsMs = this.parseMessageTimestampMs(msg.messageTimestamp);
    const isBeforeListen =
      !isGroupChat &&
      msgTsMs !== null &&
      this.sessionListeningSinceMs > 0 &&
      msgTsMs < this.sessionListeningSinceMs - 5_000;
    if (!isGroupChat && (isOfflineEvent || isBeforeListen) && (!msgTsMs || Date.now() - msgTsMs <= 6 * 60 * 60_000)) {
      await hydrateOfflineDmReviewFromMongo(this.ownerUid);
      const senderName = msg.pushName || chatJid.split('@')[0] || 'Contact';
      const queued = recordOfflineDmEvent(this.ownerUid, {
        id: `ar_${msgId || `${chatJid}_${msgTsMs ?? Date.now()}`}`,
        kind: 'autoreply',
        chatJid,
        senderLabel: senderName,
        preview: hit.matchedKeyword || text.slice(0, 40),
        timestampMs: msgTsMs ?? Date.now(),
        payload: {
          autoReplyText: hit.rule.reply,
          autoReplyRuleId: hit.rule.id,
          autoReplyTrigger: hit.rule.trigger,
          autoReplyMatchedKeyword: hit.matchedKeyword,
          autoReplyCooldownKey: hit.cooldownKey,
        },
      });
      if (queued) this.scheduleOfflineDmReviewPrompt(sock);
      return;
    }

    // Prevent duplicate auto-replies in the same message (including across multiple admin bots)
    if (msgId) {
      this.autoReplyHandledMsgIds.add(msgId);
      if (this.autoReplyHandledMsgIds.size > 1500) {
        const oldest = this.autoReplyHandledMsgIds.values().next().value;
        if (oldest) this.autoReplyHandledMsgIds.delete(oldest);
      }
      if (isGroupChat) {
        const elected = await claimRandomGroupAction({
          groupJid: chatJid,
          kind: 'autoreply',
          eventKey: `${msgId}:${hit.rule.id}`,
          ownerUid: this.ownerUid,
          maxJitterMs: 250,
        });
        if (!elected) return;
      }
    }

    this.autoReplyCooldowns.set(hit.cooldownKey, Date.now());
    if (this.autoReplyCooldowns.size > 2000) {
      const oldest = this.autoReplyCooldowns.keys().next().value;
      if (oldest) this.autoReplyCooldowns.delete(oldest);
    }

    const isGroup = chatJid.endsWith('@g.us');
    const chatLabel = isGroup
      ? this.groups.find((g) => g.jid === chatJid)?.subject || chatJid
      : msg.pushName || chatJid.split('@')[0];
    const senderName = msg.pushName || (msg.key?.participant || chatJid).split('@')[0];

    try {
      // Wait for the active Fake Typing midpoint break (30ms pause) so Auto-Reply
      // sends right at the single middle break while typing resumes naturally.
      const activePulse = this.fakeTypingActivePulses.get(chatJid);
      const pendingTyping = activePulse
        ? activePulse.midpointPromise
        : this.fakeTypingInstantActive.get(chatJid) ??
          this.fakeTypingChatQueues.get(chatJid)?.activePromise ??
          null;
      if (pendingTyping) {
        await Promise.race([
          pendingTyping.catch(() => undefined),
          new Promise<void>((resolve) => {
            const t = setTimeout(resolve, FAKE_TYPING_AUTOREPLY_WAIT_MS);
            if (typeof t.unref === 'function') t.unref();
          }),
        ]);
      }

      const sent = await sock.sendMessage(
        chatJid,
        { text: hit.rule.reply },
        { quoted: msg }
      );
      const sentId = sent?.key?.id;
      if (sentId) {
        this.autoReplySentIds.add(sentId);
        if (this.autoReplySentIds.size > 500) {
          const oldest = this.autoReplySentIds.values().next().value;
          if (oldest) this.autoReplySentIds.delete(oldest);
        }
      }
      this.pushAutoReplyLog({
        ruleId: hit.rule.id,
        trigger: hit.rule.trigger,
        matchedKeyword: hit.matchedKeyword,
        chatJid,
        chatLabel,
        isGroup,
        senderName,
        incomingPreview: text.slice(0, 80),
        replyPreview: hit.rule.reply.slice(0, 120),
        status: 'sent',
      });
    } catch (err) {
      this.pushAutoReplyLog({
        ruleId: hit.rule.id,
        trigger: hit.rule.trigger,
        matchedKeyword: hit.matchedKeyword,
        chatJid,
        chatLabel,
        isGroup,
        senderName,
        incomingPreview: text.slice(0, 80),
        replyPreview: hit.rule.reply.slice(0, 120),
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to send reply',
      });
    }
  }

  private async refreshGroupPicturesInBackground(
    sock: WASocket,
    groupJids: string[]
  ): Promise<void> {
    const PIC_TTL_MS = 6 * 60 * 60 * 1000;
    const now = Date.now();
    let updatedAny = false;
    for (const jid of groupJids) {
      if (!this.isSocketLive() || this.sock !== sock) break;
      const cached = this.groupPictureCache.get(jid);
      if (cached && now - cached.fetchedAtMs < PIC_TTL_MS) continue;
      try {
        const url = await sock.profilePictureUrl(jid, 'image');
        this.groupPictureCache.set(jid, { url: url || null, fetchedAtMs: Date.now() });
        updatedAny = true;
      } catch {
        this.groupPictureCache.set(jid, { url: null, fetchedAtMs: Date.now() });
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (updatedAny) {
      this.groups = this.groups.map((g) => {
        const pic = this.groupPictureCache.get(g.jid);
        return pic
          ? { ...g, pictureUrl: pic.url, profileFetchedAt: new Date(pic.fetchedAtMs).toISOString() }
          : g;
      });
      this.emitState();
    }
  }

  public async getGroupDetails(
    groupJid: string,
    forceRefresh = false
  ): Promise<WhatsAppGroupSummary | null> {
    if (!groupJid.endsWith('@g.us')) return null;
    const now = Date.now();
    const cached = this.groupDetailsCache.get(groupJid);
    const sock = this.sock;

    if (!sock || !this.isSocketLive()) {
      return cached?.data ?? this.groups.find((g) => g.jid === groupJid) ?? null;
    }

    if (!forceRefresh && cached && now - cached.fetchedAtMs < 60_000) {
      return cached.data;
    }

    try {
      const metadata = await this.getCachedGroupMetadata(sock, groupJid, { forceRefresh });
      const participants = Array.isArray(metadata.participants) ? metadata.participants : [];
      const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
      const ownerLidJid = normalizeOwnerDmJid(
        (sock.user as { lid?: string } | undefined)?.lid
      );
      const { isAdmin, isSuperAdmin } = isOwnerAdminInParticipants(
        participants,
        ownerDmJid,
        ownerLidJid
      );
      let pictureUrl = this.groupPictureCache.get(groupJid)?.url ?? null;
      try {
        const freshUrl = await sock.profilePictureUrl(groupJid, 'image');
        pictureUrl = freshUrl || null;
        this.groupPictureCache.set(groupJid, { url: pictureUrl, fetchedAtMs: Date.now() });
      } catch {
        // Keep cached picture URL or null if group has no photo
      }
      const adminsList = participants
        .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
        .map((p) => ({
          jid: p.id,
          name: this.resolveGreetingDisplayName(p.phoneNumber || p.id),
          role: (p.admin === 'superadmin' ? 'owner' : 'admin') as 'owner' | 'admin',
        }));
      const activity = this.groupActivityMap.get(groupJid);
      const ownerJidMeta = metadata.owner || null;
      const details: WhatsAppGroupSummary = {
        jid: metadata.id,
        subject: metadata.subject?.trim() || metadata.id,
        participantCount: participants.length || Number(metadata.size || 0),
        isAdmin,
        isSuperAdmin,
        pictureUrl,
        description: metadata.desc || null,
        owner: ownerJidMeta,
        ownerName: ownerJidMeta ? this.resolveGreetingDisplayName(ownerJidMeta) : null,
        creation: typeof metadata.creation === 'number' ? metadata.creation : null,
        adminCount: adminsList.length,
        admins: adminsList,
        announce: Boolean(metadata.announce),
        restrict: Boolean(metadata.restrict),
        joinApprovalMode: Boolean((metadata as { joinApprovalMode?: boolean }).joinApprovalMode),
        ephemeralDuration:
          typeof metadata.ephemeralDuration === 'number' ? metadata.ephemeralDuration : null,
        activityScore: activity?.score ?? 0,
        lastActivityAt: activity?.lastAt ?? null,
        profileFetchedAt: new Date().toISOString(),
      };
      this.groupNames.set(details.jid, details.subject);
      this.groupDetailsCache.set(groupJid, { data: details, fetchedAtMs: Date.now() });
      this.groups = this.groups.map((g) => (g.jid === groupJid ? details : g));
      this.emitState();
      return details;
    } catch {
      return cached?.data ?? this.groups.find((g) => g.jid === groupJid) ?? null;
    }
  }

  public async processPendingStatuses(params: {
    autoLike: boolean;
  }): Promise<WhatsAppStateSnapshot> {
    if (
      this.statusAutomationConfig.autoViewEnabled ||
      this.statusAutomationConfig.autoLikeEnabled
    ) {
      throw new Error(
        'Turn OFF Auto View before processing Pending Statuses.'
      );
    }
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) {
      throw new Error('Connect WhatsApp first to process Pending Statuses.');
    }
    if (this.pendingStatusProcessing.running) {
      return this.getSnapshot();
    }

    const now = Date.now();
    this.pendingStatuses = prunePendingStatuses(this.pendingStatuses, now);
    const snapshotQueue = [...this.pendingStatuses];
    this.pendingStatusAbort = false;

    this.pendingStatusProcessing = {
      running: true,
      autoLikeForSession: Boolean(params.autoLike),
      total: snapshotQueue.length,
      processed: 0,
      viewed: 0,
      liked: 0,
      failed: 0,
      expired: 0,
      remaining: snapshotQueue.length,
      currentPosterName: null,
      lastError: null,
    };
    this.emitState();

    void (async () => {
      const CONCURRENCY = 4;
      let cursor = 0;
      const runItem = async (item: PendingStatusItem): Promise<void> => {
        if (this.pendingStatusAbort || !this.isSocketLive() || this.sock !== sock) {
          return;
        }
        this.pendingStatusProcessing = {
          ...this.pendingStatusProcessing,
          currentPosterName: item.posterName,
        };

        const rawMsg = this.pendingStatusMessages.get(item.id);
        if (!rawMsg || isPendingStatusExpired(item)) {
          this.pendingStatusProcessing = {
            ...this.pendingStatusProcessing,
            processed: this.pendingStatusProcessing.processed + 1,
            expired: this.pendingStatusProcessing.expired + 1,
          };
          this.pendingStatuses = this.pendingStatuses.filter((s) => s.id !== item.id);
          this.pendingStatusMessages.delete(item.id);
          this.pendingStatusProcessing.remaining = this.pendingStatuses.length;
          return;
        }

        const classified = classifyIncomingStatus(
          rawMsg as unknown as {
            key?: { remoteJid?: string | null; fromMe?: boolean | null; id?: string | null; participant?: string | null; participantPn?: string | null; senderPn?: string | null } | null;
            message?: Record<string, unknown> | null;
            isGroupStatus?: boolean | null;
          }
        );
        const statusId = classified?.statusId || item.id;
        const posterJid = classified?.posterJid || item.posterJid;
        const posterPn = classified?.posterPn;

        // Strict protection: never view or like a non-exempted WhatsApp-hidden status
        if (this.isPosterStatusHidden(posterJid, posterPn)) {
          this.pendingStatuses = this.pendingStatuses.filter((s) => s.id !== item.id);
          this.pendingStatusMessages.delete(item.id);
          this.pendingStatusProcessing = {
            ...this.pendingStatusProcessing,
            processed: this.pendingStatusProcessing.processed + 1,
            remaining: this.pendingStatuses.length,
          };
          return;
        }

        let viewed = this.statusViewedIds.has(statusId);
        let liked = this.statusLikedIds.has(statusId);
        let error: string | undefined;
        const readKey = (classified?.readKey ?? rawMsg.key) as WAMessageKey;
        const keysToRead: WAMessageKey[] = [readKey];
        if (
          classified?.kind === 'status_mention' &&
          rawMsg.key?.id &&
          rawMsg.key.id !== readKey.id
        ) {
          keysToRead.push(rawMsg.key);
        }

        if (!viewed) {
          try {
            await this.markStatusKeysRead(sock, keysToRead);
            viewed = true;
            this.trackBoundedStatusId(this.statusViewedIds, statusId);
            this.pendingStatusProcessing.viewed += 1;
          } catch (err) {
            error = formatWhatsAppConnectionError(err, 'Status unavailable or expired.');
            this.pendingStatusProcessing.failed += 1;
            this.pendingStatusProcessing.lastError = error;
          }
        }

        if (viewed && params.autoLike && !liked && posterJid) {
          const likeRes = await this.sendStatusLikeReaction(sock, {
            reactTargetJid: classified?.reactTargetJid || 'status@broadcast',
            isGroupStatus: classified?.kind === 'group_status',
            readKey,
            posterJid,
            posterPn,
          });
          if (likeRes.ok) {
            liked = true;
            this.trackBoundedStatusId(this.statusLikedIds, statusId);
            this.pendingStatusProcessing.liked += 1;
          } else {
            // One quick retry on transient failure before giving up on the batch item
            await new Promise((resolve) => setTimeout(resolve, 1_200));
            if (!this.pendingStatusAbort && this.isSocketLive() && this.sock === sock) {
              const retryRes = await this.sendStatusLikeReaction(sock, {
                reactTargetJid: classified?.reactTargetJid || 'status@broadcast',
                isGroupStatus: classified?.kind === 'group_status',
                readKey,
                posterJid,
                posterPn,
              });
              if (retryRes.ok) {
                liked = true;
                this.trackBoundedStatusId(this.statusLikedIds, statusId);
                this.pendingStatusProcessing.liked += 1;
              } else {
                error = retryRes.error || likeRes.error || 'Viewed, but failed to like.';
              }
            }
          }
        }

        if (viewed && (!params.autoLike || liked)) {
          this.trackBoundedStatusId(this.statusProcessedIds, statusId);
        }

        this.pushStatusAutomationLog({
          posterJid,
          posterName: item.posterName,
          statusType: item.statusType,
          viewed,
          liked,
          ...(liked ? { emoji: STATUS_LIKE_EMOJI } : {}),
          ...(error ? { error } : {}),
        });

        this.pendingStatuses = this.pendingStatuses.filter((s) => s.id !== item.id);
        this.pendingStatusMessages.delete(item.id);
        this.pendingStatusProcessing = {
          ...this.pendingStatusProcessing,
          processed: this.pendingStatusProcessing.processed + 1,
          remaining: this.pendingStatuses.length,
        };
      };

      const workers = Array.from(
        { length: Math.min(CONCURRENCY, Math.max(1, snapshotQueue.length)) },
        async () => {
          while (cursor < snapshotQueue.length) {
            if (this.pendingStatusAbort || !this.isSocketLive() || this.sock !== sock) break;
            const next = snapshotQueue[cursor];
            cursor += 1;
            await runItem(next);
            this.emitState();
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
      );
      await Promise.all(workers);

      this.pendingStatusProcessing = {
        ...this.pendingStatusProcessing,
        running: false,
        currentPosterName: null,
        remaining: this.pendingStatuses.length,
      };
      this.emitState();
    })();

    return this.getSnapshot();
  }

  public stopPendingStatusProcessing(): WhatsAppStateSnapshot {
    this.pendingStatusAbort = true;
    this.pendingStatusProcessing = {
      ...this.pendingStatusProcessing,
      running: false,
      currentPosterName: null,
    };
    this.emitState();
    return this.getSnapshot();
  }

  public clearPendingStatuses(): WhatsAppStateSnapshot {
    this.pendingStatusAbort = true;
    this.pendingStatuses = [];
    this.pendingStatusMessages.clear();
    this.pendingStatusProcessing = { ...DEFAULT_PENDING_STATUS_PROGRESS };
    this.emitState();
    return this.getSnapshot();
  }

  private trackBoundedStatusId(set: Set<string>, id: string): void {
    set.add(id);
    if (set.size > 2000) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
  }

  private async markStatusKeysRead(
    sock: WASocket,
    keysToRead: WAMessageKey[]
  ): Promise<void> {
    try {
      await sock.readMessages(keysToRead);
    } catch (primaryErr) {
      // Do not bypass rate-limit backoff with extra receipts
      if (isWhatsAppRateLimitError(primaryErr)) {
        throw primaryErr;
      }
      // Baileys readMessages() calls fetchPrivacySettings() before every read;
      // if that query times out transiently, send the read receipt directly.
      const sendReceipt = (sock as unknown as {
        sendReceipt?: (
          jid: string,
          participant: string | undefined,
          messageIds: string[],
          type: 'read' | 'read-self'
        ) => Promise<void>;
      }).sendReceipt;
      if (typeof sendReceipt !== 'function') {
        throw primaryErr;
      }
      let sentAny = false;
      for (const k of keysToRead) {
        if (!k?.remoteJid || !k?.id || k.fromMe) continue;
        await sendReceipt(k.remoteJid, k.participant || undefined, [k.id], 'read');
        sentAny = true;
      }
      if (!sentAny) {
        throw primaryErr;
      }
    }
  }

  private buildStatusReactJidList(posterJid: string, posterPn?: string | null): string[] {
    const aliases = this.getContactAliases(posterJid, posterPn);
    const out = new Set<string>();
    for (const alias of aliases) {
      if (alias && (alias.endsWith('@s.whatsapp.net') || alias.endsWith('@lid'))) {
        out.add(alias);
      }
    }
    const cleanPoster = normalizeStatusContactJid(posterJid);
    if (cleanPoster && (cleanPoster.endsWith('@s.whatsapp.net') || cleanPoster.endsWith('@lid'))) {
      out.add(cleanPoster);
    }
    const cleanPn = normalizeStatusContactJid(posterPn);
    if (cleanPn && (cleanPn.endsWith('@s.whatsapp.net') || cleanPn.endsWith('@lid'))) {
      out.add(cleanPn);
    }
    return [...out];
  }

  private async sendStatusLikeReaction(
    sock: WASocket,
    params: {
      reactTargetJid: string;
      isGroupStatus: boolean;
      readKey: WAMessageKey;
      posterJid: string;
      posterPn?: string | null;
    }
  ): Promise<{ ok: boolean; error?: string }> {
    const { reactTargetJid, isGroupStatus, readKey, posterJid, posterPn } = params;
    const statusJidList = isGroupStatus
      ? []
      : this.buildStatusReactJidList(posterJid, posterPn);
    const primaryParticipant = readKey.participant || posterJid || posterPn || undefined;
    const sendOpts = isGroupStatus
      ? undefined
      : statusJidList.length > 0
      ? { statusJidList }
      : posterJid
      ? { statusJidList: [posterJid] }
      : undefined;

    try {
      await sock.sendMessage(
        reactTargetJid,
        {
          react: {
            text: STATUS_LIKE_EMOJI,
            key: {
              ...readKey,
              remoteJid: reactTargetJid,
              ...(primaryParticipant ? { participant: primaryParticipant } : {}),
            },
          },
        },
        sendOpts
      );
      return { ok: true };
    } catch (firstErr) {
      if (isWhatsAppRateLimitError(firstErr)) {
        this.noteWhatsAppRateLimit('statusLikeReaction', 60_000);
        return {
          ok: false,
          error: 'WhatsApp temporarily rate-limited status reactions. Will retry automatically.',
        };
      }
      // Fallback: if the sender has an alternate PN/LID alias, retry once using that participant JID
      const altParticipant = statusJidList.find(
        (jid) => jid !== primaryParticipant && normalizeStatusContactJid(jid) !== normalizeStatusContactJid(primaryParticipant)
      );
      if (altParticipant && !isGroupStatus) {
        try {
          await sock.sendMessage(
            reactTargetJid,
            {
              react: {
                text: STATUS_LIKE_EMOJI,
                key: {
                  ...readKey,
                  remoteJid: reactTargetJid,
                  participant: altParticipant,
                },
              },
            },
            sendOpts
          );
          return { ok: true };
        } catch (secondErr) {
          if (isWhatsAppRateLimitError(secondErr)) {
            this.noteWhatsAppRateLimit('statusLikeReaction', 60_000);
          }
          return {
            ok: false,
            error: secondErr instanceof Error ? secondErr.message : 'Viewed status, but failed to like.',
          };
        }
      }
      return {
        ok: false,
        error: firstErr instanceof Error ? firstErr.message : 'Viewed status, but failed to like.',
      };
    }
  }

  private scheduleStatusAutoLikeRetry(
    sock: WASocket,
    msg: WAMessage,
    msgId: string,
    prevAttempts: number
  ): void {
    const RETRY_DELAYS_MS = [2_000, 6_000, 15_000];
    if (prevAttempts >= RETRY_DELAYS_MS.length) {
      this.statusRetryTimers.delete(msgId);
      return;
    }
    if (this.statusRetryTimers.has(msgId)) return;
    if (this.disposed || this.manualDisconnect || !this.isSocketLive() || this.sock !== sock) {
      return;
    }
    const baseDelay = RETRY_DELAYS_MS[prevAttempts];
    const rateWaitMs = this.isRateLimitBackoffActive()
      ? Math.max(baseDelay, this.rateLimitBackoffUntilMs - Date.now() + 1_500)
      : baseDelay;
    const delayMs = Math.min(rateWaitMs, 130_000);

    const timer = setTimeout(() => {
      this.statusRetryTimers.delete(msgId);
      if (
        this.disposed ||
        this.manualDisconnect ||
        !this.isSocketLive() ||
        this.sock !== sock ||
        !this.statusAutomationConfig.autoViewEnabled ||
        this.statusProcessedIds.has(msgId)
      ) {
        return;
      }
      void this.handleIncomingStatus(sock, msg, prevAttempts + 1);
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.statusRetryTimers.set(msgId, { timer, attempts: prevAttempts + 1 });
  }

  private async handleIncomingStatus(
    sock: WASocket,
    msg: WAMessage,
    retryAttempt = 0
  ): Promise<void> {
    const classified = classifyIncomingStatus(
      msg as unknown as {
        key?: { remoteJid?: string | null; fromMe?: boolean | null; id?: string | null; participant?: string | null; participantPn?: string | null; senderPn?: string | null } | null;
        message?: Record<string, unknown> | null;
        isGroupStatus?: boolean | null;
      }
    );
    if (!classified) return;

    const msgId = classified.statusId;
    if (this.statusProcessedIds.has(msgId)) return;

    const posterJid = classified.posterJid;
    const posterPn = classified.posterPn;

    // Resolve LID↔PN on demand if the status sender is unmapped and we have hidden contacts
    if (this.statusHiddenJids.size > 0 && posterJid) {
      const lidMapping = (
        sock as unknown as {
          signalRepository?: {
            lidMapping?: {
              getPNForLID?: (lid: string) => Promise<string | null | undefined>;
              getLIDForPN?: (pn: string) => Promise<string | null | undefined>;
            };
          };
        }
      )?.signalRepository?.lidMapping;
      if (lidMapping) {
        try {
          if (posterJid.endsWith('@lid') && !this.lidToPn.has(posterJid) && lidMapping.getPNForLID) {
            const pn = await lidMapping.getPNForLID(posterJid);
            if (pn) this.recordLidPnMapping(posterJid, pn);
          } else if (
            posterJid.endsWith('@s.whatsapp.net') &&
            !this.getContactAliases(posterJid, posterPn).some((a) => a.endsWith('@lid')) &&
            lidMapping.getLIDForPN
          ) {
            const lid = await lidMapping.getLIDForPN(posterJid);
            if (lid) this.recordLidPnMapping(lid, posterJid);
          }
        } catch {
          // Non-fatal LID lookup failure
        }
      }
    }

    const posterAliases = this.getContactAliases(posterJid, posterPn);
    const hasLidAlias = posterAliases.some((a) => a.endsWith('@lid'));
    const hasPnAlias = posterAliases.some((a) => a.endsWith('@s.whatsapp.net'));

    // Strict hidden/muted status check: NEVER view, like, or queue statuses
    // from contacts hidden on WhatsApp unless the user explicitly exempted them.
    if (this.isPosterStatusHidden(posterJid, posterPn)) {
      this.recordHiddenStatusDecision({
        kind: classified.kind,
        decision: 'SKIP_HIDDEN',
        posterJid,
        posterPn,
        aliasCount: posterAliases.length,
        lidMapped: hasLidAlias && hasPnAlias,
      });
      // Only refresh contact display/active status metadata — never read, like, or queue
      this.recordMessageContactMeta(msg);
      this.recordHiddenStatusActivity(posterJid, posterPn);
      this.rebuildHiddenStatusState();
      this.emitState();
      return;
    }

    const matchedHiddenButExempt =
      this.statusHiddenJids.size > 0 &&
      posterAliases.some((a) => this.statusHiddenJids.has(a));
    this.recordHiddenStatusDecision({
      kind: classified.kind,
      decision: matchedHiddenButExempt ? 'ALLOW_EXEMPT' : 'ALLOW_NOT_HIDDEN',
      posterJid,
      posterPn,
      aliasCount: posterAliases.length,
      lidMapped: hasLidAlias && hasPnAlias,
    });

    const contact = this.lookupContactForSender(posterJid, posterPn);
    const posterInfo = resolveSenderDisplay({
      contact,
      pushName: msg.pushName,
      participantPn: posterPn,
      senderJid: posterJid,
    });
    const content = extractDeletedContent(classified.contentMessage);
    const statusType =
      classified.kind === 'group_status'
        ? `Group Status • ${content.messageType}`
        : classified.kind === 'status_mention'
          ? classified.isGroupMention
            ? 'Group Mentioned Status'
            : 'Mentioned Status'
          : content.messageType;

    // When Auto View is OFF, store incoming statuses into Pending Status queue
    // and never like them (Auto-Like is strictly under Auto-View).
    if (!this.statusAutomationConfig.autoViewEnabled) {
      const nowMs = Date.now();
      const rawTs = Number(msg.messageTimestamp || 0);
      const postedMs = rawTs > 1_000_000_000 ? rawTs * 1000 : nowMs;
      if (!this.pendingStatuses.some((s) => s.id === msgId)) {
        const entry: PendingStatusItem = {
          id: msgId,
          posterJid,
          posterName: posterInfo.displayName,
          statusType,
          receivedAt: new Date(postedMs).toISOString(),
          expiresAtMs: postedMs + STATUS_EXPIRY_MS,
        };
        this.pendingStatuses = prunePendingStatuses(
          [entry, ...this.pendingStatuses],
          nowMs,
          MAX_PENDING_STATUSES
        );
        this.pendingStatusMessages.set(msgId, msg);
        this.emitState();
      }
      return;
    }

    this.pendingStatuses = this.pendingStatuses.filter((s) => s.id !== msgId);
    this.pendingStatusMessages.delete(msgId);

    let viewed = this.statusViewedIds.has(msgId);
    let liked = this.statusLikedIds.has(msgId);
    let error: string | undefined;

    const readKey = classified.readKey as WAMessageKey;
    const keysToRead: WAMessageKey[] = [readKey];
    if (classified.kind === 'status_mention' && msg.key?.id && msg.key.id !== readKey.id) {
      keysToRead.push(msg.key);
    }

    if (!viewed) {
      try {
        await this.markStatusKeysRead(sock, keysToRead);
        viewed = true;
        this.trackBoundedStatusId(this.statusViewedIds, msgId);
      } catch (err) {
        if (isWhatsAppRateLimitError(err)) {
          this.noteWhatsAppRateLimit('statusAutoView', 60_000);
        }
        error = formatWhatsAppConnectionError(err, 'Failed to view status.');
      }
    }

    // Auto-Like is strictly under Auto-View: only like after viewing succeeded.
    const wantLike =
      this.statusAutomationConfig.autoViewEnabled &&
      this.statusAutomationConfig.autoLikeEnabled &&
      Boolean(posterJid);
    const shouldLike = viewed && wantLike && !liked;

    const emoji = STATUS_LIKE_EMOJI;

    if (shouldLike) {
      const likeRes = await this.sendStatusLikeReaction(sock, {
        reactTargetJid: classified.reactTargetJid,
        isGroupStatus: classified.kind === 'group_status',
        readKey,
        posterJid,
        posterPn,
      });
      if (likeRes.ok) {
        liked = true;
        this.trackBoundedStatusId(this.statusLikedIds, msgId);
      } else {
        error = likeRes.error || 'Viewed status, but failed to like.';
      }
    }

    const fullyCompleted = viewed && (!wantLike || liked);
    if (fullyCompleted) {
      this.trackBoundedStatusId(this.statusProcessedIds, msgId);
      const pendingRetry = this.statusRetryTimers.get(msgId);
      if (pendingRetry) {
        clearTimeout(pendingRetry.timer);
        this.statusRetryTimers.delete(msgId);
      }
    } else {
      // Never permanently skip a status whose view or like failed — retry automatically.
      this.scheduleStatusAutoLikeRetry(sock, msg, msgId, retryAttempt);
    }

    // Only log final completion or final failure (plus initial attempt) to avoid noisy duplicate rows
    if (fullyCompleted || retryAttempt === 0 || retryAttempt >= 3) {
      this.pushStatusAutomationLog({
        posterJid,
        posterName: posterInfo.displayName,
        statusType,
        viewed,
        liked,
        ...(liked ? { emoji } : {}),
        ...(error ? { error } : {}),
      });
    }
  }

  private async handleMessageEdit(
    sock: WASocket,
    params: {
      chatJid: string;
      targetId: string;
      editFromMe: boolean;
      editParticipant?: string;
      editParticipantPn?: string;
      editPushName?: string;
      newText: string;
      newMessage: Record<string, unknown>;
      isOfflineEvent?: boolean;
      eventTimestampMs?: number;
      bypassOfflineReview?: boolean;
    }
  ): Promise<void> {
    const {
      chatJid,
      targetId,
      editFromMe,
      editParticipant,
      editParticipantPn,
      editPushName,
      newText,
      newMessage,
      isOfflineEvent,
      eventTimestampMs,
      bypassOfflineReview,
    } = params;

    // Never forward status edits to Self DM — only groups or 1v1 chats
    if (!isAntiEditEnabledForChat(this.antiEditConfig, chatJid)) return;
    if (editFromMe) return;
    if (
      this.tagAllProcessedIds.has(targetId) ||
      this.tagAllSentIds.has(targetId) ||
      this.menuSentIds.has(targetId) ||
      this.botEditedIds.has(targetId)
    ) {
      return;
    }

    const dedupeKey = `${targetId}::${newText}`;
    if (!bypassOfflineReview && isOfflineEvent) {
      const evTs = eventTimestampMs ?? Date.now();
      if (Date.now() - evTs <= 6 * 60 * 60_000) {
        const isGroupEdit = chatJid.endsWith('@g.us');
        const senderLabel = editPushName || (editParticipant || chatJid).split('@')[0] || 'Contact';
        if (isGroupEdit) {
          await hydrateOfflineGroupReviewFromMongo(chatJid);
          const rawSender = editParticipant || chatJid;
          const queued = recordOfflineGroupViolation(chatJid, {
            id: `edt_${dedupeKey}`,
            messageKey: null,
            senderJid: normalizeOwnerDmJid(rawSender) || rawSender,
            rawSenderJid: rawSender,
            kind: 'antiedit',
            timestampMs: evTs,
            reason: 'Edited message while offline',
            meta: {
              targetId,
              editParticipant,
              editParticipantPn,
              editPushName,
              newText,
              newMessage,
            },
          });
          if (queued) this.scheduleOfflineReviewPrompt(sock, chatJid);
          return;
        }
        await hydrateOfflineDmReviewFromMongo(this.ownerUid);
        const queued = recordOfflineDmEvent(this.ownerUid, {
          id: `edt_${dedupeKey}`,
          kind: 'antiedit',
          chatJid,
          senderLabel,
          timestampMs: evTs,
          payload: {
            targetId,
            participant: editParticipant,
            participantPn: editParticipantPn,
            pushName: editPushName,
            newText,
            newMessage,
          },
        });
        if (queued) this.scheduleOfflineDmReviewPrompt(sock);
        return;
      }
    }

    if (this.antiEditProcessedIds.has(dedupeKey)) return;
    this.antiEditProcessedIds.add(dedupeKey);
    if (this.antiEditProcessedIds.size > 1000) {
      const oldest = this.antiEditProcessedIds.values().next().value;
      if (oldest) this.antiEditProcessedIds.delete(oldest);
    }

    const stored = this.getStoredMessage(chatJid, targetId);
    const beforeText = extractEditedMessageText(
      (stored?.message as Record<string, unknown> | undefined) ?? null
    );

    // Update stored message so repeated edits catch the latest previous version
    if (stored?.key) {
      this.indexStoredMessage(
        {
          ...stored,
          message: newMessage as proto.IMessage,
        },
        true,
        false
      );
    }

    if (beforeText !== null && beforeText === newText) {
      return;
    }
    const displayBeforeText =
      beforeText ?? '(Original message unavailable — sent before PHANTOM captured it)';

    const isGroup = chatJid.endsWith('@g.us');
    if (isGroup) {
      const elected = await claimRandomGroupAction({
        groupJid: chatJid,
        kind: 'antiedit',
        eventKey: dedupeKey,
        ownerUid: this.ownerUid,
      });
      if (!elected) return;
    }
    const groupName = isGroup
      ? this.groupNames.get(chatJid) ||
        (await this.resolveGroupLabel(sock, chatJid)).replace(/\s*\([^)]+@g\.us\)$/, '')
      : undefined;
    const chatLabel = isGroup ? groupName || chatJid : '1v1 Private Chat';

    const storedKeyExtra = (stored?.key ?? {}) as {
      participantPn?: string;
      senderPn?: string;
      remoteJidAlt?: string;
    };
    const senderJid =
      (isGroup ? stored?.key?.participant || editParticipant : chatJid) ||
      editParticipant ||
      chatJid;
    const senderPn = isGroup
      ? storedKeyExtra.participantPn || storedKeyExtra.senderPn || editParticipantPn
      : storedKeyExtra.remoteJidAlt || storedKeyExtra.senderPn || editParticipantPn;

    const contact = this.lookupContactForSender(senderJid, senderPn);
    const senderInfo = resolveSenderDisplay({
      contact,
      pushName: stored?.pushName || editPushName,
      participantPn: senderPn,
      senderJid,
    });

    const editedAtLabel = this.formatTimestampShort(Date.now()) || new Date().toISOString();
    const sentAtLabel = this.formatTimestampShort(stored?.messageTimestamp);

    const reportText = buildAntiEditReport({
      senderName: senderInfo.displayName,
      senderPhone: senderInfo.phoneDisplay,
      senderUsername: senderInfo.username,
      isGroup,
      groupName,
      beforeText: displayBeforeText,
      afterText: newText,
      sentAtLabel,
      editedAtLabel,
    });

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const primaryDmJid = ownerDmJid ?? ownerLidJid;
    const fallbackDmJid =
      ownerLidJid && primaryDmJid && ownerLidJid !== primaryDmJid ? ownerLidJid : null;

    if (!primaryDmJid) {
      this.pushAntiEditLog({
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        beforeText: displayBeforeText,
        afterText: newText,
        dmStatus: 'skipped',
        dmError: 'Owner Self DM JID unavailable.',
        status: 'recovered',
      });
      return;
    }

    try {
      try {
        await sock.sendMessage(primaryDmJid, { text: reportText });
      } catch (primaryErr) {
        if (fallbackDmJid) {
          await sock.sendMessage(fallbackDmJid, { text: reportText });
        } else {
          throw primaryErr;
        }
      }
      this.pushAntiEditLog({
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        beforeText: displayBeforeText,
        afterText: newText,
        dmStatus: 'sent',
        status: 'recovered',
      });
    } catch (err) {
      const dmError = err instanceof Error ? err.message : 'Failed to send edit report.';
      this.pushAntiEditLog({
        chatJid,
        chatLabel,
        isGroup,
        senderName: senderInfo.displayName,
        senderPhone: senderInfo.phoneDisplay,
        senderJid,
        beforeText: displayBeforeText,
        afterText: newText,
        dmStatus: 'failed',
        dmError,
        status: 'error',
        error: dmError,
      });
    }
  }

  private async handleStickerCommand(
    sock: WASocket,
    msg: WAMessage,
    command: '.sticker' | '.antisticker',
    remainderText = ''
  ): Promise<void> {
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid;
    if (!msgId || !chatJid || !msg.message) return;

    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const fromOwner = this.isOwnerCommand(msg);
    const isGroup = chatJid.endsWith('@g.us');
    if (!fromOwner) return;

    if (this.stickerProcessedIds.has(msgId)) return;
    this.stickerProcessedIds.add(msgId);
    if (this.stickerProcessedIds.size > 500) {
      const oldest = this.stickerProcessedIds.values().next().value;
      if (oldest) this.stickerProcessedIds.delete(oldest);
    }

    const chatLabel = isGroup
      ? this.groupNames.get(chatJid) || chatJid
      : resolveSenderDisplay({
          contact: this.lookupContactForSender(chatJid, null),
          senderJid: chatJid,
        }).displayName;

    // Edit owner's command in place in plain text (keeping trailing text + note) — NEVER delete.
    // Never claim ✅ until conversion and send actually succeed!
    const triggerDeleted = false;
    const markStickerWorking = () =>
      this.editCommandReply(
        sock,
        chatJid,
        msg.key,
        remainderText
          ? `${remainderText}\n\n⏳ Working on sticker...`
          : command === '.antisticker'
            ? '⏳ Converting to original media...'
            : '⏳ Creating sticker...'
      ).catch(() => undefined);
    const markStickerDone = (note?: string) =>
      this.editCommandReply(
        sock,
        chatJid,
        msg.key,
        remainderText
          ? `${remainderText}\n\n✅ ${note || 'Sticker processed.'}`
          : `✅ ${note || (command === '.antisticker' ? 'Converted to original media.' : 'Sticker sent.')}`
      ).catch(() => undefined);
    await markStickerWorking();

    const quotedCtx = extractQuotedContext(msg.message);
    const hasQuotedReply = Boolean(quotedCtx.stanzaId || quotedCtx.quotedMessage);

    // WhatsApp strips audioMessage from quoted Sound Stickers (WAWebStickersGenerateStickerMessageProto),
    // so prefer the full stored message whenever available.
    const stored = hasQuotedReply
      ? this.getStoredMessage(chatJid, quotedCtx.stanzaId) ||
        (quotedCtx.stanzaId ? this.getStoredMessage('status@broadcast', quotedCtx.stanzaId) : null)
      : null;

    const storedExtracted = stored?.message
      ? extractDeletedContent(stored.message as Record<string, unknown>)
      : null;

    const targetMessage = hasQuotedReply
      ? stored?.message &&
        (storedExtracted?.stickerAudioNode ||
          this.hasMessageMediaKey(stored) ||
          !quotedCtx.quotedMessage)
        ? (stored.message as Record<string, unknown>)
        : mergeQuotedWithStoredMessage(
            quotedCtx.quotedMessage,
            (stored?.message as Record<string, unknown> | undefined) ?? null
          ) ?? (quotedCtx.quotedMessage as Record<string, unknown> | null)
      : null;

    const content = extractDeletedContent(targetMessage);
    const docMime = (content.mimetype || '').split(';')[0].trim().toLowerCase();
    const documentMediaKind: 'image' | 'video' | 'gif' | 'unsupported' | undefined =
      content.downloadableType === 'document'
        ? docMime === 'image/gif'
          ? 'gif'
          : docMime.startsWith('image/')
          ? 'image'
          : docMime.startsWith('video/')
          ? 'video'
          : 'unsupported'
        : undefined;

    const sourceMsg: WAMessage = stored?.message
      ? stored
      : {
          key: {
            remoteJid: chatJid,
            id: quotedCtx.stanzaId || msgId,
            fromMe: false,
            ...(quotedCtx.participant ? { participant: quotedCtx.participant } : {}),
          },
          message: (targetMessage || {}) as proto.IMessage,
        };

    const recordSent = (sent?: WAMessage) => {
      const sentId = sent?.key?.id;
      if (sentId) {
        this.stickerSentIds.add(sentId);
        if (this.stickerSentIds.size > 500) {
          const oldest = this.stickerSentIds.values().next().value;
          if (oldest) this.stickerSentIds.delete(oldest);
        }
      }
    };

    try {
      const validation = validateStickerTarget({
        command,
        hasQuotedReply,
        sourceType: content.downloadableType || 'other',
        allowStickerSource: true,
        documentMediaKind,
      });
      if (!validation.ok) {
        throw new Error(validation.error);
      }

      if (command === '.sticker') {
        if (!content.mediaNodeKey || !content.mediaNode || !content.downloadableType) {
          throw new Error('Media data is missing or expired.');
        }
        const buffer = await this.downloadAnyMediaBuffer(
          sock,
          sourceMsg,
          content.downloadableType,
          content.mediaNodeKey,
          content.mediaNode
        );

        const isStickerInput = content.downloadableType === 'sticker';
        const isGif = isAnimatedGifMedia({
          mimetype: content.mimetype,
          gifPlayback: Boolean(content.mediaNode?.gifPlayback),
        });
        const isVideoInput =
          content.downloadableType === 'video' || documentMediaKind === 'video';
        const isImageInput =
          content.downloadableType === 'image' || documentMediaKind === 'image';

        if (isStickerInput) {
          const isAnimated =
            Boolean(content.mediaNode.isAnimated) || buffer.includes(Buffer.from('ANIM'));
          const stickerAudioNode = content.stickerAudioNode || storedExtracted?.stickerAudioNode;
          let validatedSound: Buffer | undefined;
          let soundCheckNote: string | undefined;

          if (stickerAudioNode && canChatCarryStickerSound(chatJid)) {
            try {
              const rawAudio = await this.downloadAnyMediaBuffer(
                sock,
                sourceMsg,
                'audio',
                'audioMessage',
                stickerAudioNode
              );
              const fmt = isSupportedStickerAudioBuffer(rawAudio);
              if (fmt.supported) {
                validatedSound = rawAudio;
              } else {
                soundCheckNote =
                  'Attached audio format is unsupported by WhatsApp Sound Stickers; sent sticker without sound.';
              }
            } catch {
              soundCheckNote =
                'WhatsApp did not expose the sticker audio track; sent sticker without sound.';
            }
          }

          const webp = await repackStickerWebp(buffer, isAnimated);
          let sent: WAMessage | undefined;
          let sentWithSound = false;
          if (validatedSound) {
            try {
              sent = await sock.sendMessage(chatJid, {
                sticker: webp,
                sound: validatedSound,
              } as Parameters<WASocket['sendMessage']>[1]);
              sentWithSound = true;
            } catch {
              sent = await sock.sendMessage(chatJid, { sticker: webp });
              soundCheckNote =
                'WhatsApp rejected the sound payload; sent animated sticker without sound.';
            }
          } else {
            sent = await sock.sendMessage(chatJid, { sticker: webp });
          }

          recordSent(sent);
          this.pushStickerLog({
            command,
            chatJid,
            chatLabel,
            sourceType: 'sticker',
            outputType: sentWithSound
              ? 'sound-sticker'
              : isAnimated
              ? 'animated-sticker'
              : 'sticker',
            triggerDeleted,
            note:
              soundCheckNote ||
              (sentWithSound
                ? 'Re-encoded animated sound sticker.'
                : isAnimated
                ? 'Re-encoded animated WhatsApp sticker.'
                : 'Re-encoded static 512×512 WhatsApp sticker.'),
            status: 'sent',
          });
          await markStickerDone(soundCheckNote || 'Sticker sent.');
          return;
        }

        if (isImageInput && !isGif) {
          const ext = resolveMediaExtFromMime(content.mimetype, 'jpg');
          const origMime = content.mimetype || (ext === 'png' ? 'image/png' : 'image/jpeg');
          const webp = await convertImageToFullSticker(buffer, ext);
          const sent = await sock.sendMessage(chatJid, { sticker: webp });
          recordSent(sent);
          await this.saveStickerOriginal({
            originalBuffer: buffer,
            sourceType: 'image',
            mimetype: origMime,
            ext,
            webpBuffer: webp,
            sentMsg: sent,
          });
          this.pushStickerLog({
            command,
            chatJid,
            chatLabel,
            sourceType: 'image',
            outputType: 'sticker',
            triggerDeleted,
            note: '512×512 sticker sent; original saved for .antisticker.',
            status: 'sent',
          });
        } else if (isVideoInput || isGif || documentMediaKind === 'gif') {
          const ext = resolveMediaExtFromMime(
            content.mimetype,
            isGif || documentMediaKind === 'gif' ? 'gif' : 'mp4'
          );
          const {
            webp,
            hadAudio,
            soundOgg,
            durationSec,
            soundDurationSec,
          } = await convertVideoToAnimatedSticker(buffer, ext);
          const supportsSound = Boolean(
            soundOgg &&
              isSupportedStickerAudioBuffer(soundOgg).supported &&
              canChatCarryStickerSound(chatJid)
          );

          let sent: WAMessage | undefined;
          let sentWithSound = false;
          let note: string | undefined;

          if (supportsSound && soundOgg) {
            try {
              sent = await sock.sendMessage(chatJid, {
                sticker: webp,
                sound: soundOgg,
              } as Parameters<WASocket['sendMessage']>[1]);
              sentWithSound = true;
              note = `${durationSec.toFixed(1).replace(/\.0$/, '')}s video · ${soundDurationSec
                .toFixed(1)
                .replace(/\.0$/, '')}s sound (≤30s)`;
            } catch (soundErr) {
              console.warn(
                '[baileysManager] WhatsApp rejected sound sticker payload, sending silent sticker:',
                soundErr instanceof Error ? soundErr.message : String(soundErr)
              );
              sent = await sock.sendMessage(chatJid, { sticker: webp });
              note =
                soundErr instanceof Error
                  ? `Sound track rejected (${soundErr.message}); sent silent animated sticker.`
                  : 'Sound track rejected; sent silent animated sticker.';
            }
          } else {
            sent = await sock.sendMessage(chatJid, { sticker: webp });
            if (hadAudio && !canChatCarryStickerSound(chatJid)) {
              note =
                'This chat type does not support WhatsApp Sound Stickers; sent silent animated sticker.';
            } else if (hadAudio && !soundOgg) {
              note =
                'Audio could not be encoded within WhatsApp limits (Ogg Opus, ≤30s, ≤1 MB); sent silent animated sticker.';
            } else {
              note = `${durationSec.toFixed(1).replace(/\.0$/, '')}s animated sticker`;
            }
          }

          recordSent(sent);
          await markStickerDone(note || 'Sticker sent.');
          void this.saveStickerOriginal({
            originalBuffer: buffer,
            sourceType: 'video',
            mimetype: content.mimetype || (isGif ? 'image/gif' : 'video/mp4'),
            ext,
            webpBuffer: webp,
            sentMsg: sent,
          });
          this.pushStickerLog({
            command,
            chatJid,
            chatLabel,
            sourceType: isVideoInput ? 'video' : 'image',
            outputType: sentWithSound ? 'sound-sticker' : 'animated-sticker',
            triggerDeleted,
            ...(note ? { note } : {}),
            status: 'sent',
          });
        } else {
          throw new Error(
            'Unsupported media format for .sticker. Reply to a picture, animated GIF, short video, or sticker.'
          );
        }
        return;
      }

      // .antisticker: check whether the hidden uncropped original photo/video still exists first!
      const quotedFileShaHex = normalizeFileSha256Hex(content.mediaNode?.fileSha256);
      const trySendOriginal = async (match: StickerOriginalRecord | null): Promise<boolean> => {
        if (!match) return false;
        const fullPath = path.resolve(this.paths.STICKER_ORIGINALS_DIR, path.basename(match.filename));
        if (!fullPath.startsWith(this.paths.STICKER_ORIGINALS_DIR + path.sep)) return false;
        if (!(await fileExists(fullPath))) return false;
        const origBuf = await fs.readFile(fullPath);
        const sent =
          match.sourceType === 'video'
            ? await sock.sendMessage(chatJid, {
                video: origBuf,
                mimetype: match.mimetype || 'video/mp4',
              })
            : await sock.sendMessage(chatJid, {
                image: origBuf,
                mimetype: match.mimetype || 'image/jpeg',
              });
        recordSent(sent);
        this.pushStickerLog({
          command,
          chatJid,
          chatLabel,
          sourceType: 'sticker',
          outputType: match.sourceType,
          triggerDeleted,
          note:
            match.sourceType === 'video'
              ? 'Restored FULL original uncropped video & sound.'
              : 'Restored FULL original uncropped photo.',
          status: 'sent',
        });
        await markStickerDone('Original media restored.');
        return true;
      };

      const directOriginal = findStickerOriginal(this.stickerOriginals, {
        msgId: quotedCtx.stanzaId,
        fileSha256Hex: quotedFileShaHex,
      });
      if (await trySendOriginal(directOriginal)) {
        return;
      }

      if (!content.mediaNodeKey || !content.mediaNode) {
        throw new Error('Sticker data is missing or expired.');
      }

      const stickerBuf = await this.downloadAnyMediaBuffer(
        sock,
        sourceMsg,
        'sticker',
        content.mediaNodeKey,
        content.mediaNode
      );

      // Second lookup by exact WebP SHA-256 (works even if saved to Favorites or forwarded!)
      const webpSha256 = crypto.createHash('sha256').update(stickerBuf).digest('hex');
      const shaOriginal = findStickerOriginal(this.stickerOriginals, {
        msgId: quotedCtx.stanzaId,
        webpSha256,
        fileSha256Hex: quotedFileShaHex,
      });
      if (await trySendOriginal(shaOriginal)) {
        return;
      }

      // Fallback for external/older stickers where no original is stored
      let soundBuffer: Buffer | undefined;
      let note: string | undefined;
      const stickerAudioNode = content.stickerAudioNode || storedExtracted?.stickerAudioNode;
      if (stickerAudioNode) {
        try {
          soundBuffer = await this.downloadAnyMediaBuffer(
            sock,
            sourceMsg,
            'audio',
            'audioMessage',
            stickerAudioNode
          );
        } catch {
          note =
            'WhatsApp did not expose the sticker audio track; recovered visual only (sound could not be restored).';
        }
      }

      const isAnimated =
        Boolean(content.mediaNode.isAnimated) ||
        stickerBuf.includes(Buffer.from('ANIM'));

      const converted = await convertStickerToMedia(stickerBuf, isAnimated, soundBuffer);
      const sent =
        converted.type === 'video'
          ? await sock.sendMessage(chatJid, {
              video: converted.buffer,
              mimetype: converted.mimetype,
              ...(note ? { caption: `ℹ️ ${note}` } : {}),
            })
          : await sock.sendMessage(chatJid, {
              image: converted.buffer,
              mimetype: converted.mimetype,
              ...(note ? { caption: `ℹ️ ${note}` } : {}),
            });
      recordSent(sent);

      this.pushStickerLog({
        command,
        chatJid,
        chatLabel,
        sourceType: 'sticker',
        outputType: converted.type,
        triggerDeleted,
        ...(converted.hasSound
          ? { note: 'Converted sticker with recoverable WhatsApp audio.' }
          : note
          ? { note }
          : {
              note: isAnimated
                ? 'Converted animated sticker to MP4 (no original audio/quality metadata stored by WhatsApp).'
                : 'Converted static sticker to PNG image.',
            }),
        status: 'sent',
      });
      await markStickerDone('Converted to original media.');
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Sticker conversion failed.';
      this.pushStickerLog({
        command,
        chatJid,
        chatLabel,
        sourceType:
          content.downloadableType === 'image' ||
          content.downloadableType === 'video' ||
          content.downloadableType === 'sticker'
            ? content.downloadableType
            : 'other',
        triggerDeleted,
        status: 'error',
        error: errorMessage,
      });
      if (!triggerDeleted && msg.key?.fromMe) {
        const editedErr = await this.editCommandReply(sock, chatJid, msg.key, `⚠️ ${errorMessage}`, {
          fallbackSend: false,
        }).catch(() => undefined);
        if (!editedErr && (ownerDmJid || ownerLidJid)) {
          await sock
            .sendMessage((ownerDmJid || ownerLidJid) as string, {
              text: `⚠️ *${command}* failed in *${chatLabel}*:\n${errorMessage}`,
            })
            .catch(() => undefined);
        }
      } else {
        await sock
          .sendMessage(chatJid, { text: `⚠️ ${errorMessage}` })
          .catch(() => undefined);
      }
    }
  }

  private async loadStickerOriginals(): Promise<void> {
    try {
      if (!(await fileExists(this.paths.STICKER_ORIGINALS_INDEX_PATH))) return;
      const raw = await fs.readFile(this.paths.STICKER_ORIGINALS_INDEX_PATH, 'utf8');
      const parsed = JSON.parse(raw) as StickerOriginalRecord[];
      if (!Array.isArray(parsed)) return;
      const valid: StickerOriginalRecord[] = [];
      for (const item of parsed.slice(0, MAX_STICKER_ORIGINALS)) {
        if (!item?.id || !item?.filename || !/^[a-zA-Z0-9-]+$/.test(item.id)) continue;
        const safeFile = path.resolve(this.paths.STICKER_ORIGINALS_DIR, path.basename(item.filename));
        if (
          safeFile.startsWith(this.paths.STICKER_ORIGINALS_DIR + path.sep) &&
          (await fileExists(safeFile))
        ) {
          valid.push(item);
        }
      }
      this.stickerOriginals = valid;
    } catch {
      // Ignore corrupt sticker originals index
    }
  }

  private async persistStickerOriginals(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.STICKER_ORIGINALS_INDEX_PATH,
        JSON.stringify(this.stickerOriginals, null, 2),
        'utf8'
      );
    } catch {
      // Ignore transient persist error
    }
  }

  private async saveStickerOriginal(params: {
    originalBuffer: Buffer;
    sourceType: 'image' | 'video';
    mimetype: string;
    ext: string;
    webpBuffer: Buffer;
    sentMsg?: WAMessage;
  }): Promise<void> {
    try {
      await fs.mkdir(this.paths.STICKER_ORIGINALS_DIR, { recursive: true });
      const safeExt = params.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || (params.sourceType === 'video' ? 'mp4' : 'jpg');
      const id = crypto.randomUUID();
      const filename = `${id}.${safeExt}`;
      const filePath = path.resolve(this.paths.STICKER_ORIGINALS_DIR, filename);

      const webpSha256 = crypto.createHash('sha256').update(params.webpBuffer).digest('hex');
      const sentNode = params.sentMsg?.message as Record<string, unknown> | undefined;
      const sentExtracted = sentNode ? extractDeletedContent(sentNode) : null;
      const fileSha256Hex = normalizeFileSha256Hex(sentExtracted?.mediaNode?.fileSha256);
      const sentMsgId = params.sentMsg?.key?.id;

      await fs.writeFile(filePath, params.originalBuffer);

      const record: StickerOriginalRecord = {
        id,
        filename,
        sourceType: params.sourceType,
        mimetype: params.mimetype,
        sentMsgIds: sentMsgId ? [sentMsgId] : [],
        webpSha256,
        ...(fileSha256Hex ? { fileSha256Hex } : {}),
        sizeBytes: params.originalBuffer.byteLength,
        createdAt: new Date().toISOString(),
      };

      this.stickerOriginals = [record, ...this.stickerOriginals];

      // Enforce count & disk size caps (oldest-first eviction)
      let totalBytes = this.stickerOriginals.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);
      while (
        this.stickerOriginals.length > MAX_STICKER_ORIGINALS ||
        (this.stickerOriginals.length > 1 && totalBytes > MAX_STICKER_ORIGINALS_TOTAL_BYTES)
      ) {
        const evicted = this.stickerOriginals.pop();
        if (!evicted) break;
        totalBytes -= evicted.sizeBytes || 0;
        const oldPath = path.resolve(this.paths.STICKER_ORIGINALS_DIR, path.basename(evicted.filename));
        if (oldPath.startsWith(this.paths.STICKER_ORIGINALS_DIR + path.sep)) {
          await fs.unlink(oldPath).catch(() => {});
        }
      }

      await this.persistStickerOriginals();
    } catch {
      // Never fail sticker delivery if vault persistence hits a disk hiccup
    }
  }

  // ==================== Group Security, Scheduler, AI/OCR, Spam & License ====================

  private async persistGroupSecurityConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      const normalized = {
        ...this.groupSecurityConfig,
        warningHistory: normalizeWarningHistory(this.groupSecurityConfig.warningHistory),
      };
      this.groupSecurityConfig = normalized;
      await fs.writeFile(
        this.paths.GROUP_SECURITY_CONFIG_PATH,
        JSON.stringify(normalized, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk error
    }
  }

  private async persistGroupSecurityLogs(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.GROUP_SECURITY_LOGS_PATH,
        JSON.stringify(this.groupSecurityLogs.slice(0, MAX_GROUP_SECURITY_LOGS), null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk error
    }
  }

  private async persistScheduledStatuses(): Promise<void> {
    const trimmed = this.scheduledStatuses.slice(0, MAX_SCHEDULED_STATUSES);
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.SCHEDULED_STATUSES_PATH,
        JSON.stringify(trimmed, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk error
    }
    void saveUserBotConfigPatch(this.ownerUid, { scheduledStatuses: trimmed });
  }

  private async persistSpamSettings(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.SPAM_SETTINGS_PATH,
        JSON.stringify(this.spamSettings, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk error
    }
  }

  private async persistLicenseConfig(): Promise<void> {
    try {
      await fs.mkdir(this.paths.AUTH_DIR, { recursive: true });
      await fs.writeFile(
        this.paths.LICENSE_CONFIG_PATH,
        JSON.stringify(this.licenseConfig, null, 2),
        'utf8'
      );
    } catch {
      // Ignore disk error
    }
  }

  private pushGroupSecurityLog(entry: Omit<GroupSecurityLogEntry, 'id' | 'timestamp'>): void {
    const record: GroupSecurityLogEntry = {
      id: crypto.randomUUID().slice(0, 10),
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.groupSecurityLogs = [record, ...this.groupSecurityLogs].slice(0, MAX_GROUP_SECURITY_LOGS);
    void this.persistGroupSecurityLogs();
    this.emitState();
  }

  public async updateUnifiedModerationPolicy(
    patch: Partial<UnifiedModerationPolicy>
  ): Promise<WhatsAppStateSnapshot> {
    // Only maxWarnings is configurable; Anti-Spam rules are locked to fixed constants.
    const policy = sanitizeUnifiedModerationPolicy(
      { maxWarnings: patch?.maxWarnings },
      this.groupSecurityConfig.policy
    );
    const syncedGroups: Record<string, GroupSecuritySettings> = {};
    for (const [jid, settings] of Object.entries(this.groupSecurityConfig.groups)) {
      syncedGroups[jid] = sanitizeGroupSecuritySettings(settings, policy.maxWarnings);
    }
    this.groupSecurityConfig = {
      ...this.groupSecurityConfig,
      policy,
      groups: syncedGroups,
    };
    await this.persistGroupSecurityConfig();
    this.emitState();
    return this.getSnapshot();
  }

  public async updateGroupSecurity(
    jid: string,
    patch: Partial<GroupSecuritySettings>
  ): Promise<WhatsAppStateSnapshot> {
    if (!jid.endsWith('@g.us')) {
      throw new Error('Valid group JID ending in @g.us is required.');
    }
    const group = this.groups.find((g) => g.jid === jid);
    if (group && !group.isAdmin) {
      const err = new Error(
        'Only group admins can change max warnings or moderation settings for this group.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    const existing = this.groupSecurityConfig.groups[jid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
    const previousLimit = existing.warnLimit ?? DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;
    const next = sanitizeGroupSecuritySettings(
      { ...existing, ...patch },
      previousLimit
    );
    const groups = {
      ...this.groupSecurityConfig.groups,
      [jid]: next,
    };
    this.groupSecurityConfig = {
      ...this.groupSecurityConfig,
      groups,
    };
    await this.persistGroupSecurityConfig();
    void saveSharedGroupPatchDetailed(jid, { security: next })
      .then((res) => {
        if (!res.persisted) {
          console.warn('[PHANTOM][groups] security shared cloud sync failed:', {
            groupJid: jid,
            error: res.error || 'unknown',
          });
        }
      })
      .catch((err) => {
        console.warn('[PHANTOM][groups] security shared cloud sync threw:', {
          groupJid: jid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    this.emitState();

    // If the group's max warning limit was lowered, notify & remove any already over-limit members after 5s.
    if (patch.warnLimit !== undefined && next.warnLimit !== previousLimit) {
      if (next.warnLimit < previousLimit) {
        void this.scheduleOverLimitEnforcement(jid, next.warnLimit);
      } else {
        const existingTimer = this.pendingWarnLimitTimers.get(jid);
        if (existingTimer) {
          clearTimeout(existingTimer);
          this.pendingWarnLimitTimers.delete(jid);
        }
      }
    }

    // If admin turned mute OFF (muteEnabled === false), unmute all muted members first,
    // add back anyone out of the group (in batches of 20), and then inform them they can talk/type.
    if (patch.muteEnabled === false) {
      const actorJid = normalizeOwnerDmJid(this.sock?.user?.id) || 'admin';
      void this.unmuteGroupMembers(jid, undefined, {
        reason: 'mute_disabled',
        actorJid,
      }).catch((err) => {
        console.warn('[PHANTOM][mute] auto-unmute on muteEnabled=false failed:', {
          groupJid: jid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }

    return this.getSnapshot();
  }

  private async scheduleOverLimitEnforcement(
    groupJid: string,
    newLimit: number
  ): Promise<void> {
    const existingTimer = this.pendingWarnLimitTimers.get(groupJid);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.pendingWarnLimitTimers.delete(groupJid);
    }

    const sock = this.sock;
    if (!sock || !this.isSocketLive()) return;

    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const botIsAdmin = await this.isMemberAdminInGroup(
      sock,
      groupJid,
      ownerDm || ownerLid || ''
    );
    if (!botIsAdmin) return;

    const candidates = findOverLimitMembers(
      this.groupSecurityConfig.warnings[groupJid],
      newLimit
    );
    if (candidates.length === 0) return;

    // Never target current admins or the group owner
    const affected: Array<{ memberJid: string; count: number }> = [];
    for (const c of candidates) {
      const isAdmin = await this.isMemberAdminInGroup(sock, groupJid, c.memberJid);
      if (!isAdmin) affected.push(c);
    }
    if (affected.length === 0) return;

    const notice = buildWarnLimitChangeNotice({
      newLimit,
      affected,
      delaySeconds: WARN_LIMIT_REMOVAL_DELAY_MS / 1000,
    });
    await sock.sendMessage(groupJid, {
      text: notice.text,
      mentions: notice.mentions,
    });

    const groupName = this.groupNames.get(groupJid) || groupJid;
    this.pushGroupSecurityLog({
      groupJid,
      groupName,
      actorJid: ownerDm || 'system',
      action: 'warn',
      detail: `Max warnings lowered to ${newLimit}; notified ${affected.length} member(s) for removal in 5s`,
    });

    const timer = setTimeout(() => {
      this.pendingWarnLimitTimers.delete(groupJid);
      void this.executeOverLimitRemoval(groupJid, affected);
    }, WARN_LIMIT_REMOVAL_DELAY_MS);
    this.pendingWarnLimitTimers.set(groupJid, timer);
  }

  private async executeOverLimitRemoval(
    groupJid: string,
    notified: Array<{ memberJid: string; count: number }>
  ): Promise<void> {
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) return;

    const currentLimit =
      this.groupSecurityConfig.groups[groupJid]?.warnLimit ??
      DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const botIsAdmin = await this.isMemberAdminInGroup(
      sock,
      groupJid,
      ownerDm || ownerLid || ''
    );
    if (!botIsAdmin) return;

    const currentWarns = this.groupSecurityConfig.warnings[groupJid] || {};
    const groupName = this.groupNames.get(groupJid) || groupJid;
    const removedMembers: string[] = [];

    for (const entry of notified) {
      const normalized = normalizeOwnerDmJid(entry.memberJid) || entry.memberJid;
      const latestCount = currentWarns[normalized] ?? currentWarns[entry.memberJid] ?? 0;
      // If admin raised the limit or cleared this member's warnings during the 5s window, skip them
      if (latestCount < currentLimit) continue;

      const isAdmin = await this.isMemberAdminInGroup(sock, groupJid, entry.memberJid);
      if (isAdmin) continue;

      try {
        const res = await this.verifiedGroupParticipantsUpdate(
          sock,
          groupJid,
          [entry.memberJid],
          'remove'
        );
        if (res.succeeded.length === 0) {
          continue;
        }
        removedMembers.push(entry.memberJid);
        await this.clearGroupWarnings(groupJid, entry.memberJid, { skipUnmuteReAdd: true });
        const historyEntry: WarningHistoryEntry = {
          id: `wh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          timestamp: new Date().toISOString(),
          groupJid,
          groupName,
          memberJid: normalized,
          memberName: this.resolveGreetingDisplayName(normalized),
          source: 'manual' as const,
          reason: `Exceeded new max warnings limit (${latestCount}/${currentLimit})`,
          actorJid: ownerDm || 'system',
          actorLabel: 'RULE UPDATE',
          totalWarnings: latestCount,
          maxWarnings: currentLimit,
          outcome: 'removed' as const,
        };
        const updatedHistory = await appendSharedWarningHistory(groupJid, historyEntry);
        this.groupSecurityConfig = {
          ...this.groupSecurityConfig,
          warningHistory: mergeWarningHistory(
            { raw: updatedHistory, fallbackGroupJid: groupJid },
            this.groupSecurityConfig.warningHistory
          ),
        };
      } catch {
        // Ignore individual removal failures so other over-limit members are still processed
      }
    }

    if (removedMembers.length > 0) {
      await this.persistGroupSecurityConfig();
      this.emitState();
      const tags = removedMembers.map((jid) => `@${jid.split('@')[0]}`).join(' ');
      await sock.sendMessage(groupJid, {
        text: `🚫 Removed ${tags} after exceeding the new warning limit of *${currentLimit}*.`,
        mentions: removedMembers,
      });
      this.pushGroupSecurityLog({
        groupJid,
        groupName,
        actorJid: ownerDm || 'system',
        action: 'kick',
        detail: `Removed ${removedMembers.length} member(s) over new warning limit (${currentLimit})`,
      });
    }
  }

  public async clearGroupWarnings(
    groupJid: string,
    memberJid?: string,
    options?: {
      skipUnmuteReAdd?: boolean;
      actorJid?: string;
      suppressGroupNotice?: boolean;
    }
  ): Promise<WhatsAppStateSnapshot> {
    const group = this.groups.find((g) => g.jid === groupJid);
    if (!group || !group.isAdmin) {
      const err = new Error(
        'Only group admins can clear warnings for this group.'
      ) as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    const current = { ...(this.groupSecurityConfig.warnings[groupJid] || {}) };
    if (memberJid) {
      const normalized = normalizeOwnerDmJid(memberJid) || memberJid;
      delete current[normalized];
      delete current[memberJid];
      this.spamIncidentTracker.clear(groupJid, normalized);
    } else {
      for (const k of Object.keys(current)) delete current[k];
      this.spamIncidentTracker.clear(groupJid);
    }
    const keysToClear = memberJid
      ? Array.from(new Set([normalizeOwnerDmJid(memberJid) || memberJid, memberJid]))
      : undefined;
    const sharedNextWarnings = await clearSharedGroupWarnings(groupJid, keysToClear);
    const warnings = { ...this.groupSecurityConfig.warnings };
    if (Object.keys(sharedNextWarnings).length > 0) {
      warnings[groupJid] = sharedNextWarnings;
    } else {
      delete warnings[groupJid];
    }
    this.groupSecurityConfig = { ...this.groupSecurityConfig, warnings };
    await this.persistGroupSecurityConfig();
    this.emitState();

    // When admin clears warnings (not during a kick event), if the member(s) are muted
    // unmute them FIRST, add them back (batches of 20) if out of group, then inform them.
    if (!options?.skipUnmuteReAdd) {
      const actorJid = options?.actorJid || normalizeOwnerDmJid(this.sock?.user?.id) || 'admin';
      const reply = await this.unmuteMutedTargetsAfterWarningClear({
        groupJid,
        memberJid,
        actorJid,
        reason: memberJid ? 'admin_clearwarns' : 'admin_resetwarns',
      });
      if (!options?.suppressGroupNotice && reply.text && this.sock && this.isSocketLive()) {
        await this.sock
          .sendMessage(groupJid, { text: reply.text, mentions: reply.mentions })
          .catch(() => undefined);
        await this.recordMuteAuditInformed(groupJid, reply.informedTargets, actorJid, memberJid ? 'admin_clearwarns' : 'admin_resetwarns');
      }
    }

    return this.getSnapshot();
  }

  public async updateSpamSettings(patch: { delayMs: number }): Promise<WhatsAppStateSnapshot> {
    const delayMs = clampSpamDelayMs(Number(patch.delayMs));
    this.spamSettings = { ...this.spamSettings, delayMs };
    this.spamStatus = { ...this.spamStatus, delayMs };
    await this.persistSpamSettings();
    void saveUserBotConfigPatch(this.ownerUid, { spamDelayMs: delayMs });
    this.emitState();
    return this.getSnapshot();
  }

  public stopActiveSpam(): WhatsAppStateSnapshot {
    this.spamActiveAbort = true;
    this.spamStatus = { ...this.spamStatus, running: false };
    this.emitState();
    return this.getSnapshot();
  }

  public async updateLicenseConfig(
    patch: Partial<LicenseConfig>
  ): Promise<WhatsAppStateSnapshot> {
    this.licenseConfig = sanitizeLicenseConfig({ ...this.licenseConfig, ...patch });
    this.liveLicenseSnapshotCache = null;
    await this.persistLicenseConfig();
    if (this.isLicenseExpiredNow() && (this.isSocketLive() || this.status === 'connecting')) {
      return this.pauseForExpiredLicense(
        'Your licence has expired. Your WhatsApp credentials are saved — renew to reconnect automatically.'
      );
    }
    this.emitState();
    return this.getSnapshot();
  }

  private startStatusScheduler(): void {
    if (this.statusSchedulerTimer) return;
    this.statusSchedulerTimer = setInterval(() => {
      void this.tickScheduledStatuses();
    }, 2000);
  }

  private async tickScheduledStatuses(): Promise<void> {
    if (this.statusSchedulerBusy || !this.sock || !this.isSocketLive()) return;
    const nowMs = Date.now();
    const due = this.scheduledStatuses.filter(
      (item) =>
        item.status === 'pending' &&
        Boolean(item.scheduledFor) &&
        Number.isFinite(Date.parse(item.scheduledFor as string)) &&
        Date.parse(item.scheduledFor as string) <= nowMs
    );
    if (due.length === 0) return;

    this.statusSchedulerBusy = true;
    try {
      for (const item of due) {
        await this.executeScheduledStatus(this.sock, item.id);
      }
    } finally {
      this.statusSchedulerBusy = false;
    }
  }

  public async setScheduledStatusTime(
    id: string,
    scheduledForIso: string
  ): Promise<WhatsAppStateSnapshot> {
    const item = this.scheduledStatuses.find((entry) => entry.id === id);
    if (!item) {
      throw new Error('Scheduled status not found.');
    }
    if (item.status === 'posted' || item.status === 'posting') {
      throw new Error('This status is already posting or posted.');
    }
    if (isScheduleLocked(item)) {
      throw new Error('Schedule is locked because 10 seconds or less remain.');
    }
    const targetMs = Date.parse(scheduledForIso);
    const check = validateScheduleTimestamp(targetMs);
    if (!check.ok) {
      throw new Error(check.error);
    }
    this.scheduledStatuses = this.scheduledStatuses.map((entry) =>
      entry.id === id
        ? {
            ...entry,
            scheduledFor: new Date(targetMs).toISOString(),
            status: 'pending',
            error: null,
          }
        : entry
    );
    await this.persistScheduledStatuses();
    this.emitState();
    return this.getSnapshot();
  }

  public async triggerScheduledStatusNow(id: string): Promise<WhatsAppStateSnapshot> {
    if (!this.sock || !this.isSocketLive()) {
      throw new Error('WhatsApp is not connected. Reconnect before posting a scheduled status.');
    }
    await this.executeScheduledStatus(this.sock, id);
    return this.getSnapshot();
  }

  public async cancelScheduledStatus(id: string): Promise<WhatsAppStateSnapshot> {
    const item = this.scheduledStatuses.find((entry) => entry.id === id);
    if (!item) {
      throw new Error('Scheduled status not found.');
    }
    if (isScheduleLocked(item)) {
      throw new Error('Cannot cancel when 10 seconds or less remain.');
    }
    this.scheduledStatuses = this.scheduledStatuses.map((entry) =>
      entry.id === id && (entry.status === 'pending' || entry.status === 'awaiting_time')
        ? { ...entry, status: 'cancelled' }
        : entry
    );
    await this.persistScheduledStatuses();
    this.emitState();
    return this.getSnapshot();
  }

  public async deleteScheduledStatus(id: string): Promise<WhatsAppStateSnapshot> {
    const item = this.scheduledStatuses.find((entry) => entry.id === id);
    if (item && isScheduleLocked(item)) {
      throw new Error('Cannot remove when 10 seconds or less remain.');
    }
    this.scheduledStatuses = this.scheduledStatuses.filter((entry) => entry.id !== id);
    await this.persistScheduledStatuses();
    this.emitState();
    return this.getSnapshot();
  }

  private async publishMessageToStatus(params: {
    sock: WASocket;
    refMsg: WAMessage | null;
    mediaType: ScheduledStatusMediaType;
    captionText?: string | null;
    fullText?: string | null;
    backgroundArgb?: number | null;
    font?: number | null;
    logId: string;
  }): Promise<{
    sent: WAMessage | undefined;
    recipients: number;
    trimmed: boolean;
    mediaType: ScheduledStatusMediaType;
    usedFallback: boolean;
    fallbackReason?: string;
  }> {
    const { sock, refMsg, logId } = params;
    const ownerJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const statusUserJid = ownerLid || ownerJid || sock.user?.id || '';

    const unwrapped = refMsg?.message
      ? unwrapContainer(refMsg.message as Record<string, unknown>)
      : null;

    if (params.mediaType !== 'text' && (!refMsg?.message || !unwrapped)) {
      throw new Error(
        'Original media message is no longer in WhatsApp memory. Reply again to the media and keep it in chat.'
      );
    }

    if (this.statusPostInFlight) {
      throw new Error('Another status post is already in progress. Please wait a few seconds and try again.');
    }
    this.statusPostInFlight = true;
    try {
      const nowMs = Date.now();
      const STATUS_POST_SYNC_FRESH_MS = 3 * 60_000;
      const privacyFresh =
        Boolean(this.statusPrivacyConfig.updatedAt) &&
        this.lastStatusPrivacySyncAtMs > 0 &&
        nowMs - this.lastStatusPrivacySyncAtMs < STATUS_POST_SYNC_FRESH_MS;
      const groupsFresh =
        this.groups.length > 0 &&
        this.lastGroupsSyncAtMs > 0 &&
        nowMs - this.lastGroupsSyncAtMs < STATUS_POST_SYNC_FRESH_MS;

      const docMeta = unwrapped?.documentMessage as
        | { mimetype?: string; fileName?: string; caption?: string }
        | undefined;
      const isAudioDocument = isAudioDocumentMeta(docMeta);

      // Start media download right away IN PARALLEL with contact/privacy sync!
      const downloadMediaEarly = async () => {
        if (!refMsg) {
          throw new Error('Original media message is missing.');
        }
        let lastDownloadErr: unknown = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const buf = (await downloadMediaMessage(
              refMsg,
              'buffer',
              {},
              { logger, reuploadRequest: sock.updateMediaMessage }
            )) as Buffer;
            if (Buffer.isBuffer(buf) && buf.length > 0) {
              return buf;
            }
            lastDownloadErr = new Error('Downloaded media file was empty.');
          } catch (err) {
            lastDownloadErr = err;
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 350));
            }
          }
        }
        throw lastDownloadErr instanceof Error
          ? lastDownloadErr
          : new Error('Could not download media from WhatsApp.');
      };

      const needsMediaDownload = Boolean(
        unwrapped?.imageMessage || unwrapped?.videoMessage || unwrapped?.audioMessage || isAudioDocument
      );
      const earlyMediaPromise = needsMediaDownload
        ? downloadMediaEarly()
        : Promise.resolve<Buffer | null>(null);
      // Prevent unhandled rejection if sync finishes or throws first
      earlyMediaPromise.catch(() => undefined);

      const syncTasks: Array<Promise<unknown>> = [];
      if (!privacyFresh) {
        syncTasks.push(
          this.scanHiddenStatuses(true).catch((err) => {
            console.warn('[status-post] app-state privacy/contact sync warning:', err instanceof Error ? err.message : err);
          })
        );
      } else if (nowMs - this.lastStatusPrivacySyncAtMs > 60_000) {
        // Keep privacy rules warm in background without slowing this post
        void this.scanHiddenStatuses(false).catch(() => undefined);
      }
      if (!groupsFresh) {
        syncTasks.push(
          this.refreshGroups().catch((err) => {
            console.warn('[status-post] group participant sync warning:', err instanceof Error ? err.message : err);
          })
        );
      } else if (nowMs - this.lastGroupsSyncAtMs > 60_000) {
        void this.refreshGroups().catch(() => undefined);
      }
      if (syncTasks.length > 0) {
        console.log('[status-post] running parallel contact & privacy sync before posting:', {
          id: logId,
          tasks: syncTasks.length,
        });
        await Promise.all(syncTasks);
      } else {
        console.log('[status-post] fast path: reusing fresh contact & privacy sync:', { id: logId });
      }

      const mergedLidToPn: Array<[string, string]> = Array.from(this.lidToPn.entries());
      const contactLidsSet = new Set<string>();
      const contactPnsSet = new Set<string>();
      const pushContactCandidate = (raw?: string | null) => {
        const norm = normalizeOwnerDmJid(raw ?? undefined);
        if (!norm) return;
        if (norm.endsWith('@lid')) contactLidsSet.add(norm);
        else if (norm.endsWith('@s.whatsapp.net')) contactPnsSet.add(norm);
      };

      // 1. Saved & synced contacts directory
      for (const jid of this.contactDirectory.keys()) pushContactCandidate(jid);
      // 2. All known LID <-> PN mappings
      for (const [lid, pn] of this.lidToPn.entries()) {
        pushContactCandidate(lid);
        pushContactCandidate(pn);
      }
      // 3. All live group members across all participating groups
      for (const metadata of this.groupMetadataCache.values()) {
        const participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
        for (const p of participants) {
          pushContactCandidate(p?.id);
          pushContactCandidate(p?.lid);
          pushContactCandidate(p?.phoneNumber);
          if (p?.lid && p?.phoneNumber) {
            this.recordLidPnMapping(p.lid, p.phoneNumber);
          }
        }
      }
      // 4. Persisted group participant snapshots
      for (const snapshotJids of Object.values(this.groupParticipantsSnapshot)) {
        if (!Array.isArray(snapshotJids)) continue;
        for (const jid of snapshotJids) pushContactCandidate(jid);
      }
      // 5. All chatted 1v1 threads & group senders in message store
      for (const msgEntry of this.msgStore.values()) {
        const remote = msgEntry?.key?.remoteJid;
        if (remote && (remote.endsWith('@s.whatsapp.net') || remote.endsWith('@lid'))) {
          pushContactCandidate(remote);
        }
        const participant = msgEntry?.key?.participant;
        if (participant) pushContactCandidate(participant);
        const keyExtra = msgEntry?.key as { participantPn?: string; senderPn?: string; remoteJidAlt?: string } | undefined;
        pushContactCandidate(keyExtra?.participantPn);
        pushContactCandidate(keyExtra?.senderPn);
        pushContactCandidate(keyExtra?.remoteJidAlt);
      }

      const contactLids = Array.from(contactLidsSet);
      const contactPns = Array.from(contactPnsSet);

      const lidMapping = (
        sock as unknown as {
          signalRepository?: {
            lidMapping?: {
              getLIDsForPNs?: (
                pns: string[],
                opts?: { useUSync?: boolean }
              ) => Promise<Array<{ pn: string; lid: string }> | null | undefined>;
              storeLIDPNMappings?: (pairs: Array<{ lid: string; pn: string }>) => Promise<void>;
            };
          };
        }
      )?.signalRepository?.lidMapping;

      // Resolve LIDs for ALL PN contacts (no 5,000 cap!) in safe batches of 300
      if (ownerLid && lidMapping?.getLIDsForPNs && contactPns.length > 0) {
        for (let i = 0; i < contactPns.length; i += 300) {
          const pnBatch = contactPns.slice(i, i + 300);
          try {
            const mapped = await lidMapping.getLIDsForPNs(pnBatch, { useUSync: false });
            if (Array.isArray(mapped)) {
              for (const pair of mapped) {
                const lidNorm = normalizeOwnerDmJid(pair?.lid);
                const pnNorm = normalizeOwnerDmJid(pair?.pn);
                if (lidNorm && pnNorm && lidNorm.endsWith('@lid') && pnNorm.endsWith('@s.whatsapp.net')) {
                  mergedLidToPn.push([lidNorm, pnNorm]);
                  this.recordLidPnMapping(lidNorm, pnNorm);
                }
              }
            }
          } catch {
            // Non-fatal: continue with cached LID mappings
          }
        }
      }

      // Non-blocking persist so disk I/O never stalls posting
      void this.persistContactsCache().catch(() => undefined);

    // Full contact list strictly following live WhatsApp Status Privacy (up to 200,000 recipients!)
    const activePrivacy = this.statusPrivacyConfig;
    const privacySummary = formatStatusPrivacySummary(activePrivacy);
    const lidAudienceRaw = ownerLid
      ? buildStatusJidList({
          ownerJid,
          ownerLid,
          ownerAddressing: 'lid',
          contactJids: contactPns,
          contactLids,
          lidToPnValues: this.lidToPn.values(),
          lidToPnEntries: mergedLidToPn,
          statusPrivacy: activePrivacy,
          maxRecipients: MAX_STATUS_AUDIENCE,
        })
      : [];
    const lidAudience = verifyAndFilterStatusAudienceByPrivacy({
      audience: lidAudienceRaw,
      ownerJid,
      ownerLid,
      lidToPnEntries: mergedLidToPn,
      statusPrivacy: activePrivacy,
    });

    const pnAudienceRaw = ownerJid
      ? buildStatusJidList({
          ownerJid,
          ownerLid,
          ownerAddressing: 'pn',
          contactJids: contactPns,
          contactLids,
          lidToPnValues: this.lidToPn.values(),
          lidToPnEntries: mergedLidToPn,
          statusPrivacy: activePrivacy,
          maxRecipients: MAX_STATUS_AUDIENCE,
        })
      : [];
    const pnAudience = verifyAndFilterStatusAudienceByPrivacy({
      audience: pnAudienceRaw,
      ownerJid,
      ownerLid,
      lidToPnEntries: mergedLidToPn,
      statusPrivacy: activePrivacy,
    });

    console.log('[status-post] audience prepared after full sync:', {
      id: logId,
      privacy: privacySummary,
      knownPns: contactPns.length,
      knownLids: contactLids.length,
      lidAudience: lidAudience.length,
      pnAudience: pnAudience.length,
    });

    const prewarmStatusDevicesAndSessions = async (targetJids: string[]) => {
      if (targetJids.length <= 1) return;
      const executeUSync = (
        sock as unknown as {
          executeUSyncQuery?: (query: unknown) => Promise<{ list?: Array<{ id?: string; lid?: string; devices?: unknown }> } | null | undefined>;
          assertSessions?: (jids: string[], force?: boolean) => Promise<boolean>;
        }
      )?.executeUSyncQuery;
      const assertSessionsFn = (
        sock as unknown as {
          assertSessions?: (jids: string[], force?: boolean) => Promise<boolean>;
        }
      )?.assertSessions;

      const deviceBatchSize = 200;
      const allDeviceJids = new Set<string>();
      if (typeof executeUSync === 'function') {
        const uncached: string[] = [];
        for (const rawJid of targetJids) {
          const norm = jidNormalizedUser(rawJid);
          if (!this.userDevicesCache.get(norm)) {
            uncached.push(norm);
          }
        }
        const usyncBatches: string[][] = [];
        for (let i = 0; i < uncached.length; i += deviceBatchSize) {
          usyncBatches.push(uncached.slice(i, i + deviceBatchSize));
        }
        const runWithConcurrency = async <T,>(
          items: T[],
          limit: number,
          worker: (item: T, idx: number) => Promise<void>
        ) => {
          let cursor = 0;
          const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
            while (cursor < items.length) {
              const idx = cursor++;
              await worker(items[idx], idx);
            }
          });
          await Promise.all(workers);
        };
        await runWithConcurrency(usyncBatches, 3, async (batch, idx) => {
          let succeeded = false;
          for (let attempt = 0; attempt < 2 && !succeeded; attempt += 1) {
            try {
              const query = new USyncQuery().withContext('message').withDeviceProtocol().withLIDProtocol();
              for (const j of batch) {
                query.withUser(new USyncUser().withId(j));
              }
              const result = await executeUSync(query);
              if (result?.list && Array.isArray(result.list)) {
                const newPairs: Array<{ lid: string; pn: string }> = [];
                for (const item of result.list) {
                  if (item?.lid && item?.id) {
                    const lidNorm = normalizeOwnerDmJid(item.lid);
                    const pnNorm = normalizeOwnerDmJid(item.id);
                    if (lidNorm?.endsWith('@lid') && pnNorm?.endsWith('@s.whatsapp.net')) {
                      newPairs.push({ lid: lidNorm, pn: pnNorm });
                      this.recordLidPnMapping(lidNorm, pnNorm);
                    }
                  }
                }
                if (newPairs.length > 0 && lidMapping?.storeLIDPNMappings) {
                  void lidMapping.storeLIDPNMappings(newPairs).catch(() => undefined);
                }
                const extracted = extractDeviceJids(
                  result.list as never,
                  sock.user?.id || ownerJid || '',
                  ownerLid || '',
                  false
                );
                const grouped = new Map<string, typeof extracted>();
                for (const dev of extracted) {
                  const server =
                    dev.server === 'hosted.lid'
                      ? 'lid'
                      : dev.server === 'hosted' || dev.server === 'c.us'
                        ? 's.whatsapp.net'
                        : dev.server;
                  const key = jidEncode(dev.user, server);
                  const list = grouped.get(key) ?? [];
                  list.push(dev);
                  grouped.set(key, list);
                  allDeviceJids.add(jidEncode(dev.user, dev.server, dev.device));
                }
                for (const [key, devices] of grouped.entries()) {
                  this.userDevicesCache.set(key, devices);
                }
              }
              succeeded = true;
            } catch (err) {
              if (attempt === 0) {
                await new Promise((r) => setTimeout(r, 250));
              } else {
                console.warn('[status-post] USync device prewarm batch skipped:', {
                  offset: idx * deviceBatchSize,
                  size: batch.length,
                  reason: err instanceof Error ? err.message : String(err),
                });
              }
            }
          }
        });
      }

      // Pre-assert missing Signal sessions in parallel batches of 150 (concurrency 3)
      if (typeof assertSessionsFn === 'function' && allDeviceJids.size > 0) {
        const deviceArr = Array.from(allDeviceJids).filter((dj) => {
          const decoded = jidDecode(dj);
          return Boolean(decoded && decoded.device !== 99);
        });
        const sessionBatches: string[][] = [];
        for (let i = 0; i < deviceArr.length; i += 150) {
          sessionBatches.push(deviceArr.slice(i, i + 150));
        }
        let sCursor = 0;
        const sWorkers = Array.from(
          { length: Math.min(3, sessionBatches.length) },
          async () => {
            while (sCursor < sessionBatches.length) {
              const idx = sCursor++;
              const batch = sessionBatches[idx];
              try {
                await assertSessionsFn(batch, false);
              } catch (err) {
                console.warn('[status-post] assertSessions prewarm batch skipped:', {
                  offset: idx * 150,
                  size: batch.length,
                  reason: err instanceof Error ? err.message : String(err),
                });
              }
            }
          }
        );
        await Promise.all(sWorkers);
      }
    };

    const describeAckError = (err: unknown): string => {
      const code =
        (err as { output?: { statusCode?: number }; data?: { statusCode?: number } } | null)
          ?.output?.statusCode ??
        (err as { data?: { statusCode?: number } } | null)?.data?.statusCode;
      const msg = err instanceof Error ? err.message : String(err);
      if (code === 479) {
        return `error 479 (smax-invalid: rejected addressing/session)`;
      }
      if (code === 408) {
        return `error 408 (timed out waiting for WhatsApp status ACK)`;
      }
      if (typeof code === 'number' && code > 0 && !msg.includes(String(code))) {
        return `error ${code} (${msg})`;
      }
      return msg;
    };

    const sendToStatusWithFallback = async (
      content: AnyMessageContent,
      extraOpts?: { backgroundColor?: string; font?: number }
    ) => {
      // Upload media & build protobuf ONCE; retries reuse the already-uploaded payload
      const initialMsgId = generateMessageIDV2(statusUserJid);
      const fullMsg = await generateWAMessage('status@broadcast', content, {
        logger,
        userJid: statusUserJid,
        upload: sock.waUploadToServer,
        messageId: initialMsgId,
        ...(extraOpts?.backgroundColor
          ? { backgroundColor: extraOpts.backgroundColor }
          : {}),
        ...(typeof extraOpts?.font === 'number' ? { font: extraOpts.font } : {}),
      });

      if (!fullMsg?.message) {
        throw new Error('Could not build WhatsApp status message payload.');
      }

      const rawTiers: Array<{
        label: string;
        jids: string[];
        ownerFirst: string;
        useUserDevicesCache: boolean;
        selfOnly: boolean;
      }> = [];

      if (lidAudience.length > 0 && ownerLid) {
        rawTiers.push({
          label: 'lid-audience',
          jids: lidAudience,
          ownerFirst: ownerLid,
          useUserDevicesCache: true,
          selfOnly: lidAudience.length <= 1,
        });
      }
      if (pnAudience.length > 0 && ownerJid) {
        rawTiers.push({
          label: 'pn-audience',
          jids: pnAudience,
          ownerFirst: ownerJid,
          useUserDevicesCache: true,
          selfOnly: pnAudience.length <= 1,
        });
      }
      // Only allow self-only tiers if the intended audience itself is self-only (e.g. empty whitelist)
      const hasMultiRecipientAudience = lidAudience.length > 1 || pnAudience.length > 1;
      if (!hasMultiRecipientAudience) {
        if (ownerLid) {
          rawTiers.push({
            label: 'lid-self-only',
            jids: [ownerLid],
            ownerFirst: ownerLid,
            useUserDevicesCache: false,
            selfOnly: true,
          });
        }
        if (ownerJid && ownerJid !== ownerLid) {
          rawTiers.push({
            label: 'pn-self-only',
            jids: [ownerJid],
            ownerFirst: ownerJid,
            useUserDevicesCache: false,
            selfOnly: true,
          });
        }
      }

      const seenTierKeys = new Set<string>();
      const tiers = rawTiers.filter((t) => {
        const key = `${t.useUserDevicesCache ? '1' : '0'}:${t.jids.length}:${t.jids[0] || ''}:${t.jids[t.jids.length - 1] || ''}`;
        if (seenTierKeys.has(key)) return false;
        seenTierKeys.add(key);
        return true;
      });

      if (tiers.length === 0) {
        throw new Error('Linked account JID is missing — cannot post status.');
      }

      const isUnknownOutcomeError = (err: unknown): boolean => {
        const code =
          (err as { output?: { statusCode?: number }; data?: { statusCode?: number } } | null)
            ?.output?.statusCode ??
          (err as { data?: { statusCode?: number } } | null)?.data?.statusCode;
        if (code === 408 || code === 428 || code === 503 || code === 504) return true;
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        return (
          msg.includes('timed out') ||
          msg.includes('timeout') ||
          msg.includes('connection closed') ||
          msg.includes('socket') ||
          msg.includes('stream errored') ||
          msg.includes('not open')
        );
      };

      const isDefinitiveServerReject = (err: unknown): boolean => {
        const code =
          (err as { output?: { statusCode?: number }; data?: { statusCode?: number } } | null)
            ?.output?.statusCode ??
          (err as { data?: { statusCode?: number } } | null)?.data?.statusCode;
        return code === 400 || code === 401 || code === 403 || code === 406 || code === 479 || code === 500;
      };

      let lastErr: unknown = null;
      let firstFailureReason: string | undefined;

      for (let i = 0; i < tiers.length; i += 1) {
        const tier = tiers[i];
        if (!tier.selfOnly) {
          await prewarmStatusDevicesAndSessions(tier.jids);
        }
        const msgId = i === 0 ? initialMsgId : generateMessageIDV2(statusUserJid);
        try {
          const relayOpts: MessageRelayOptions & { awaitServerAck?: boolean } = {
            messageId: msgId,
            statusJidList: tier.jids,
            useUserDevicesCache: tier.useUserDevicesCache,
            awaitServerAck: true,
          };
          await sock.relayMessage('status@broadcast', fullMsg.message, relayOpts);

          const sentMsg: WAMessage = {
            ...fullMsg,
            key: { ...fullMsg.key, remoteJid: 'status@broadcast', fromMe: true, id: msgId },
          };
          this.indexStoredMessage(sentMsg, false, false);

          console.log('[status-post] ACK confirmed by WhatsApp:', {
            id: logId,
            tier: tier.label,
            privacy: privacySummary,
            mediaType: params.mediaType,
            ownerJid,
            ownerLid,
            recipients: tier.jids.length,
            msgId,
          });

          return {
            sent: sentMsg,
            recipients: tier.jids.length,
            usedFallback: i > 0 && tier.selfOnly,
            ...(i > 0 && firstFailureReason ? { fallbackReason: firstFailureReason } : {}),
          };
        } catch (err) {
          lastErr = err;
          const reason = describeAckError(err);
          if (!firstFailureReason) firstFailureReason = reason;
          console.warn('[status-post] tier rejected/failed:', {
            id: logId,
            tier: tier.label,
            privacy: privacySummary,
            recipients: tier.jids.length,
            reason,
          });

          // CRITICAL: NEVER retry after a timeout or connection drop (WhatsApp may already have published it),
          // and NEVER chunk status@broadcast into multiple relayMessage calls (each call creates a duplicate status!).
          if (isUnknownOutcomeError(err) || !isDefinitiveServerReject(err)) {
            throw new Error(
              `WhatsApp did not confirm in time (${reason}). Stopped without retrying to prevent duplicate statuses — please check your Status tab first.`
            );
          }
        }
      }

      throw new Error(
        `WhatsApp server rejected the full status audience of ${Math.max(lidAudience.length, pnAudience.length)} contact(s) (${privacySummary}): ${describeAckError(lastErr)}. Stopped instead of posting to self only.`
      );
    };

    const downloadMediaWithRetry = async () => {
      const earlyBuf = await earlyMediaPromise;
      if (Buffer.isBuffer(earlyBuf) && earlyBuf.length > 0) {
        return earlyBuf;
      }
      throw new Error('Could not download media from WhatsApp.');
    };

    if (unwrapped?.imageMessage) {
      const imgMeta = unwrapped.imageMessage as {
        caption?: string;
        mimetype?: string;
      };
      const buf = await downloadMediaWithRetry();
      const caption =
        (typeof imgMeta.caption === 'string' && imgMeta.caption.trim()) ||
        (typeof params.captionText === 'string' && params.captionText.trim()) ||
        undefined;
      const mimetype =
        typeof imgMeta.mimetype === 'string' && imgMeta.mimetype.startsWith('image/')
          ? imgMeta.mimetype
          : 'image/jpeg';
      const sentResult = await sendToStatusWithFallback({
        image: buf,
        mimetype,
        ...(caption ? { caption } : {}),
      });
      return { ...sentResult, trimmed: false, mediaType: 'image' };
    }

    if (unwrapped?.videoMessage) {
      const vidMeta = unwrapped.videoMessage as {
        caption?: string;
        mimetype?: string;
        gifPlayback?: boolean;
        seconds?: number;
      };
      const rawBuf = await downloadMediaWithRetry();
      const caption =
        (typeof vidMeta.caption === 'string' && vidMeta.caption.trim()) ||
        (typeof params.captionText === 'string' && params.captionText.trim()) ||
        undefined;
      const rawMime =
        typeof vidMeta.mimetype === 'string' ? vidMeta.mimetype.split(';')[0].trim() : '';
      const ext = resolveMediaExtFromMime(rawMime || 'video/mp4', 'mp4');
      const vid = await trimVideoForStatus(rawBuf, ext, MAX_STATUS_MEDIA_SECONDS);
      const sentResult = await sendToStatusWithFallback({
        video: vid.buffer,
        mimetype: vid.mimetype || (rawMime.startsWith('video/') ? rawMime : 'video/mp4'),
        ...(caption ? { caption } : {}),
        ...(vidMeta.gifPlayback && !vid.trimmed ? { gifPlayback: true } : {}),
        ...(vid.seconds ? { seconds: vid.seconds } : {}),
      });
      return { ...sentResult, trimmed: vid.trimmed, mediaType: 'video' };
    }

    if (unwrapped?.audioMessage || isAudioDocument) {
      const rawBuf = await downloadMediaWithRetry();
      const audioMeta = (unwrapped?.audioMessage ?? docMeta) as {
        mimetype?: string;
        fileName?: string;
        ptt?: boolean;
        backgroundArgb?: number;
      };
      const rawMime =
        typeof audioMeta?.mimetype === 'string' ? audioMeta.mimetype.split(';')[0].trim() : '';
      const ext = inferAudioExtension(rawMime, docMeta?.fileName, 'audio');
      const converted = await convertAudioForStatusVoiceNote(
        rawBuf,
        ext,
        MAX_STATUS_VOICE_SECONDS
      );
      console.log('[status-post] audio wrapped as voice note:', {
        id: logId,
        sourceMime: rawMime || 'unknown',
        sourceExt: ext,
        oggBytes: converted.buffer.byteLength,
        seconds: converted.seconds,
        waveformBars: converted.waveform.length,
        trimmed: converted.trimmed,
      });
      const sentResult = await sendToStatusWithFallback(
        {
          audio: converted.buffer,
          mimetype: converted.mimetype,
          ptt: true,
          seconds: converted.seconds,
          waveform: converted.waveform,
        } as AnyMessageContent,
        {
          backgroundColor: resolveStatusBackgroundColor(
            audioMeta?.backgroundArgb ?? params.backgroundArgb
          ),
        }
      );
      return { ...sentResult, trimmed: converted.trimmed, mediaType: 'audio' };
    }

    const extracted = refMsg?.message ? extractMessageText(refMsg.message) : '';
    const text = (extracted || params.fullText || '').trim();
    if (!text) {
      throw new Error('Referenced message has no text or supported status media.');
    }
    const extMeta = unwrapped?.extendedTextMessage as
      | { backgroundArgb?: number; font?: number }
      | undefined;
    const backgroundColor = resolveStatusBackgroundColor(
      extMeta?.backgroundArgb ?? params.backgroundArgb
    );
    const font =
      typeof extMeta?.font === 'number' && Number.isFinite(extMeta.font)
        ? extMeta.font
        : typeof params.font === 'number' && Number.isFinite(params.font)
          ? params.font
          : DEFAULT_STATUS_FONT;
    const sentResult = await sendToStatusWithFallback(
      { text },
      { backgroundColor, font }
    );
    return { ...sentResult, trimmed: false, mediaType: 'text' };
    } finally {
      this.statusPostInFlight = false;
    }
  }

  private async executeScheduledStatus(sock: WASocket, id: string): Promise<void> {
    const item = this.scheduledStatuses.find((entry) => entry.id === id);
    if (!item || item.status === 'posting' || item.status === 'posted') return;

    item.status = 'posting';
    item.error = null;
    this.emitState();

    const ownerJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const notifyJid = ownerJid || ownerLid;

    try {
      const stored =
        this.getStoredMessage(item.chatJid, item.quotedMsgId) ||
        this.getStoredMessage('status@broadcast', item.quotedMsgId);

      const sentResult = await this.publishMessageToStatus({
        sock,
        refMsg: stored ?? null,
        mediaType: item.mediaType,
        captionText: item.captionText,
        fullText: item.fullText,
        backgroundArgb: item.backgroundArgb,
        font: item.font,
        logId: item.id,
      });

      item.status = 'posted';
      item.postedAt = new Date().toISOString();
      item.error = null;
      console.log('[status-scheduler] posted status:', {
        id: item.id,
        mediaType: sentResult.mediaType,
        trimmed: sentResult.trimmed,
        msgId: sentResult.sent?.key?.id,
        recipients: sentResult.recipients,
      });
      if (notifyJid) {
        const fallbackNote = sentResult.usedFallback
          ? `\n⚠️ Full contact list rejected (${sentResult.fallbackReason || 'server error'}) — posted to your account only.`
          : '';
        const privacyLine = `\nPrivacy rule: ${formatStatusPrivacySummary(this.statusPrivacyConfig)}`;
        await sock
          .sendMessage(notifyJid, {
            text: `✅ *Scheduled Status Posted*\nType: ${sentResult.mediaType}${
              sentResult.trimmed
                ? sentResult.mediaType === 'audio'
                  ? ' (voice note trimmed to 90s)'
                  : ' (trimmed to 90s)'
                : sentResult.mediaType === 'audio'
                  ? ' (wrapped as voice note)'
                  : ''
            }${privacyLine}\nAudience synced: ${sentResult.recipients} contact(s)${
              item.captionPreview ? `\nPreview: ${item.captionPreview}` : ''
            }${fallbackNote}`,
          })
          .catch(() => undefined);
      }
    } catch (err) {
      item.status = 'failed';
      item.error = err instanceof Error ? err.message : 'Failed to post status.';
      console.error('[status-scheduler] failed to post status:', {
        id: item.id,
        mediaType: item.mediaType,
        error: item.error,
      });
      if (notifyJid) {
        await sock
          .sendMessage(notifyJid, {
            text: `❌ *Scheduled Status Failed*\nType: ${item.mediaType}\nReason: ${item.error}`,
          })
          .catch(() => undefined);
      }
    }

    await this.persistScheduledStatuses();
    this.emitState();
  }

  private async safeDeleteMessage(
    sock: WASocket,
    key: WAMessageKey | undefined
  ): Promise<{ ok: boolean; error?: string }> {
    if (!key?.remoteJid || !key?.id) {
      return { ok: false, error: 'Missing message reference.' };
    }
    this.trackBotDeletedId(key.id);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        if (this.disposed || this.sock !== sock || !this.isSocketLive()) break;
        await new Promise((resolve) => setTimeout(resolve, 180));
      }
      try {
        await sock.sendMessage(key.remoteJid, { delete: key });
        return { ok: true };
      } catch (err) {
        lastErr = err;
      }
    }
    return {
      ok: false,
      error: lastErr instanceof Error ? lastErr.message : 'Delete failed (missing permission).',
    };
  }

  private async deleteGroupMessageWithFallback(
    sock: WASocket,
    key: WAMessageKey | undefined,
    candidateJids: string[] = []
  ): Promise<{ ok: boolean; error?: string }> {
    let delRes = await this.safeDeleteMessage(sock, key);
    if (delRes.ok || !key?.remoteJid || !key?.id || key.fromMe) {
      return delRes;
    }
    const altParticipants = this.expandJidsWithLidMap([
      key.participant,
      ...candidateJids,
    ]).filter(
      (j) =>
        j !== key.participant &&
        (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'))
    );
    for (const alt of altParticipants) {
      delRes = await this.safeDeleteMessage(sock, { ...key, participant: alt });
      if (delRes.ok) return delRes;
    }
    return delRes;
  }

  private async runSerializedModeration(
    key: string,
    task: () => Promise<void>
  ): Promise<void> {
    const prev = this.memberModerationQueues.get(key);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = (prev ? prev.catch(() => undefined) : Promise.resolve()).then(() => gate);
    this.memberModerationQueues.set(key, chained);
    if (prev) {
      await prev.catch(() => undefined);
    }
    try {
      await task();
    } finally {
      release();
      if (this.memberModerationQueues.get(key) === chained) {
        this.memberModerationQueues.delete(key);
      }
    }
  }

  private async reactAndDeleteCommand(
    sock: WASocket,
    key: WAMessageKey | undefined,
    emoji = '⚡'
  ): Promise<boolean> {
    if (!key?.remoteJid || !key?.id) return false;
    try {
      await sock.sendMessage(key.remoteJid, {
        react: { text: emoji, key },
      });
    } catch {
      // Continue deleting even if reaction fails
    }
    await new Promise((r) => setTimeout(r, 80));
    this.trackBotDeletedId(key.id);
    try {
      await sock.sendMessage(key.remoteJid, { delete: key });
      return true;
    } catch {
      return false;
    }
  }

  private async editCommandReply(
    sock: WASocket,
    chatJid: string,
    key: WAMessageKey | undefined,
    text: string,
    options?: {
      mentions?: string[];
      trackMenuSent?: boolean;
      fallbackSend?: boolean;
    }
  ): Promise<WAMessage | undefined> {
    const mentions =
      options?.mentions && options.mentions.length > 0 ? options.mentions : undefined;
    const track = (sent: WAMessage | undefined, id?: string | null) => {
      if (!options?.trackMenuSent) return;
      const targetId = id || sent?.key?.id;
      if (targetId) {
        this.menuSentIds.add(targetId);
        if (this.menuSentIds.size > 500) {
          const oldest = this.menuSentIds.values().next().value;
          if (oldest) this.menuSentIds.delete(oldest);
        }
      }
    };

    const payload = mentions ? { text, mentions } : { text };
    if (key?.remoteJid && key?.id && key.fromMe) {
      this.trackBotEditedId(key.id);
      const editKeyCandidates: WAMessageKey[] = [
        {
          remoteJid: key.remoteJid,
          fromMe: true,
          id: key.id,
          ...(key.participant ? { participant: key.participant } : {}),
        },
      ];
      if (key.participant) {
        editKeyCandidates.push({
          remoteJid: key.remoteJid,
          fromMe: true,
          id: key.id,
        });
      }
      const retryDelaysMs = [0, 180, 400];
      let lastEditErr: unknown = null;
      for (let attempt = 0; attempt < retryDelaysMs.length; attempt += 1) {
        if (attempt > 0) {
          if (this.disposed || this.sock !== sock || !this.isSocketLive()) break;
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
        }
        for (const editKey of editKeyCandidates) {
          try {
            const sent = await sock.sendMessage(chatJid, {
              ...payload,
              edit: editKey,
            });
            track(sent, key.id);
            return sent;
          } catch (err) {
            lastEditErr = err;
          }
        }
      }
      if (lastEditErr) {
        console.warn('[PHANTOM][cmd-reply] in-place edit failed after retries:', {
          ownerUid: this.ownerUid,
          chatJid,
          msgId: key.id,
          error: lastEditErr instanceof Error ? lastEditErr.message : String(lastEditErr),
        });
      }
      // Strictly never spawn a separate public text message in a group when editing the owner's command:
      // deliver privately to the owner's DM instead so the owner always sees the real response!
      if (options?.fallbackSend !== true) {
        if (chatJid.endsWith('@g.us')) {
          const dmTarget =
            normalizeOwnerDmJid(sock.user?.id) ||
            normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
          if (dmTarget) {
            const gLabel = this.groupNames.get(chatJid) || chatJid;
            await sock
              .sendMessage(dmTarget, {
                text: `${text}\n\n_Sent privately because in-place edit failed in ${gLabel}._`,
                ...(mentions ? { mentions } : {}),
              })
              .catch(() => undefined);
          }
        } else if (key.fromMe) {
          const sent = await sock.sendMessage(chatJid, payload).catch(() => undefined);
          track(sent);
          return sent;
        }
        return undefined;
      }
    }

    // Strict 100% private bot rule: NEVER send a command reply to another user's or another bot's message
    if (!key?.fromMe && options?.fallbackSend !== true) {
      return undefined;
    }
    if (options?.fallbackSend === false) {
      return undefined;
    }
    const sent = await sock.sendMessage(chatJid, payload);
    track(sent);
    return sent;
  }

  private async handleScheduleStatusCommand(
    sock: WASocket,
    msg: WAMessage,
    hasExtraArgs: boolean,
    remainderText = ''
  ): Promise<void> {
    if (!this.isOwnerCommand(msg)) return;
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid || '';
    if (!chatJid || !msgId) return;
    if (this.statusCommandProcessedIds.has(msgId)) return;
    this.statusCommandProcessedIds.add(msgId);
    if (this.statusCommandProcessedIds.size > 500) {
      const oldest = this.statusCommandProcessedIds.values().next().value;
      if (oldest) this.statusCommandProcessedIds.delete(oldest);
    }

    const ownerJidNorm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidNorm = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const notifyJid = ownerJidNorm || ownerLidNorm || chatJid;

    // Always edit command in place in plain text (keeping trailing text + confirmation) — NEVER delete.
    // If WhatsApp rejects the edit, fall back privately to the owner's DM so confirmation is never silent.
    const editWithNote = async (note: string) => {
      const body = remainderText ? `${remainderText}\n\n${note}` : note;
      const edited = await this.editCommandReply(sock, chatJid, msg.key, body).catch(() => undefined);
      if (!edited && notifyJid) {
        await sock.sendMessage(notifyJid, { text: body }).catch(() => undefined);
      }
    };
    const editPromise = Promise.resolve();

    const quotedCtx = extractQuotedContext(msg.message);
    const quotedRemoteJid = extractQuotedRemoteJid(msg.message);
    const storedOriginal = quotedCtx.stanzaId
      ? (quotedRemoteJid === 'status@broadcast'
          ? this.getStoredMessage('status@broadcast', quotedCtx.stanzaId)
          : null) ||
        this.getStoredMessage(chatJid, quotedCtx.stanzaId) ||
        this.getStoredMessage('status@broadcast', quotedCtx.stanzaId)
      : null;

    if (!quotedCtx.stanzaId || (!quotedCtx.quotedMessage && !storedOriginal?.message)) {
      await editWithNote(
        '⚠️ Reply to any video, photo, voice note, audio file, or text message with *.schedule*.\n_Then open the website to set the exact date & time._'
      );
      return;
    }

    // Store ONLY lightweight message metadata/reference inside msgStore.
    // ZERO video/photo/audio binaries are saved on the website.
    const quotedPartNorm = normalizeOwnerDmJid(quotedCtx.participant ?? undefined);
    const chatNorm = normalizeOwnerDmJid(chatJid);
    const isSelfDm = Boolean(
      chatNorm && (chatNorm === ownerJidNorm || chatNorm === ownerLidNorm)
    );
    const quotedFromMe = Boolean(
      isSelfDm ||
        (quotedPartNorm && (quotedPartNorm === ownerJidNorm || quotedPartNorm === ownerLidNorm))
    );
    const effectiveChatJid = storedOriginal?.key?.remoteJid || quotedRemoteJid || chatJid;
    const refMsg: WAMessage = storedOriginal ?? {
      key: {
        remoteJid: effectiveChatJid,
        fromMe: quotedFromMe,
        id: quotedCtx.stanzaId,
        participant: quotedCtx.participant ?? undefined,
      },
      message: quotedCtx.quotedMessage as proto.IMessage,
      messageTimestamp: Math.floor(Date.now() / 1000),
    };
    this.indexStoredMessage(refMsg, true);

    const unwrapped = unwrapContainer(
      (storedOriginal?.message ?? quotedCtx.quotedMessage) as Record<string, unknown>
    );
    const docMeta = unwrapped?.documentMessage as
      | { mimetype?: string; fileName?: string; caption?: string }
      | undefined;
    const isAudioDocument = isAudioDocumentMeta(docMeta);

    let mediaType: ScheduledStatusMediaType = 'text';
    let captionPreview = '';
    let fullText: string | null = null;
    let captionText: string | null = null;
    let backgroundArgb: number | null = null;
    let font: number | null = null;
    if (unwrapped?.videoMessage) {
      mediaType = 'video';
      const cap = String((unwrapped.videoMessage as { caption?: string }).caption || '').trim();
      captionPreview = cap;
      captionText = cap || null;
    } else if (unwrapped?.imageMessage) {
      mediaType = 'image';
      const cap = String((unwrapped.imageMessage as { caption?: string }).caption || '').trim();
      captionPreview = cap;
      captionText = cap || null;
    } else if (unwrapped?.audioMessage || isAudioDocument) {
      mediaType = 'audio';
      captionPreview = docMeta?.fileName?.trim() || 'Voice / Audio status';
      const bg = (unwrapped?.audioMessage as { backgroundArgb?: number } | undefined)
        ?.backgroundArgb;
      if (typeof bg === 'number' && Number.isFinite(bg) && bg > 0) backgroundArgb = bg;
    } else {
      mediaType = 'text';
      const extractedText = extractMessageText(refMsg.message).trim();
      captionPreview = extractedText;
      fullText = extractedText ? extractedText.slice(0, 4000) : null;
      const ext = unwrapped?.extendedTextMessage as
        | { backgroundArgb?: number; font?: number }
        | undefined;
      if (typeof ext?.backgroundArgb === 'number' && Number.isFinite(ext.backgroundArgb) && ext.backgroundArgb > 0) {
        backgroundArgb = ext.backgroundArgb;
      }
      if (typeof ext?.font === 'number' && Number.isFinite(ext.font)) {
        font = ext.font;
      }
    }

    const item: ScheduledStatusItem = {
      id: crypto.randomUUID().slice(0, 8),
      createdAt: new Date().toISOString(),
      scheduledFor: null,
      chatJid: effectiveChatJid,
      quotedMsgId: quotedCtx.stanzaId,
      mediaType,
      captionPreview: captionPreview.trim().slice(0, 140),
      ...(fullText ? { fullText } : {}),
      ...(captionText ? { captionText } : {}),
      ...(backgroundArgb ? { backgroundArgb } : {}),
      ...(typeof font === 'number' ? { font } : {}),
      status: 'awaiting_time',
      postedAt: null,
      error: null,
    };

    this.scheduledStatuses = [item, ...this.scheduledStatuses].slice(0, MAX_SCHEDULED_STATUSES);
    await this.persistScheduledStatuses();
    this.emitState();

    const mediaNote =
      mediaType === 'audio'
        ? '\n_Audio will be wrapped as a WhatsApp voice note (60s max)._'
        : mediaType === 'video'
          ? '\n_Videos longer than 90s are auto-trimmed._'
          : '';
    const extraNote = hasExtraArgs
      ? '\n_Select the exact date and time on the dashboard._'
      : '';
    await editWithNote(
      `✅ *Scheduled* (#${item.id})\n• Type: *${mediaType}*${
        item.captionPreview ? `\n• Preview: _${item.captionPreview.slice(0, 80)}_` : ''
      }\n• Next step: *Go to the website to set the exact date & time* (up to 7 days).${mediaNote}${extraNote}\n_No photos or videos are saved on the website._`
    );
  }

  private async handleInstantStatusCommand(
    sock: WASocket,
    msg: WAMessage,
    remainderText = ''
  ): Promise<void> {
    if (!this.isOwnerCommand(msg)) return;
    const msgId = msg.key?.id;
    const chatJid = msg.key?.remoteJid || '';
    if (!msgId || !chatJid || !msg.message) return;

    if (this.statusCommandProcessedIds.has(msgId)) return;
    this.statusCommandProcessedIds.add(msgId);
    if (this.statusCommandProcessedIds.size > 500) {
      const oldest = this.statusCommandProcessedIds.values().next().value;
      if (oldest) this.statusCommandProcessedIds.delete(oldest);
    }

    const ownerJidNorm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidNorm = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const notifyJid = ownerJidNorm || ownerLidNorm || chatJid;

    // Edit command trigger in place in plain text (keeping any added words + confirmation) — NEVER delete
    const editPromise = Promise.resolve();

    const quotedCtx = extractQuotedContext(msg.message);
    const quotedRemoteJid = extractQuotedRemoteJid(msg.message);
    const storedOriginal = quotedCtx.stanzaId
      ? (quotedRemoteJid === 'status@broadcast'
          ? this.getStoredMessage('status@broadcast', quotedCtx.stanzaId)
          : null) ||
        this.getStoredMessage(chatJid, quotedCtx.stanzaId) ||
        this.getStoredMessage('status@broadcast', quotedCtx.stanzaId)
      : null;

    const replyStatus = async (text: string) => {
      const body = remainderText ? `${remainderText}\n\n${text}` : text;
      const edited = await this.editCommandReply(sock, chatJid, msg.key, body).catch(() => undefined);
      if (!edited && notifyJid) {
        await sock.sendMessage(notifyJid, { text: body }).catch(() => undefined);
      }
    };

    if (!quotedCtx.stanzaId || (!quotedCtx.quotedMessage && !storedOriginal?.message)) {
      await replyStatus(
        '⚠️ Reply to any photo, video, voice note, audio file (MP3/M4A/etc.), or text with *.post* to post it immediately (90s voice note / 90s video).'
      );
      return;
    }

    const quotedPartNorm = normalizeOwnerDmJid(quotedCtx.participant ?? undefined);
    const chatNorm = normalizeOwnerDmJid(chatJid);
    const isSelfDm = Boolean(
      chatNorm && (chatNorm === ownerJidNorm || chatNorm === ownerLidNorm)
    );
    const quotedFromMe = Boolean(
      isSelfDm ||
        (quotedPartNorm && (quotedPartNorm === ownerJidNorm || quotedPartNorm === ownerLidNorm))
    );

    const bestMessage =
      storedOriginal?.message &&
      (this.hasMessageMediaKey(storedOriginal) || !quotedCtx.quotedMessage)
        ? (storedOriginal.message as Record<string, unknown>)
        : mergeQuotedWithStoredMessage(
            quotedCtx.quotedMessage,
            (storedOriginal?.message as Record<string, unknown> | undefined) ?? null
          ) ?? (quotedCtx.quotedMessage as Record<string, unknown> | null);

    const effectiveChatJid = storedOriginal?.key?.remoteJid || quotedRemoteJid || chatJid;
    const refMsg: WAMessage =
      storedOriginal?.message && this.hasMessageMediaKey(storedOriginal)
        ? storedOriginal
        : {
            key: {
              remoteJid: effectiveChatJid,
              fromMe: quotedFromMe,
              id: quotedCtx.stanzaId,
              ...(quotedCtx.participant ? { participant: quotedCtx.participant } : {}),
            },
            message: bestMessage as proto.IMessage,
          };

    const unwrapped = bestMessage ? unwrapContainer(bestMessage) : null;
    const docMeta = unwrapped?.documentMessage as
      | { mimetype?: string; fileName?: string; caption?: string }
      | undefined;
    const isAudioDocument = isAudioDocumentMeta(docMeta);

    let mediaType: ScheduledStatusMediaType = 'text';
    let captionText: string | null = null;
    let fullText: string | null = null;
    let backgroundArgb: number | null = null;
    let font: number | null = null;
    let preview = '';

    if (unwrapped?.videoMessage) {
      mediaType = 'video';
      const cap = String((unwrapped.videoMessage as { caption?: string }).caption || '').trim();
      captionText = cap || null;
      preview = cap;
    } else if (unwrapped?.imageMessage) {
      mediaType = 'image';
      const cap = String((unwrapped.imageMessage as { caption?: string }).caption || '').trim();
      captionText = cap || null;
      preview = cap;
    } else if (unwrapped?.audioMessage || isAudioDocument) {
      mediaType = 'audio';
      preview = docMeta?.fileName?.trim() || 'Voice / Audio status';
      const bg = (unwrapped?.audioMessage as { backgroundArgb?: number } | undefined)
        ?.backgroundArgb;
      if (typeof bg === 'number' && Number.isFinite(bg) && bg > 0) backgroundArgb = bg;
    } else {
      mediaType = 'text';
      const extractedText = extractMessageText(refMsg.message).trim();
      fullText = extractedText ? extractedText.slice(0, 4000) : null;
      preview = extractedText;
      const ext = unwrapped?.extendedTextMessage as
        | { backgroundArgb?: number; font?: number }
        | undefined;
      if (typeof ext?.backgroundArgb === 'number' && Number.isFinite(ext.backgroundArgb) && ext.backgroundArgb > 0) {
        backgroundArgb = ext.backgroundArgb;
      }
      if (typeof ext?.font === 'number' && Number.isFinite(ext.font)) {
        font = ext.font;
      }
    }

    try {
      await editPromise;
      await replyStatus(
        '⏳ Syncing all contacts, group members & your WhatsApp status privacy rule before posting — please wait...'
      ).catch(() => undefined);
      const sentResult = await this.publishMessageToStatus({
        sock,
        refMsg,
        mediaType,
        captionText,
        fullText,
        backgroundArgb,
        font,
        logId: `instant-${msgId.slice(0, 8)}`,
      });
      const fallbackNote = sentResult.usedFallback
        ? `\n⚠️ Full contact list rejected (${sentResult.fallbackReason || 'server error'}) — posted to your account only.`
        : '';
      const privacyLine = `\nPrivacy rule: ${formatStatusPrivacySummary(this.statusPrivacyConfig)}`;
      const summaryText = `✅ *Posted to Status*\nType: ${sentResult.mediaType}${
        sentResult.trimmed
          ? sentResult.mediaType === 'audio'
            ? ' (voice note trimmed to 90s)'
            : ' (trimmed to 90s)'
          : sentResult.mediaType === 'audio'
            ? ' (wrapped as voice note)'
            : ''
      }${privacyLine}\nAudience synced: ${sentResult.recipients} contact(s)${
        preview ? `\nPreview: ${preview.slice(0, 80)}` : ''
      }${fallbackNote}`;
      await replyStatus(summaryText);
    } catch (err) {
      await editPromise;
      const reason = err instanceof Error ? err.message : 'Failed to post status.';
      await replyStatus(`❌ *Status Post Failed*\nType: ${mediaType}\nReason: ${reason}`);
    }
  }

  private async incrementMemberWarning(
    groupJid: string,
    memberJid: string,
    meta?: {
      source?: WarningSource;
      reason?: string;
      actorJid?: string;
      actorLabel?: string;
      outcome?: WarningHistoryEntry['outcome'];
    }
  ): Promise<{ count: number; limit: number }> {
    const normalized = normalizeOwnerDmJid(memberJid) || memberJid;
    const defaultLimit =
      this.groupSecurityConfig.groups[groupJid]?.warnLimit ??
      DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;

    const historyEntry: WarningHistoryEntry = {
      id: `wh_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      timestamp: new Date().toISOString(),
      groupJid,
      groupName: this.groupNames.get(groupJid) || groupJid,
      memberJid: normalized,
      memberName: this.resolveGreetingDisplayName(normalized),
      source: meta?.source ?? 'manual',
      reason: meta?.reason ?? 'Group rule violation',
      actorJid: meta?.actorJid ?? 'system',
      actorLabel: meta?.actorLabel ?? PHANTOM_BRAND.productName,
      totalWarnings: 0,
      maxWarnings: defaultLimit,
      outcome: meta?.outcome ?? 'warned',
    };

    const shared = await incrementSharedGroupWarning({
      groupJid,
      memberJid: normalized,
      historyEntry,
      defaultLimit,
    });
    const finalOutcome = meta?.outcome ?? 'warned';
    const updatedHistory = normalizeWarningHistory(shared.warningHistory, groupJid).map((e) =>
      e.id === historyEntry.id ? { ...e, outcome: finalOutcome } : e
    );

    this.groupSecurityConfig = {
      ...this.groupSecurityConfig,
      warnings: {
        ...this.groupSecurityConfig.warnings,
        [groupJid]: shared.warnings,
      },
      warningHistory: mergeWarningHistory(
        { raw: updatedHistory, fallbackGroupJid: groupJid },
        this.groupSecurityConfig.warningHistory
      ),
    };
    await this.persistGroupSecurityConfig();
    this.emitState();
    return { count: shared.count, limit: shared.limit };
  }

  private extractTargetParticipants(msg: WAMessage, includeBothMentionAndReply = false): string[] {
    const unwrapped = unwrapContainer(msg.message as Record<string, unknown>);
    const targets = new Set<string>();
    const mentioned = new Set<string>();
    const replied = new Set<string>();
    if (unwrapped) {
      for (const node of Object.values(unwrapped)) {
        if (!node || typeof node !== 'object') continue;
        const ctx = (node as { contextInfo?: { mentionedJid?: string[]; participant?: string } })
          .contextInfo;
        if (Array.isArray(ctx?.mentionedJid)) {
          for (const j of ctx.mentionedJid) {
            if (typeof j === 'string' && j.trim() && j.trim() !== 'status@broadcast') {
              mentioned.add(j.trim());
            }
          }
        }
        if (typeof ctx?.participant === 'string' && ctx.participant.trim() && ctx.participant.trim() !== 'status@broadcast') {
          replied.add(ctx.participant.trim());
        }
      }
    }
    if (includeBothMentionAndReply) {
      for (const j of mentioned) targets.add(j);
      for (const j of replied) targets.add(j);
      return Array.from(targets);
    }
    if (mentioned.size > 0) return Array.from(mentioned);
    return Array.from(replied);
  }

  private trackSentExtId(sentId: string | null | undefined): void {
    if (!sentId) return;
    this.menuSentIds.add(sentId);
    this.extCommandSentIds.add(sentId);
    if (this.menuSentIds.size > 1000) {
      const oldest = this.menuSentIds.values().next().value;
      if (oldest) this.menuSentIds.delete(oldest);
    }
    if (this.extCommandSentIds.size > 1500) {
      const oldest = this.extCommandSentIds.values().next().value;
      if (oldest) this.extCommandSentIds.delete(oldest);
    }
  }

  private recordProfileGroupBatch(
    stanzaId: string,
    entry: {
      chatJid: string;
      targetJid: string;
      targetLabel: string;
      batchIndex: number;
      totalBatches: number;
      startNumber: number;
      endNumber: number;
      items: ProfileGroupBatchItem[];
    }
  ): void {
    const now = Date.now();
    const maxAgeMs = 24 * 60 * 60 * 1000;
    for (const [id, rec] of this.profileGroupBatches.entries()) {
      if (now - rec.createdAt > maxAgeMs) {
        this.profileGroupBatches.delete(id);
      }
    }
    if (this.profileGroupBatches.has(stanzaId)) {
      this.profileGroupBatches.delete(stanzaId);
    }
    this.profileGroupBatches.set(stanzaId, { ...entry, createdAt: now });
    while (this.profileGroupBatches.size > 120) {
      const oldest = this.profileGroupBatches.keys().next().value;
      if (!oldest) break;
      this.profileGroupBatches.delete(oldest);
    }
  }

  private extractProfileGroupTarget(
    msg: WAMessage,
    chatJid: string,
    isGroup: boolean,
    ownerJid: string
  ): string {
    const unwrapped = unwrapContainer(msg.message as Record<string, unknown>);
    const mentioned: string[] = [];
    if (unwrapped) {
      for (const node of Object.values(unwrapped)) {
        if (!node || typeof node !== 'object') continue;
        const ctx = (node as { contextInfo?: { mentionedJid?: string[] } }).contextInfo;
        if (Array.isArray(ctx?.mentionedJid)) {
          for (const j of ctx.mentionedJid) {
            if (typeof j === 'string' && j.trim() && j.trim() !== 'status@broadcast') {
              mentioned.push(j.trim());
            }
          }
        }
      }
    }
    if (mentioned.length > 0) return mentioned[0];

    const quotedCtx = extractQuotedContext(msg.message);
    if (quotedCtx.participant && quotedCtx.participant !== 'status@broadcast') {
      return quotedCtx.participant;
    }
    if (!isGroup && quotedCtx.stanzaId) {
      const stored = this.getStoredMessage(chatJid, quotedCtx.stanzaId);
      if (stored?.key?.fromMe) return ownerJid;
      return chatJid;
    }
    return ownerJid;
  }

  private async fetchAllGroupsForLookup(
    sock: WASocket,
    options?: { forceRefresh?: boolean; maxAgeMs?: number }
  ): Promise<Map<string, GroupMetadata>> {
    const maxAgeMs = options?.maxAgeMs ?? 45_000;
    const now = Date.now();
    if (
      !options?.forceRefresh &&
      this.participatingGroupsCache &&
      now - this.participatingGroupsCache.fetchedAt <= maxAgeMs
    ) {
      return this.participatingGroupsCache.groups;
    }
    if (this.participatingGroupsInFlight) {
      return this.participatingGroupsInFlight;
    }

    const fetchPromise = (async () => {
      let participating: Awaited<ReturnType<WASocket['groupFetchAllParticipating']>> = {};
      try {
        try {
          participating = await sock.groupFetchAllParticipating();
        } catch (firstErr) {
          const firstCode = (firstErr as { output?: { statusCode?: number } } | undefined)?.output
            ?.statusCode;
          const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isTimeout =
            firstCode === DisconnectReason.timedOut ||
            firstCode === 408 ||
            /timed out waiting for response to query/i.test(firstMsg);
          if (isTimeout && this.sock === sock && this.isSocketLive()) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            if (this.sock === sock && this.isSocketLive()) {
              participating = await sock.groupFetchAllParticipating();
            }
          } else {
            throw firstErr;
          }
        }
      } catch {
        // Fall back to any cached group metadata snapshots if WhatsApp temporarily rejects query
      }

      const merged = new Map<string, GroupMetadata>();
      for (const meta of Object.values(participating)) {
        if (!meta?.id || !meta.id.endsWith('@g.us')) continue;
        merged.set(meta.id, meta);
        this.groupMetadataCache.set(meta.id, meta);
        if (meta.subject?.trim()) {
          this.groupNames.set(meta.id, meta.subject.trim());
        }
        const participants = Array.isArray(meta.participants) ? meta.participants : [];
        for (const p of participants) {
          this.recordLidPnMapping(p?.lid, p?.phoneNumber);
        }
      }
      // Include any extra group snapshots already cached (without fabricating unavailable groups)
      for (const cached of this.groupMetadataCache.values()) {
        if (cached?.id && cached.id.endsWith('@g.us') && !merged.has(cached.id)) {
          merged.set(cached.id, cached);
        }
      }

      this.participatingGroupsCache = { fetchedAt: Date.now(), groups: merged };
      return merged;
    })().finally(() => {
      if (this.participatingGroupsInFlight === fetchPromise) {
        this.participatingGroupsInFlight = null;
      }
    });

    this.participatingGroupsInFlight = fetchPromise;
    return fetchPromise;
  }

  private async sendGroupInfoReport(params: {
    sock: WASocket;
    msg: WAMessage;
    chatJid: string;
    targetGroupJid: string;
    isFullReport: boolean;
    showPhantomStatus: boolean;
    includeInviteLink: boolean;
    skipCrossChatMentions: boolean;
    editReply: (text: string, mentions?: string[]) => Promise<unknown>;
  }): Promise<void> {
    const {
      sock,
      msg,
      chatJid,
      targetGroupJid,
      isFullReport,
      showPhantomStatus,
      includeInviteLink,
      skipCrossChatMentions,
      editReply,
    } = params;

    const [meta, liveGroupPic, inviteCodeRes] = await Promise.all([
      this.getCachedGroupMetadata(sock, targetGroupJid, { forceRefresh: true }),
      this.fetchLivePictureBuffer(sock, [targetGroupJid]),
      includeInviteLink
        ? sock.groupInviteCode(targetGroupJid).catch(() => null)
        : Promise.resolve(null),
    ]);

    const inviteLink =
      typeof inviteCodeRes === 'string' && inviteCodeRes.trim()
        ? `https://chat.whatsapp.com/${inviteCodeRes.trim()}`
        : null;
    const inviteLinkUnavailable = includeInviteLink && !inviteLink;

    const admins = meta.participants.filter(
      (p) => p.admin === 'admin' || p.admin === 'superadmin'
    );
    const ownerParticipant = meta.participants.find((p) => p.admin === 'superadmin');
    const ownerRaw = meta.owner || ownerParticipant?.id || null;
    const sec = this.groupSecurityConfig.groups[targetGroupJid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
    const delOn = Boolean(this.antiDeleteConfig.groups[targetGroupJid]);
    const editOn = Boolean(this.antiEditConfig.groups[targetGroupJid]);
    const warnLimit = sec.warnLimit ?? DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;
    const warnTotal = Object.values(
      this.groupSecurityConfig.warnings[targetGroupJid] || {}
    ).reduce((sum, n) => sum + n, 0);
    const muteMap = this.groupMutedMembers[targetGroupJid] || {};
    const activeMutedCount = Object.values(muteMap).filter(
      (rec) => !isMuteExpired(rec, Date.now())
    ).length;
    const created = meta.creation
      ? new Date(meta.creation * 1000).toLocaleDateString()
      : 'Unknown';
    const age = formatGroupAge(meta.creation);
    const shownAdmins = admins.slice(0, 12);
    const adminTags = shownAdmins.map((p) => {
      const pnField = (p as { phoneNumber?: string }).phoneNumber;
      const best =
        skipCrossChatMentions && pnField && pnField.endsWith('@s.whatsapp.net')
          ? pnField
          : p.id;
      return `@${best.split('@')[0].split(':')[0]}`;
    });
    const ephemeralSec =
      typeof meta.ephemeralDuration === 'number' && meta.ephemeralDuration > 0
        ? `${Math.round(meta.ephemeralDuration / 86400)}d`
        : 'OFF';
    const joinApproval = Boolean(
      (meta as { joinApprovalMode?: boolean }).joinApprovalMode
    );
    const memberAddRaw = (meta as { memberAddMode?: boolean }).memberAddMode;
    const memberAddMode =
      typeof memberAddRaw === 'boolean'
        ? memberAddRaw
          ? 'All members'
          : 'Admins only'
        : null;
    const currentAdminKeys = new Set(
      admins.map((p) => p.id.split('@')[0].split(':')[0])
    );
    const formerAdminTags = (this.formerAdminsByGroup.get(targetGroupJid) || [])
      .filter((entry) => !currentAdminKeys.has(entry.jid.split('@')[0].split(':')[0]))
      .slice(0, 5)
      .map((entry) => entry.label);

    const countryCounts = new Map<string, { name: string; flag: string; count: number }>();
    let maleCount = 0;
    let femaleCount = 0;
    let namedMembersCount = 0;
    const sampleMemberNames: string[] = [];
    const seenNames = new Set<string>();

    for (const p of meta.participants) {
      const pnField = (p as { phoneNumber?: string }).phoneNumber;
      const rawPn =
        pnField && pnField.endsWith('@s.whatsapp.net')
          ? pnField
          : p.id.endsWith('@s.whatsapp.net')
          ? p.id
          : this.lidToPn.get(p.id) || null;
      const pnDigits = rawPn ? rawPn.split('@')[0].split(':')[0] : '';
      const memberCountry = pnDigits ? resolveCountryFromPhone(pnDigits) : null;
      if (memberCountry) {
        const existing = countryCounts.get(memberCountry.name);
        if (existing) {
          existing.count += 1;
        } else {
          countryCounts.set(memberCountry.name, {
            name: memberCountry.name,
            flag: memberCountry.flag,
            count: 1,
          });
        }
      }

      const mContact = this.lookupContactForSender(p.id, rawPn || p.id);
      const mName = (
        mContact?.notify?.trim() ||
        mContact?.name?.trim() ||
        ''
      ).trim();
      if (mName && !/^\+?\d{6,}$/.test(mName.replace(/\s+/g, ''))) {
        namedMembersCount += 1;
        const nameKey = mName.toLowerCase();
        if (!seenNames.has(nameKey) && sampleMemberNames.length < 35) {
          seenNames.add(nameKey);
          sampleMemberNames.push(mName.slice(0, 32));
        }
        const guess = inferAvatarGenderHeuristic({
          name: mName,
          country: memberCountry?.name || null,
        });
        if (guess === 'male') maleCount += 1;
        else if (guess === 'female') femaleCount += 1;
      }
    }

    const totalCountryMatched = Array.from(countryCounts.values()).reduce(
      (sum, item) => sum + item.count,
      0
    );
    const topCountries: GroupCountryStat[] = Array.from(countryCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((c) => ({
        name: c.name,
        flag: c.flag,
        count: c.count,
        percent:
          totalCountryMatched > 0 ? Math.round((c.count / totalCountryMatched) * 100) : 0,
      }));

    const metaExtra = meta as {
      joinApprovalMode?: boolean;
      memberAddMode?: boolean;
      subjectTime?: number;
      descTime?: number;
      isCommunity?: boolean;
      linkedParent?: string;
    };
    const nameUpdatedLabel = formatRelativeUpdateAge(metaExtra.subjectTime);
    const descUpdatedLabel = formatRelativeUpdateAge(metaExtra.descTime);
    const communityLabel = metaExtra.isCommunity
      ? 'Community parent group'
      : metaExtra.linkedParent
      ? 'Linked to a WhatsApp Community'
      : null;
    const allFormerAdmins = (this.formerAdminsByGroup.get(targetGroupJid) || []).filter(
      (entry) => !currentAdminKeys.has(entry.jid.split('@')[0].split(':')[0])
    );
    const formerAdminsCount = allFormerAdmins.length;

    const moderationRatioLabel = computeModerationRatio(
      meta.participants.length,
      admins.length
    );
    const strictnessLabel = computeStrictnessProfile({
      messagingAdminsOnly: Boolean(meta.announce),
      editInfoAdminsOnly: Boolean(meta.restrict),
      joinApproval,
      memberAddMode,
      ephemeralLabel: ephemeralSec,
      antiLink: sec.antiLinkEnabled,
      antiSpam: sec.antiSpamEnabled,
    });
    const extractedRules = extractRulesFromDescription(meta.desc);

    const recentGroupMsgs: Array<{ ts: number; msg: WAMessage }> = [];
    for (const stored of this.msgStore.values()) {
      if (stored?.key?.remoteJid !== targetGroupJid || !stored.message) continue;
      const rawTs = stored.messageTimestamp;
      const tsNum =
        typeof rawTs === 'number'
          ? rawTs
          : rawTs && typeof rawTs === 'object' && 'toNumber' in rawTs
          ? (rawTs as { toNumber: () => number }).toNumber()
          : Number(rawTs || 0);
      recentGroupMsgs.push({ ts: Number.isFinite(tsNum) ? tsNum : 0, msg: stored });
    }
    recentGroupMsgs.sort((a, b) => b.ts - a.ts);

    const activity: GroupActivityStats = {
      totalMessages: 0,
      uniqueSenders: 0,
      textCount: 0,
      stickerCount: 0,
      mediaCount: 0,
      voiceCount: 0,
      linkCount: 0,
      docCount: 0,
    };
    const senderSet = new Set<string>();
    const sampleSnippets: string[] = [];
    const msgTimestamps: number[] = [];

    for (const entry of recentGroupMsgs.slice(0, 160)) {
      const inner = unwrapContainer(entry.msg.message as Record<string, unknown>) as
        | Record<string, unknown>
        | null;
      if (!inner) continue;
      const keys = Object.keys(inner).filter((k) => k !== 'messageContextInfo');
      if (keys.length === 0) continue;
      if (
        keys.every(
          (k) =>
            k === 'protocolMessage' ||
            k === 'reactionMessage' ||
            k === 'senderKeyDistributionMessage'
        )
      ) {
        continue;
      }

      activity.totalMessages += 1;
      if (entry.ts > 0) msgTimestamps.push(entry.ts);
      const sender = entry.msg.key?.participant || (entry.msg.key?.fromMe ? 'self' : '');
      if (sender) senderSet.add(sender.split('@')[0].split(':')[0]);

      const text = extractMessageText(entry.msg.message).trim();
      if (inner.stickerMessage) {
        activity.stickerCount += 1;
      } else if (inner.imageMessage || inner.videoMessage || inner.ptvMessage) {
        activity.mediaCount += 1;
      } else if (inner.audioMessage) {
        activity.voiceCount += 1;
      } else if (inner.documentMessage || inner.documentWithCaptionMessage) {
        activity.docCount += 1;
      } else if (text) {
        activity.textCount += 1;
      }

      if (text && /https?:\/\/|chat\.whatsapp\.com|t\.me\//i.test(text)) {
        activity.linkCount += 1;
      }
      if (
        text &&
        !text.startsWith('.') &&
        text.length >= 4 &&
        sampleSnippets.length < 30
      ) {
        sampleSnippets.push(text.replace(/\s+/g, ' ').slice(0, 95));
      }
    }
    activity.uniqueSenders = senderSet.size;
    const linkSharePercent =
      activity.totalMessages > 0
        ? Math.round((activity.linkCount / activity.totalMessages) * 100)
        : 0;
    const { peakWindow, energyLabel } = computePeakWindowAndEnergy(
      msgTimestamps,
      activity.uniqueSenders,
      meta.participants.length
    );
    const topKeywords = extractTopKeywords(sampleSnippets, meta.subject, meta.desc);
    activity.peakWindow = peakWindow;
    activity.energyLabel = energyLabel;
    activity.linkSharePercent = linkSharePercent;
    activity.topKeywords = topKeywords;

    const activityLine = formatActivityBreakdownLine(activity);
    const topCountriesText =
      topCountries.length > 0
        ? topCountries.map((c) => `${c.flag} ${c.name} ${c.percent}% (${c.count})`).join(', ')
        : null;
    const combinedForLang = [meta.subject, meta.desc || '', ...sampleSnippets].join(' ');
    const languageRegionHint = inferLanguageRegionHint(topCountries, combinedForLang);
    const knownGenderTotal = maleCount + femaleCount;
    const confidenceBaseline = computeGenderConfidence({
      namedMembersCount,
      knownGenderTotal,
      totalMembers: meta.participants.length,
      hasPhoto: Boolean(liveGroupPic),
    });
    const localSafetyNote = buildSafetyTrustNote({
      desc: meta.desc,
      linkSharePercent,
      totalMessages: activity.totalMessages,
      antiLink: sec.antiLinkEnabled,
      antiSpam: sec.antiSpamEnabled,
      joinApproval,
      messagingAdminsOnly: Boolean(meta.announce),
      isAdminView: showPhantomStatus,
    });
    const analysisMode: 'profile+chats' | 'profile_only' =
      activity.totalMessages >= 3 ? 'profile+chats' : 'profile_only';

    const aiGroupReport = await assessGroupReportWithAi({
      imageBuffer: liveGroupPic,
      subject: meta.subject,
      desc: meta.desc,
      totalMembers: meta.participants.length,
      adminCount: admins.length,
      age,
      nameUpdatedLabel,
      descUpdatedLabel,
      strictnessLabel,
      moderationRatioLabel,
      communityLabel,
      formerAdminsCount,
      hasPhantomShields: Boolean(sec.antiLinkEnabled || sec.antiSpamEnabled),
      maleCount,
      femaleCount,
      namedMembersCount,
      confidenceBaseline,
      sampleMemberNames,
      topCountriesText,
      languageRegionHint,
      extractedRules,
      activitySummary: activity.totalMessages > 0 ? activityLine : null,
      energyLabel,
      peakWindow,
      activeSenders: activity.uniqueSenders,
      totalRecentMessages: activity.totalMessages,
      linkSharePercent,
      topKeywords,
      sampleSnippets,
      isFullReport,
    });

    const mergedRules = Array.from(
      new Set([...(aiGroupReport?.extractedRules || []), ...extractedRules])
    ).slice(0, 6);
    const mergedTopics =
      aiGroupReport?.topics && aiGroupReport.topics.length > 0
        ? aiGroupReport.topics
        : topKeywords;

    const report: GroupReportAssessment = aiGroupReport
      ? {
          source: 'ai',
          analysisMode,
          category: aiGroupReport.category,
          purpose: aiGroupReport.purpose,
          audienceLabel: aiGroupReport.audienceLabel,
          malePercent: aiGroupReport.malePercent,
          femalePercent: aiGroupReport.femalePercent,
          confidence: aiGroupReport.confidence,
          namedMembersCount,
          topCountries,
          languageRegionHint: aiGroupReport.languageRegionHint || languageRegionHint,
          activityLine:
            activity.totalMessages > 0 ? activityLine : aiGroupReport.activityStyle,
          activityStyle: aiGroupReport.activityStyle,
          energyLabel,
          peakWindow,
          uniqueSenders: activity.uniqueSenders,
          totalMessages: activity.totalMessages,
          topics: mergedTopics,
          extractedRules: mergedRules,
          photoMatch: aiGroupReport.photoMatch,
          photoNote: aiGroupReport.photoNote,
          strictnessLabel,
          moderationRatioLabel,
          nameUpdatedLabel,
          descUpdatedLabel,
          communityLabel,
          safetyNote: aiGroupReport.safetyNote || localSafetyNote,
          reportSummary: aiGroupReport.reportSummary,
          deepSummary: aiGroupReport.deepSummary,
          recommendation: aiGroupReport.recommendation,
          checkedSignals: aiGroupReport.checkedSignals,
        }
      : buildLocalGroupReport({
          subject: meta.subject,
          desc: meta.desc,
          totalMembers: meta.participants.length,
          adminCount: admins.length,
          maleCount,
          femaleCount,
          namedMembersCount,
          topCountries,
          activity,
          sampleSnippets,
          hasPhoto: Boolean(liveGroupPic),
          messagingAdminsOnly: Boolean(meta.announce),
          editInfoAdminsOnly: Boolean(meta.restrict),
          joinApproval,
          memberAddMode,
          ephemeralLabel: ephemeralSec,
          nameUpdatedLabel,
          descUpdatedLabel,
          communityLabel,
          antiLink: sec.antiLinkEnabled,
          antiSpam: sec.antiSpamEnabled,
          isAdminView: showPhantomStatus,
        });

    const caption = formatGroupInfoCard({
      subject: meta.subject,
      id: meta.id,
      desc: meta.desc,
      createdDate: created,
      age,
      totalMembers: meta.participants.length,
      adminCount: admins.length,
      ownerTag: ownerRaw ? `@${ownerRaw.split('@')[0].split(':')[0]}` : null,
      adminTags,
      extraAdminsCount: Math.max(0, admins.length - shownAdmins.length),
      formerAdminTags,
      messagingAdminsOnly: Boolean(meta.announce),
      editInfoAdminsOnly: Boolean(meta.restrict),
      joinApproval,
      ephemeralLabel: ephemeralSec,
      memberAddMode,
      showPhantomStatus,
      antiLink: sec.antiLinkEnabled,
      antiSpam: sec.antiSpamEnabled,
      antiBot: sec.antiBotEnabled,
      antiStatus: sec.antiStatusEnabled,
      antiDelete: delOn,
      antiEdit: editOn,
      activeWarnings: warnTotal,
      warnLimit,
      mutedCount: activeMutedCount,
      usingFallbackAvatar: !liveGroupPic,
      communityLabel,
      inviteLink,
      inviteLinkUnavailable,
      report,
    });

    const mentions = skipCrossChatMentions
      ? []
      : Array.from(
          new Set([
            ...(ownerRaw ? [ownerRaw] : []),
            ...shownAdmins.map((p) => p.id),
          ])
        );
    const photoBuf = liveGroupPic ?? (await this.loadFallbackAvatarBuffer('group'));
    let quotedTarget: WAMessage = msg;
    let sentPhotoCard = false;
    if (photoBuf) {
      try {
        const sent = await sock.sendMessage(
          chatJid,
          mentions.length > 0
            ? { image: photoBuf, caption, mentions }
            : { image: photoBuf, caption },
          { quoted: msg }
        );
        this.trackSentExtId(sent?.key?.id);
        if (sent) quotedTarget = sent;
        sentPhotoCard = true;
      } catch {
        // Fall back to plain edit/text only if WhatsApp rejects image caption send
      }
    }
    if (!sentPhotoCard && !this.disposed && this.sock === sock && this.isSocketLive()) {
      await editReply(caption, mentions);
    }

    if (isFullReport && !this.disposed && this.sock === sock && this.isSocketLive()) {
      const fullText = formatFullGroupReportMessage({
        subject: meta.subject,
        desc: meta.desc,
        createdDate: created,
        age,
        totalMembers: meta.participants.length,
        adminCount: admins.length,
        formerAdminCount: formerAdminsCount,
        report,
        showPhantomStatus,
        antiLink: sec.antiLinkEnabled,
        antiSpam: sec.antiSpamEnabled,
        antiBot: sec.antiBotEnabled,
        antiStatus: sec.antiStatusEnabled,
        antiDelete: delOn,
        antiEdit: editOn,
        linkSharePercent,
        inviteLink,
        inviteLinkUnavailable,
      });
      try {
        const sentFull = await sock.sendMessage(
          chatJid,
          { text: fullText },
          { quoted: quotedTarget }
        );
        this.trackSentExtId(sentFull?.key?.id);
      } catch {
        if (!this.disposed && this.sock === sock && this.isSocketLive()) {
          await editReply(fullText);
        }
      }
    } else if (
      inviteLink &&
      !caption.includes(inviteLink) &&
      !this.disposed &&
      this.sock === sock &&
      this.isSocketLive()
    ) {
      try {
        const sentLink = await sock.sendMessage(
          chatJid,
          { text: `🔗 *${meta.subject}*\n${inviteLink}` },
          { quoted: quotedTarget }
        );
        this.trackSentExtId(sentLink?.key?.id);
      } catch {
        // Non-fatal
      }
    }
  }

  private async verifiedGroupParticipantsUpdate(
    sock: WASocket,
    groupJid: string,
    targets: string[],
    action: 'add' | 'remove' | 'promote' | 'demote'
  ): Promise<VerifiedGroupParticipantsUpdateResult> {
    if (targets.length === 0) return { succeeded: [], failed: [] };
    try {
      const raw = await sock.groupParticipantsUpdate(groupJid, targets, action);
      const result = classifyGroupParticipantsUpdateResults(targets, raw, action);
      if (result.succeeded.length > 0) {
        this.groupMetadataCache.invalidate(groupJid);
      }
      return result;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'WhatsApp rejected the group action';
      return {
        succeeded: [],
        failed: targets.map((jid) => ({ jid, status: 'error', reason })),
      };
    }
  }

  private expandJidsWithLidMap(rawJids: Array<string | null | undefined>): string[] {
    const out = new Set<string>();
    const add = (raw: string | null | undefined) => {
      if (!raw || typeof raw !== 'string') return;
      const trimmed = raw.trim();
      if (!trimmed) return;
      out.add(trimmed);
      const normDm = normalizeOwnerDmJid(trimmed);
      if (normDm) out.add(normDm);
      const normMute = normalizeMuteJid(trimmed);
      if (normMute) out.add(normMute);
      const normPart = normalizeParticipantId(trimmed);
      if (normPart) out.add(normPart);
    };
    for (const raw of rawJids) add(raw);
    const initial = Array.from(out);
    for (const id of initial) {
      const mappedPn = this.lidToPn.get(id);
      if (mappedPn) add(mappedPn);
    }
    if (this.lidToPn.size > 0) {
      for (const [lid, pn] of this.lidToPn.entries()) {
        const lidNorm = normalizeParticipantId(lid);
        const pnNorm = normalizeParticipantId(pn);
        const lidMute = normalizeMuteJid(lid);
        const pnMute = normalizeMuteJid(pn);
        if (
          (lidNorm && out.has(lidNorm)) ||
          (pnNorm && out.has(pnNorm)) ||
          (lidMute && out.has(lidMute)) ||
          (pnMute && out.has(pnMute))
        ) {
          add(lid);
          add(pn);
        }
      }
    }
    return Array.from(out);
  }

  private collectMsgSenderCandidateJids(msg: WAMessage): string[] {
    const key = msg.key as
      | (WAMessageKey & {
          participantAlt?: string;
          participantPn?: string;
          senderPn?: string;
        })
      | undefined;
    return this.expandJidsWithLidMap([
      key?.participant,
      key?.participantAlt,
      key?.participantPn,
      key?.senderPn,
    ]);
  }

  private async isMemberAdminInGroup(
    sock: WASocket,
    groupJid: string,
    memberJid: string,
    options?: { forceRefresh?: boolean }
  ): Promise<boolean> {
    try {
      const meta = await this.getCachedGroupMetadata(sock, groupJid, options);
      const expanded = this.expandJidsWithLidMap([memberJid]);
      return isJidAdminInParticipants(meta.participants || [], expanded).isAdmin;
    } catch {
      return false;
    }
  }

  private parseMessageTimestampMs(raw: unknown): number | null {
    if (raw === null || raw === undefined) return null;
    let num = NaN;
    if (typeof raw === 'number') {
      num = raw;
    } else if (typeof raw === 'string' && raw.trim()) {
      num = Number(raw);
    } else if (typeof raw === 'object') {
      const maybeLong = raw as { toNumber?: () => number; low?: number };
      if (typeof maybeLong.toNumber === 'function') {
        try {
          num = maybeLong.toNumber();
        } catch {
          num = NaN;
        }
      } else if (typeof maybeLong.low === 'number') {
        num = maybeLong.low;
      }
    }
    if (!Number.isFinite(num) || num <= 0) return null;
    return num < 10_000_000_000 ? num * 1000 : num;
  }

  private unwrapModerationMessage(
    message: WAMessage['message'] | null | undefined
  ): Record<string, unknown> | null {
    let curr = message as Record<string, unknown> | null | undefined;
    for (let depth = 0; depth < 4 && curr && typeof curr === 'object'; depth += 1) {
      const eph = curr.ephemeralMessage as { message?: Record<string, unknown> } | undefined;
      if (eph?.message) { curr = eph.message; continue; }
      const vo = curr.viewOnceMessage as { message?: Record<string, unknown> } | undefined;
      if (vo?.message) { curr = vo.message; continue; }
      const vo2 = curr.viewOnceMessageV2 as { message?: Record<string, unknown> } | undefined;
      if (vo2?.message) { curr = vo2.message; continue; }
      const vo2e = curr.viewOnceMessageV2Extension as { message?: Record<string, unknown> } | undefined;
      if (vo2e?.message) { curr = vo2e.message; continue; }
      const doc = curr.documentWithCaptionMessage as { message?: Record<string, unknown> } | undefined;
      if (doc?.message) { curr = doc.message; continue; }
      const ed = curr.editedMessage as { message?: Record<string, unknown> } | undefined;
      if (ed?.message) { curr = ed.message; continue; }
      break;
    }
    return curr && typeof curr === 'object' ? curr : null;
  }

  private isIgnorableForModeration(message: WAMessage['message'] | null | undefined): boolean {
    const inner = this.unwrapModerationMessage(message);
    if (!inner) return true;
    const contentKeys = Object.keys(inner).filter((k) => {
      if (!inner[k]) return false;
      return (
        k !== 'messageContextInfo' &&
        k !== 'senderKeyDistributionMessage' &&
        k !== 'deviceListMetadata' &&
        k !== 'fastRatchetKeySenderKeyDistributionMessage'
      );
    });
    if (contentKeys.length === 0) return true;
    const ignoredTypes = new Set([
      'reactionMessage',
      'encReactionMessage',
      'pollUpdateMessage',
      'pinInChatMessage',
      'keepInChatMessage',
      'protocolMessage',
      'secretEncryptedMessage',
      'callLogMesssage',
      'placeholderMessage',
      'requestPhoneNumberMessage',
    ]);
    return contentKeys.every((k) => ignoredTypes.has(k));
  }

  private scheduleOfflineReviewPrompt(sock: WASocket, groupJid: string): void {
    const prevTimer = this.offlineReviewTimers.get(groupJid);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      this.offlineReviewTimers.delete(groupJid);
      void this.postOfflineReviewPrompt(sock, groupJid);
    }, 10_000);
    if (typeof timer.unref === 'function') timer.unref();
    this.offlineReviewTimers.set(groupJid, timer);
  }

  private scheduleOfflineDmReviewPrompt(sock: WASocket): void {
    if (this.dmOfflineReviewTimer) clearTimeout(this.dmOfflineReviewTimer);
    this.dmOfflineReviewTimer = setTimeout(() => {
      this.dmOfflineReviewTimer = null;
      void this.postOfflineDmReviewPrompt(sock);
    }, 8_000);
    if (typeof this.dmOfflineReviewTimer.unref === 'function') {
      this.dmOfflineReviewTimer.unref();
    }
  }

  private async postOfflineDmReviewPrompt(sock: WASocket): Promise<void> {
    if (this.disposed || this.status !== 'connected') return;
    await hydrateOfflineDmReviewFromMongo(this.ownerUid);
    const review = getPendingOfflineDmReview(this.ownerUid);
    if (!review || review.status !== 'pending' || review.promptPosted || review.items.length === 0) {
      return;
    }
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const targetJid = ownerDm || ownerLid;
    if (!targetJid) return;
    const text = buildOfflineDmReviewPromptMessage({
      items: review.items.map((item) => ({
        kind: item.kind,
        senderLabel: item.senderLabel,
        preview: item.preview,
      })),
    });
    try {
      const sent = await sock.sendMessage(targetJid, { text });
      markOfflineDmReviewPromptPosted(this.ownerUid, review.reviewId, sent?.key?.id ?? null);
    } catch {
      // Non-fatal
    }
  }

  private async handleOfflineDmReviewReply(
    sock: WASocket,
    decision: 'yes' | 'no'
  ): Promise<void> {
    await hydrateOfflineDmReviewFromMongo(this.ownerUid);
    if (!getPendingOfflineDmReview(this.ownerUid)) return;
    const claimed = claimOfflineDmReviewDecision(this.ownerUid, decision);
    if (!claimed.claimed) return;
    const { review } = claimed;
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const targetJid = ownerDm || ownerLid;

    try {
      if (this.dmOfflineReviewTimer) {
        clearTimeout(this.dmOfflineReviewTimer);
        this.dmOfflineReviewTimer = null;
      }
      if (decision === 'no') {
        if (targetJid) {
          await sock.sendMessage(targetJid, {
            text: `✅ Ignored ${review.items.length} offline DM item(s).`,
          });
        }
        return;
      }

      let processedCount = 0;
      for (const item of review.items) {
        try {
          if (item.kind === 'antidelete' && item.payload.targetId) {
            await this.handleMessageRevoke(sock, {
              chatJid: item.chatJid,
              targetId: item.payload.targetId,
              revokeFromMe: false,
              revokeParticipant: item.payload.participant,
              revokeParticipantPn: item.payload.participantPn,
              revokePushName: item.payload.pushName,
              bypassOfflineReview: true,
            });
            processedCount += 1;
          } else if (item.kind === 'antiedit' && item.payload.targetId && item.payload.newText) {
            await this.handleMessageEdit(sock, {
              chatJid: item.chatJid,
              targetId: item.payload.targetId,
              editFromMe: false,
              editParticipant: item.payload.participant,
              editParticipantPn: item.payload.participantPn,
              editPushName: item.payload.pushName,
              newText: item.payload.newText,
              newMessage: item.payload.newMessage ?? {},
              bypassOfflineReview: true,
            });
            processedCount += 1;
          } else if (item.kind === 'autoreply' && item.payload.autoReplyText) {
            const sent = await sock.sendMessage(item.chatJid, {
              text: item.payload.autoReplyText,
            });
            const sentId = sent?.key?.id;
            if (sentId) {
              this.autoReplySentIds.add(sentId);
              if (this.autoReplySentIds.size > 500) {
                const oldest = this.autoReplySentIds.values().next().value;
                if (oldest) this.autoReplySentIds.delete(oldest);
              }
            }
            if (item.payload.autoReplyCooldownKey) {
              this.autoReplyCooldowns.set(item.payload.autoReplyCooldownKey, Date.now());
            }
            this.pushAutoReplyLog({
              ruleId: item.payload.autoReplyRuleId || 'offline',
              trigger: item.payload.autoReplyTrigger || '',
              matchedKeyword: item.payload.autoReplyMatchedKeyword || '',
              chatJid: item.chatJid,
              chatLabel: item.senderLabel,
              isGroup: false,
              senderName: item.senderLabel,
              incomingPreview: (item.preview || '').slice(0, 80),
              replyPreview: item.payload.autoReplyText.slice(0, 120),
              status: 'sent',
            });
            processedCount += 1;
          }
        } catch {
          // Continue remaining items
        }
      }
      if (targetJid) {
        await sock.sendMessage(targetJid, {
          text: `✅ *Offline DM Check Done* (${processedCount}/${review.items.length} item(s) handled).`,
        });
      }
    } finally {
      await finishOfflineDmReviewDecision(
        this.ownerUid,
        review.reviewId,
        review.items.map((i) => i.id)
      );
    }
  }

  private async postOfflineReviewPrompt(sock: WASocket, groupJid: string): Promise<void> {
    if (this.disposed || this.status !== 'connected') return;
    await hydrateOfflineGroupReviewFromMongo(groupJid);
    const review = getPendingOfflineReview(groupJid);
    if (!review || review.status !== 'pending' || review.promptPosted || review.items.length === 0) {
      return;
    }
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const roles = await resolveLiveGroupRoles({
      fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid),
      senderJids: [],
      botJids: [ownerDm, ownerLid],
    });
    if (!roles.metadataOk || !roles.botIsAdmin) return;

    const elected = await claimRandomGroupAction({
      groupJid,
      kind: 'moderate',
      eventKey: `offline_review_${review.reviewId}`,
      ownerUid: this.ownerUid,
    });
    if (!elected) return;

    // Re-check after winning election so only ONE connected bot posts the prompt
    const freshReview = getPendingOfflineReview(groupJid);
    if (!freshReview || freshReview.status !== 'pending' || freshReview.promptPosted || freshReview.items.length === 0) {
      return;
    }

    let participants: Array<{ id?: string; phoneNumber?: string; admin?: string | null }> = [];
    try {
      const meta = await this.getCachedGroupMetadata(sock, groupJid);
      participants = meta.participants || [];
    } catch {
      participants = [];
    }
    const connectedAdminJids = getConnectedPhantomAdminJidsForGroup(participants, ownerDm);
    const senderName = sock.user?.name || ownerDm?.split('@')[0] || 'Admin';
    const prompt = buildOfflineReviewPromptMessage({
      items: freshReview.items,
      connectedAdminJids,
      senderJid: ownerDm || ownerLid,
      senderName,
    });
    try {
      const sent = await sock.sendMessage(groupJid, {
        text: prompt.text,
        mentions: prompt.mentions,
      });
      markOfflineReviewPromptPosted(
        groupJid,
        freshReview.reviewId,
        sent?.key?.id ?? null,
        this.ownerUid
      );
    } catch {
      // Non-fatal if group send fails
    }
  }

  private async handleOfflineReviewReply(
    sock: WASocket,
    msg: WAMessage,
    decision: 'yes' | 'no'
  ): Promise<void> {
    const groupJid = msg.key?.remoteJid || '';
    if (!groupJid.endsWith('@g.us')) return;
    await hydrateOfflineGroupReviewFromMongo(groupJid);
    // Fast exit if no pending review exists before any metadata lookup
    if (!getPendingOfflineReview(groupJid)) return;

    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const roles = await resolveLiveGroupRoles({
      fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid),
      senderJids: [],
      botJids: Array.from(this.collectOwnerIdentityJids(sock)),
    });
    // Strictly ignore anyone who is NOT a connected PHANTOM admin in this group
    if (!roles.metadataOk || !roles.botIsAdmin) return;

    // Atomic first-connected-admin-wins lock — ignores all other connected & unconnected admins!
    const claimed = claimOfflineReviewDecision({
      groupJid,
      ownerUid: this.ownerUid,
      decision,
    });
    if (!claimed.claimed) return;

    const { review } = claimed;
    try {
      const pendingTimer = this.offlineReviewTimers.get(groupJid);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        this.offlineReviewTimers.delete(groupJid);
      }

      if (decision === 'no') {
        await sock.sendMessage(groupJid, {
          text: `✅ Ignored ${review.items.length} offline item(s). No messages were deleted and no warnings were added.`,
        });
        return;
      }

      const settings = this.groupSecurityConfig.groups[groupJid];
      const groupName = this.groupNames.get(groupJid) || groupJid;
      let deletedCount = 0;
      let reportCount = 0;
      const warningsByOffender = new Map<
        string,
        { rawSenderJid: string; kinds: Set<WarningSource>; reasons: Set<string> }
      >();

      for (const item of review.items) {
        if (item.kind === 'antidelete' && item.meta?.targetId) {
          await this.handleMessageRevoke(sock, {
            chatJid: groupJid,
            targetId: item.meta.targetId,
            revokeFromMe: false,
            revokeParticipant: item.meta.revokeParticipant,
            revokeParticipantPn: item.meta.revokeParticipantPn,
            revokePushName: item.meta.revokePushName,
            bypassOfflineReview: true,
          });
          reportCount += 1;
          continue;
        }
        if (item.kind === 'antiedit' && item.meta?.targetId && item.meta?.newText) {
          await this.handleMessageEdit(sock, {
            chatJid: groupJid,
            targetId: item.meta.targetId,
            editFromMe: false,
            editParticipant: item.meta.editParticipant,
            editParticipantPn: item.meta.editParticipantPn,
            editPushName: item.meta.editPushName,
            newText: item.meta.newText,
            newMessage: item.meta.newMessage ?? {},
            bypassOfflineReview: true,
          });
          reportCount += 1;
          continue;
        }
        if (item.messageKey) {
          const delRes = await this.safeDeleteMessage(sock, item.messageKey as WAMessage['key']);
          if (delRes.ok) deletedCount += 1;
        }
        if (
          item.kind === 'antilink' ||
          item.kind === 'antispam' ||
          item.kind === 'antibot' ||
          item.kind === 'antistatus'
        ) {
          let bucket = warningsByOffender.get(item.senderJid);
          if (!bucket) {
            bucket = { rawSenderJid: item.rawSenderJid, kinds: new Set(), reasons: new Set() };
            warningsByOffender.set(item.senderJid, bucket);
          }
          bucket.kinds.add(item.kind);
          bucket.reasons.add(item.reason);
        }
      }

      const resultLines: string[] = [];
      const mentions: string[] = [];
      for (const [, info] of warningsByOffender.entries()) {
        mentions.push(info.rawSenderJid);
        const primarySource = Array.from(info.kinds)[0] ?? 'manual';
        const reasonSummary = Array.from(info.reasons).join('; ');
        const { count, limit } = await this.incrementMemberWarning(groupJid, info.rawSenderJid, {
          source: primarySource,
          reason: `Offline review: ${reasonSummary}`,
          actorJid: ownerDm || 'system',
          actorLabel: 'OFFLINE_REVIEW',
        });
        const tag = `@${info.rawSenderJid.split('@')[0]}`;
        if (count >= limit) {
          const remRes = await this.verifiedGroupParticipantsUpdate(
            sock,
            groupJid,
            [info.rawSenderJid],
            'remove'
          );
          if (remRes.succeeded.length > 0) {
            await this.clearGroupWarnings(groupJid, info.rawSenderJid, { skipUnmuteReAdd: true });
            resultLines.push(`• ${tag} — removed (${count}/${limit} warnings)`);
          } else {
            const failReason = remRes.failed[0]?.reason || 'missing permission to remove';
            resultLines.push(`• ${tag} — reached ${count}/${limit} warnings (${failReason})`);
          }
        } else {
          resultLines.push(`• ${tag} — warning ${count}/${limit}`);
        }
        this.pushGroupSecurityLog({
          groupJid,
          groupName,
          actorJid: info.rawSenderJid,
          action: primarySource === 'manual' ? 'warn' : primarySource,
          detail: `Offline review approved (.yes) · ${reasonSummary} · warning ${count}/${settings?.warnLimit ?? limit}`,
        });
      }

      const statsParts: string[] = [];
      if (deletedCount > 0 || warningsByOffender.size > 0) {
        statsParts.push(`${deletedCount} message(s) removed`);
      }
      if (reportCount > 0) {
        statsParts.push(`${reportCount} report(s) sent to admin DM`);
      }
      const summaryText = [
        `✅ *Offline Security Check Done*${statsParts.length > 0 ? ` (${statsParts.join(', ')})` : ''}`,
        ...(resultLines.length > 0 ? ['', ...resultLines] : []),
      ].join('\n');
      await sock.sendMessage(groupJid, { text: summaryText, mentions });
    } finally {
      await finishOfflineReviewDecision(
        groupJid,
        review.reviewId,
        review.items.map((i) => i.id)
      );
    }
  }

  private async enforceGroupSecurity(
    sock: WASocket,
    msg: WAMessage,
    text: string,
    isAppendEvent = false
  ): Promise<void> {
    const groupJid = msg.key?.remoteJid || '';
    if (!groupJid.endsWith('@g.us')) return;
    const msgId = msg.key?.id || '';
    if (msgId && this.moderatedEventIds.has(msgId)) return;
    if (msg.messageStubType || this.isIgnorableForModeration(msg.message)) return;

    // Classify whether this message happened while the bot was offline / during reconnect settle
    const nowWallMs = Date.now();
    const msgTsMs = this.parseMessageTimestampMs(msg.messageTimestamp);
    const OFFLINE_REVIEW_MAX_AGE_MS = 6 * 60 * 60_000;
    const isBeforeListening =
      msgTsMs !== null && this.sessionListeningSinceMs > 0 && msgTsMs < this.sessionListeningSinceMs - 5_000;
    const isStaleLive = msgTsMs !== null && nowWallMs - msgTsMs > 45_000;
    const isOfflineMode = isAppendEvent || isBeforeListening || isStaleLive;

    if (isOfflineMode) {
      // Ignore ancient history older than 6 hours so we only review recent missed violations
      if (msgTsMs !== null && nowWallMs - msgTsMs > OFFLINE_REVIEW_MAX_AGE_MS) {
        return;
      }
    }

    const settings = this.groupSecurityConfig.groups[groupJid];
    if (
      !settings ||
      (!settings.antiLinkEnabled &&
        !settings.antiSpamEnabled &&
        !settings.antiBotEnabled &&
        !settings.antiStatusEnabled)
    ) {
      return;
    }

    const senderCandidates = this.collectMsgSenderCandidateJids(msg);
    const keyExtra = msg.key as WAMessageKey & {
      participantAlt?: string;
      participantPn?: string;
      senderPn?: string;
    };
    const senderJid =
      keyExtra.participant ||
      keyExtra.participantPn ||
      keyExtra.senderPn ||
      keyExtra.participantAlt ||
      senderCandidates[0] ||
      '';
    if (!senderJid) return;
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    if (
      isFromConnectedAccount({
        fromMe: msg.key?.fromMe,
        participant: senderJid,
        ownerDmJid: ownerDm,
        ownerLidJid: ownerLid,
      })
    ) {
      return;
    }

    // Single fresh live role lookup (force-refresh once on transient miss/unadmin) — bot must be admin AND sender must NOT be admin
    const botJids = Array.from(this.collectOwnerIdentityJids(sock));
    let roles = await resolveLiveGroupRoles({
      fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid),
      senderJids: senderCandidates,
      botJids,
    });
    if (!roles.metadataOk || !roles.botIsAdmin) {
      roles = await resolveLiveGroupRoles({
        fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid, { forceRefresh: true }),
        senderJids: senderCandidates,
        botJids,
      });
    }
    if (!roles.metadataOk) return;
    if (!roles.botIsAdmin) return;
    if (roles.senderIsAdmin) return;

    const groupName = this.groupNames.get(groupJid) || groupJid;
    const policy =
      this.groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;
    const normalizedSender = normalizeOwnerDmJid(senderJid) || senderJid;
    const modLockKey = `${groupJid}::${normalizedSender}`;

    const runLiveModeration = async (): Promise<void> => {
      if (msgId && this.moderatedEventIds.has(msgId)) return;

      // Prune expired burst-removal markers
      const pruneNowMs = Date.now();
      for (const [k, ts] of this.recentlyRemovedInBurst.entries()) {
        if (pruneNowMs - ts > 30_000) this.recentlyRemovedInBurst.delete(k);
      }

      let violation: 'antilink' | 'antispam' | 'antibot' | 'antistatus' | null = null;
      let shouldWarn = true;
      let shouldRemoveForContinuedSpam = false;
      let reason = '';
      let spamKeysToDelete: WAMessage['key'][] = [];

      if (settings.antiStatusEnabled && hasGroupStatusMention(msg.message)) {
        violation = 'antistatus';
        reason = 'Group status mention removed';
      }
      if (!violation && settings.antiLinkEnabled) {
        const badLink = detectDisallowedLink(text, settings.allowedDomains);
        if (badLink) {
          violation = 'antilink';
          // Privacy rule: never copy the deleted URL into logs or notifications
          reason = 'Prohibited link removed';
        }
      }
      if (!violation && settings.antiBotEnabled) {
        const quotedCtx = extractQuotedContext(msg.message);
        const quotedText = extractMessageText(quotedCtx.quotedMessage);
        const botReason = getRogueBotReason({
          messageId: msg.key?.id,
          isFromMe: Boolean(msg.key?.fromMe),
          text,
          quotedText,
        });
        if (botReason) {
          violation = 'antibot';
          reason =
            botReason === 'bot_command'
              ? 'Bot command message removed'
              : botReason === 'quoted_bot_command'
              ? 'Reply quoting a bot command removed'
              : botReason === 'bot_behavior'
              ? 'Bot-like automated message removed'
              : 'Automated bot message removed';
        }
      }

      const eventTsMs =
        msgTsMs !== null ? Math.min(msgTsMs, nowWallMs + 2_000) : nowWallMs;

      // Collect offline violations cleanly WITHOUT auto-deleting or auto-kicking — ask connected admins first!
      if (isOfflineMode) {
        await hydrateOfflineGroupReviewFromMongo(groupJid);
        if (!violation && settings.antiSpamEnabled) {
          const evalOfflineSpam = this.offlineSpamTracker.recordAndEvaluate({
            groupJid,
            memberJid: normalizedSender,
            messageId: msgId || `${eventTsMs}`,
            messageKey: msg.key,
            text,
            nowMs: eventTsMs,
            policy,
          });
          if (evalOfflineSpam.isSpam) {
            violation = 'antispam';
            reason =
              evalOfflineSpam.reason === 'repeat'
                ? 'Repeated spam messages while offline'
                : 'Rapid message burst while offline';
            for (const tracked of evalOfflineSpam.messagesToDelete) {
              recordOfflineGroupViolation(groupJid, {
                id: tracked.id,
                messageKey: tracked.key,
                senderJid: normalizedSender,
                rawSenderJid: senderJid,
                kind: 'antispam',
                timestampMs: tracked.timestampMs,
                reason,
              });
            }
            this.scheduleOfflineReviewPrompt(sock, groupJid);
            return;
          }
        }
        if (violation) {
          recordOfflineGroupViolation(groupJid, {
            id: msgId || `${eventTsMs}_${normalizedSender}`,
            messageKey: msg.key,
            senderJid: normalizedSender,
            rawSenderJid: senderJid,
            kind: violation,
            timestampMs: eventTsMs,
            reason,
          });
          this.scheduleOfflineReviewPrompt(sock, groupJid);
        }
        return;
      }

      // Grace period after reconnect so WhatsApp offline burst flushes route to offline review instead of auto-kicking!
      const inReconnectSettleWindow =
        this.sessionListeningSinceMs > 0 &&
        nowWallMs - this.sessionListeningSinceMs < 20_000;
      if (!violation && settings.antiSpamEnabled) {
        if (inReconnectSettleWindow) {
          const evalSettleSpam = this.offlineSpamTracker.recordAndEvaluate({
            groupJid,
            memberJid: normalizedSender,
            messageId: msgId || `${eventTsMs}`,
            messageKey: msg.key,
            text,
            nowMs: eventTsMs,
            policy,
          });
          if (evalSettleSpam.isSpam) {
            reason =
              evalSettleSpam.reason === 'repeat'
                ? 'Repeated spam messages during reconnect'
                : 'Rapid message burst during reconnect';
            for (const tracked of evalSettleSpam.messagesToDelete) {
              recordOfflineGroupViolation(groupJid, {
                id: tracked.id,
                messageKey: tracked.key,
                senderJid: normalizedSender,
                rawSenderJid: senderJid,
                kind: 'antispam',
                timestampMs: tracked.timestampMs,
                reason,
              });
            }
            this.scheduleOfflineReviewPrompt(sock, groupJid);
          }
          return;
        }
        const preKey = msgId ? `${groupJid}::${msgId}` : '';
        const preEval = preKey ? this.preEvaluatedSpam.get(preKey) : undefined;
        if (preEval && preKey) {
          this.preEvaluatedSpam.delete(preKey);
        }
        const evalSpam =
          preEval ??
          this.spamIncidentTracker.recordAndEvaluate({
            groupJid,
            memberJid: normalizedSender,
            messageId: msgId || `${eventTsMs}`,
            messageKey: msg.key,
            text,
            nowMs: eventTsMs,
            policy,
          });
        if (evalSpam.isSpam) {
          violation = 'antispam';
          shouldWarn = evalSpam.shouldWarn;
          shouldRemoveForContinuedSpam = evalSpam.shouldRemoveImmediately;
          reason =
            evalSpam.reason === 'repeat'
              ? 'Repeated spam messages removed'
              : evalSpam.reason === 'burst'
              ? 'Rapid message burst removed'
              : 'Continued spamming while messages were being deleted';
          spamKeysToDelete = evalSpam.messagesToDelete.map((m) => m.key as WAMessage['key']);
        }
      }

      if (!violation) return;

      // Keep Anti-Spam tracker aware when a member floods bot-command/link messages too
      if (violation !== 'antispam' && settings.antiSpamEnabled) {
        this.spamIncidentTracker.recordAndEvaluate({
          groupJid,
          memberJid: normalizedSender,
          messageId: msgId || `${eventTsMs}_${crypto.randomBytes(2).toString('hex')}`,
          messageKey: msg.key,
          text,
          nowMs: eventTsMs,
          policy,
        });
      }

      // Randomly elect ONLY ONE PHANTOM admin in this group to delete, warn, or remove
      const eventKey =
        msgId ||
        `${normalizedSender}:${violation}:${eventTsMs}:${crypto.randomBytes(3).toString('hex')}`;
      const elected = await claimRandomGroupAction({
        groupJid,
        kind: 'moderate',
        eventKey,
        ownerUid: this.ownerUid,
      });
      if (!elected) return;

      if (msgId) {
        this.moderatedEventIds.add(msgId);
        if (this.moderatedEventIds.size > 1500) {
          const oldest = this.moderatedEventIds.values().next().value;
          if (oldest) this.moderatedEventIds.delete(oldest);
        }
      }

      // Delete offending message (and associated spam messages when Anti-Spam triggers)
      // using retry + LID/PN participant fallback so the last message in a burst is never missed.
      let deleteFailed = false;
      if (violation === 'antispam' && spamKeysToDelete.length > 0) {
        this.spamIncidentTracker.setCleanupInProgress(groupJid, normalizedSender, true);
        try {
          for (const k of spamKeysToDelete) {
            const delRes = await this.deleteGroupMessageWithFallback(sock, k, senderCandidates);
            if (!delRes.ok) deleteFailed = true;
          }
        } finally {
          this.spamIncidentTracker.setCleanupInProgress(groupJid, normalizedSender, false);
        }
      } else {
        const delRes = await this.deleteGroupMessageWithFallback(sock, msg.key, senderCandidates);
        if (!delRes.ok) deleteFailed = true;
      }
      if (deleteFailed) {
        this.pushGroupSecurityLog({
          groupJid,
          groupName,
          actorJid: senderJid,
          action: violation,
          detail: `${reason} · message deletion failed (insufficient WhatsApp admin permission)`,
        });
      }

      // If this sender was JUST removed earlier in the same rapid burst, finish deleting their
      // remaining queued messages cleanly without resurrecting a phantom 1/limit warning.
      const removedAtMs = this.recentlyRemovedInBurst.get(modLockKey);
      if (removedAtMs && Date.now() - removedAtMs <= 30_000) {
        return;
      }

      const tag = `@${senderJid.split('@')[0]}`;

      // Way #3 removal: if the member keeps spamming while the bot is deleting their spam, remove immediately
      if (!shouldWarn) {
        if (!shouldRemoveForContinuedSpam) {
          return;
        }
        const existingWarns =
          this.groupSecurityConfig.warnings[groupJid]?.[normalizedSender] || 0;
        const remRes = await this.verifiedGroupParticipantsUpdate(
          sock,
          groupJid,
          [senderJid],
          'remove'
        );
        let removeOutcome: WarningHistoryEntry['outcome'] = 'limit_reached_no_perm';
        if (remRes.succeeded.length > 0) {
          removeOutcome = 'removed';
          this.recentlyRemovedInBurst.set(modLockKey, Date.now());
          await this.clearGroupWarnings(groupJid, senderJid, { skipUnmuteReAdd: true });
        }
        await sock.sendMessage(groupJid, {
          text: buildModerationNotice({
            source: 'antispam',
            memberTag: tag,
            count: existingWarns,
            maxWarnings: settings.warnLimit,
            outcome: removeOutcome,
            removedForContinuedSpam: removeOutcome === 'removed',
          }),
          mentions: [senderJid],
        });
        this.pushGroupSecurityLog({
          groupJid,
          groupName,
          actorJid: senderJid,
          action: 'antispam',
          detail: `${reason} · ${
            removeOutcome === 'removed' ? 'removed immediately' : 'removal failed (no perm)'
          }`,
        });
        return;
      }

      const { count, limit } = await this.incrementMemberWarning(groupJid, senderJid, {
        source: violation,
        reason,
        actorJid: ownerDm || 'system',
        actorLabel: violation.toUpperCase(),
      });

      // Way #1 & #2 removal: shared warning count reached the group's max warning limit
      let outcome: WarningHistoryEntry['outcome'] = 'warned';
      if (count >= limit) {
        const remRes = await this.verifiedGroupParticipantsUpdate(
          sock,
          groupJid,
          [senderJid],
          'remove'
        );
        if (remRes.succeeded.length > 0) {
          outcome = 'removed';
          this.recentlyRemovedInBurst.set(modLockKey, Date.now());
          await this.clearGroupWarnings(groupJid, senderJid, { skipUnmuteReAdd: true });
        } else {
          outcome = 'limit_reached_no_perm';
        }
      }

      // CRITICAL PRIVACY RULE (Part 9): never reproduce deleted content in notifications
      await sock.sendMessage(groupJid, {
        text: buildModerationNotice({
          source: violation,
          memberTag: tag,
          count,
          maxWarnings: limit,
          outcome,
        }),
        mentions: [senderJid],
      });

      this.pushGroupSecurityLog({
        groupJid,
        groupName,
        actorJid: senderJid,
        action: violation,
        detail: `${reason} · ${
          outcome === 'removed'
            ? `removed (${count}/${limit})`
            : `warned (${count}/${limit})`
        }`,
      });
    };

    await this.runSerializedModeration(modLockKey, runLiveModeration);
  }

  private async handleExtendedCommand(
    sock: WASocket,
    msg: WAMessage,
    cmd: ParsedUtilityCommand
  ): Promise<void> {
    const chatJid = msg.key?.remoteJid || '';
    if (!chatJid) return;
    const isGroup = chatJid.endsWith('@g.us');
    const ownerDmJid = normalizeOwnerDmJid(sock.user?.id);
    const ownerLidJid = normalizeOwnerDmJid(
      (sock.user as { lid?: string } | undefined)?.lid
    );
    const fromOwner = this.isOwnerCommand(msg);
    if (!fromOwner) return;
    const actorJid = ownerDmJid || ownerLidJid || chatJid;
    const ownerJid = actorJid;
    const groupName = isGroup ? this.groupNames.get(chatJid) || chatJid : chatJid;

    // Fresh live WhatsApp group role lookup BEFORE any action, DB write, warning, or deletion
    let roles: LiveGroupRoleSnapshot = {
      metadataOk: !isGroup,
      senderIsAdmin: !isGroup,
      senderIsSuperAdmin: !isGroup,
      botIsAdmin: !isGroup,
      botIsSuperAdmin: !isGroup,
    };
    if (isGroup) {
      const ownerJids = Array.from(this.collectOwnerIdentityJids(sock));
      const needsFreshRoles =
        cmd.kind === 'kick' ||
        cmd.kind === 'add' ||
        cmd.kind === 'promote' ||
        cmd.kind === 'demote' ||
        cmd.kind === 'lock' ||
        cmd.kind === 'unlock' ||
        cmd.kind === 'pin' ||
        cmd.kind === 'del' ||
        cmd.kind === 'mute' ||
        cmd.kind === 'unmute' ||
        cmd.kind === 'muted' ||
        cmd.kind === 'warn' ||
        cmd.kind === 'warns' ||
        cmd.kind === 'clearwarns' ||
        cmd.kind === 'resetwarns' ||
        cmd.kind === 'warnlimit' ||
        cmd.kind === 'toggle_security';
      roles = await resolveLiveGroupRoles({
        fetchMetadata: () =>
          this.getCachedGroupMetadata(sock, chatJid, { forceRefresh: needsFreshRoles }),
        senderJids: ownerJids,
        botJids: ownerJids,
      });
    }

    const notifyOwnerDm = async (text: string) => {
      const dmTarget = ownerDmJid || ownerLidJid;
      if (!dmTarget) return;
      const body = isGroup ? `${text}\n\n_Group: ${groupName}_` : text;
      await sock.sendMessage(dmTarget, { text: body }).catch(() => undefined);
    };

    const editReply = (text: string, mentions?: string[]) =>
      this.editCommandReply(sock, chatJid, msg.key, text, {
        mentions,
        trackMenuSent: true,
      });

    // Strict authoritative server-side permission gate (runs BEFORE everything else).
    // In group chats, send permission errors privately to the owner's own DM so the bot stays strictly private.
    const perm = evaluateGroupCommandPermission({ cmd, isGroup, roles });
    if (!perm.allowed) {
      if (isGroup) {
        await notifyOwnerDm(perm.message);
      } else {
        await editReply(perm.message).catch(() => undefined);
      }
      return;
    }

    // NEVER delete command trigger messages — always edit in place in plain text!
    const triggerDeleted = false;

    try {
      switch (cmd.kind) {
        case 'ping': {
          const t0 = Date.now();
          if (msg.key?.fromMe) {
            await editReply('🏓 Checking latency...');
          }
          const latencyMs = Date.now() - t0;
          const activeMods = [
            this.statusAutomationConfig.autoViewEnabled,
            this.antiDeleteConfig.directChatsEnabled,
            this.antiEditConfig.directChatsEnabled,
            this.autoReplyConfig.enabled,
            this.groupGreetingsConfig.masterEnabled,
            this.offlineBackupConfig.enabled,
          ].filter(Boolean).length;
          const summary = [
            `⚡ *${PHANTOM_BRAND.productName} Status*`,
            `• Latency: *${latencyMs} ms*`,
            `• Socket: *${this.isSocketLive() ? 'Live' : 'Reconnecting'}*`,
            `• Groups synced: *${this.groups.length}*`,
            `• Active modules: *${activeMods}/6*`,
            `• Scheduled statuses: *${this.scheduledStatuses.filter((s) => s.status === 'pending').length}*`,
            `• Backup: _${this.offlineBackupConfig.lastSummary || '24h ready'}_`,
          ].join('\n');
          await editReply(summary);
          break;
        }

        case 'uptime': {
          const serverMs = Math.floor(process.uptime() * 1000);
          const linkedMs = this.lastConnectedAt
            ? Math.max(0, Date.now() - Date.parse(this.lastConnectedAt))
            : 0;
          await editReply(
            `⏱️ *${PHANTOM_BRAND.productName} Uptime*\n• Account linked: *${linkedMs ? formatDurationMs(linkedMs) : 'Connecting'}*\n• Server uptime: *${formatDurationMs(serverMs)}*\n• Saved backups: *${this.savedSessions.length}*`
          );
          break;
        }

        case 'owner': {
          const siteUrl = resolvePhantomPublicUrl();
          const [liveLicense, bankInfo] = await Promise.all([
            this.getLiveUserLicenseSnapshot(),
            getBankPaymentDetails().catch(() => null),
          ]);
          const cardText = buildOwnerCardText({
            ownerName: this.licenseConfig.ownerName,
            ownerContact:
              bankInfo?.details.whatsappSupportNumber || this.licenseConfig.ownerContact,
            ownerWebsite: this.licenseConfig.ownerWebsite || siteUrl,
            planName: liveLicense.isAdmin ? 'Admin Unlimited' : liveLicense.planName,
            isCloudBacked: liveLicense.source === 'firestore',
            siteUrl,
          });
          await editReply(cardText);
          break;
        }

        case 'signature': {
          const siteUrl = resolvePhantomPublicUrl();
          const liveLicense = await this.getLiveUserLicenseSnapshot();
          const cardText = buildSignatureCardText({
            ownerName: this.licenseConfig.ownerName,
            planName: liveLicense.planName,
            isAdmin: liveLicense.isAdmin,
            siteUrl,
          });
          await editReply(cardText);
          break;
        }

        case 'share': {
          const siteUrl = resolvePhantomPublicUrl();
          const shareText = buildShareCardText(siteUrl);
          await editReply(shareText);
          break;
        }

        case 'plans': {
          const siteUrl = resolvePhantomPublicUrl();
          const [plansResult, bankInfo] = await Promise.all([
            getPlans(false).catch(() => ({
              plans: [],
              source: 'base_templates' as const,
              adminConfigured: false,
            })),
            getBankPaymentDetails().catch(() => null),
          ]);
          const cardText = buildPlansCardText({
            plans: plansResult.plans,
            source: plansResult.source,
            supportContact:
              bankInfo?.details.whatsappSupportNumber || this.licenseConfig.ownerContact,
            instructions: bankInfo?.details.instructions || this.licenseConfig.paymentNote,
            siteUrl,
          });
          await editReply(cardText);
          break;
        }

        case 'expire': {
          const liveLicense = await this.getLiveUserLicenseSnapshot();
          const cardText = buildExpireCardText({
            ...liveLicense,
            nowMs: Date.now(),
          });
          await editReply(cardText);
          break;
        }

        case 'ai': {
          const quotedCtx = extractQuotedContext(msg.message);
          const quotedText = quotedCtx.quotedMessage
            ? extractMessageText(quotedCtx.quotedMessage as proto.IMessage)
            : null;
          let imageBase64: string | null = null;
          let imageMimeType: string | null = null;

          if (quotedCtx.stanzaId && quotedCtx.quotedMessage) {
            const unwrappedQ = unwrapContainer(quotedCtx.quotedMessage as Record<string, unknown>);
            if (unwrappedQ?.imageMessage) {
              const stored = this.getStoredMessage(chatJid, quotedCtx.stanzaId) ?? {
                key: { remoteJid: chatJid, id: quotedCtx.stanzaId },
                message: quotedCtx.quotedMessage as proto.IMessage,
              };
              try {
                const buf = (await downloadMediaMessage(
                  stored,
                  'buffer',
                  {},
                  { logger, reuploadRequest: sock.updateMediaMessage }
                )) as Buffer;
                imageBase64 = buf.toString('base64');
                imageMimeType =
                  (unwrappedQ.imageMessage as { mimetype?: string }).mimetype || 'image/jpeg';
              } catch {
                // Continue with text-only if image download fails
              }
            }
          }

          if (!cmd.prompt && !quotedText && !imageBase64) {
            await editReply(
              '💡 Usage: *.ai <your question>* (or reply to a text/image with *.ai*)'
            );
            return;
          }

          const answer = await runAiAssistant({
            prompt: cmd.prompt,
            quotedText,
            imageBase64,
            imageMimeType,
          });
          await editReply(answer);
          break;
        }

        case 'read': {
          const quotedCtx = extractQuotedContext(msg.message);
          if (!quotedCtx.stanzaId || !quotedCtx.quotedMessage) {
            await editReply('⚠️ Reply to an image or sticker with *.read* to extract its text.');
            return;
          }
          const stored = this.getStoredMessage(chatJid, quotedCtx.stanzaId) ?? {
            key: { remoteJid: chatJid, id: quotedCtx.stanzaId },
            message: quotedCtx.quotedMessage as proto.IMessage,
          };
          const unwrappedQ = unwrapContainer(
            (stored.message ?? quotedCtx.quotedMessage) as Record<string, unknown>
          );
          if (!unwrappedQ?.imageMessage && !unwrappedQ?.stickerMessage) {
            await editReply(
              '⚠️ *.read* works on replied images, view-once photos, or static stickers.'
            );
            return;
          }
          const buf = (await downloadMediaMessage(
            stored,
            'buffer',
            {},
            { logger, reuploadRequest: sock.updateMediaMessage }
          )) as Buffer;
          const mime =
            (unwrappedQ.imageMessage as { mimetype?: string } | undefined)?.mimetype ||
            (unwrappedQ.stickerMessage as { mimetype?: string } | undefined)?.mimetype ||
            'image/jpeg';
          const extracted = await runImageOcr({
            imageBase64: buf.toString('base64'),
            imageMimeType: mime,
          });
          await editReply(extracted);
          break;
        }

        case 'schedules': {
          const queue = this.scheduledStatuses.filter(
            (s) => s.status === 'awaiting_time' || s.status === 'pending'
          );
          if (queue.length === 0) {
            await editReply('📭 No scheduled statuses in queue.');
            return;
          }
          const lines = [
            `⏰ *Scheduled Status Queue (${queue.length})*`,
            ...queue.slice(0, 10).map((s, i) => {
              const label =
                s.status === 'awaiting_time'
                  ? 'Needs time on website'
                  : `in *${formatCountdown(s.scheduledFor)}*`;
              return `${i + 1}. *#${s.id}* · ${s.mediaType} · ${label}${
                s.captionPreview ? `\n   _${s.captionPreview.slice(0, 50)}_` : ''
              }`;
            }),
            '',
            '_Set or edit exact date & time on the website (max 7 days)._',
          ];
          await editReply(lines.join('\n'));
          break;
        }

        case 'cancel_schedule': {
          const target = cmd.target.replace(/^#/, '').trim();
          const match = this.scheduledStatuses.find(
            (s) =>
              (s.status === 'pending' || s.status === 'awaiting_time') &&
              (s.id === target || !target)
          );
          if (!match) {
            await editReply('⚠️ No matching queued status schedule found.');
            return;
          }
          await this.cancelScheduledStatus(match.id);
          await editReply(`🗑️ Cancelled scheduled status *#${match.id}*.`);
          break;
        }

        case 'link': {
          if (!isGroup) {
            await editReply('Groups only.');
            return;
          }
          let meta;
          let code: string | undefined;
          try {
            meta = await this.getCachedGroupMetadata(sock, chatJid);
            code = await sock.groupInviteCode(chatJid);
          } catch {
            await editReply(
              '⚠️ WhatsApp blocked fetching the invite link — admin permission may be required in this group.'
            );
            return;
          }
          if (!code) {
            await editReply('⚠️ Invite link is unavailable for this group.');
            return;
          }
          const caption = [
            `🔗 *${meta.subject}*`,
            `• Members: *${meta.participants.length}*`,
            `• Invite: https://chat.whatsapp.com/${code}`,
          ].join('\n');
          await editReply(caption);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid,
            action: 'link',
            detail: 'Fetched group invite link',
          });
          break;
        }

        case 'groupinfo': {
          if (!isGroup) {
            await editReply('Groups only.');
            return;
          }
          const grpReportKey = `groupinfo:${chatJid}:${cmd.full ? 'full' : 'card'}`;
          const grpCooldownUntil = this.extReportCooldownUntil.get(grpReportKey) || 0;
          if (this.extReportInFlight.has(grpReportKey) || Date.now() < grpCooldownUntil) {
            return;
          }
          this.extReportInFlight.add(grpReportKey);
          try {
            await this.sendGroupInfoReport({
              sock,
              msg,
              chatJid,
              targetGroupJid: chatJid,
              isFullReport: Boolean(cmd.full),
              showPhantomStatus: roles.senderIsAdmin,
              includeInviteLink: false,
              skipCrossChatMentions: false,
              editReply,
            });
            this.extReportCooldownUntil.set(grpReportKey, Date.now() + 8_000);
          } finally {
            this.extReportInFlight.delete(grpReportKey);
          }
          break;
        }

        case 'profile': {
          const targets = this.extractTargetParticipants(msg);
          const target = targets[0] || ownerJid;
          const profReportKey = `profile:${chatJid}:${target}:${cmd.full ? 'full' : 'card'}`;
          const profCooldownUntil = this.extReportCooldownUntil.get(profReportKey) || 0;
          if (this.extReportInFlight.has(profReportKey) || Date.now() < profCooldownUntil) {
            return;
          }
          this.extReportInFlight.add(profReportKey);
          try {
          const isSelf = targets.length === 0;
          const expandedTargetSet = new Set(this.expandJidsWithLidMap([target]));
          if (isSelf) {
            for (const id of this.collectOwnerIdentityJids(sock)) {
              expandedTargetSet.add(id);
            }
          }

          let groupMeta: GroupMetadata | null = null;
          let roleText: string | null = isGroup ? 'Member' : null;
          let resolvedPnJid: string | null = null;

          // Resolve real phone number JID from group metadata (force-refreshed) & lidToPn map
          if (isGroup) {
            try {
              groupMeta = await this.getCachedGroupMetadata(sock, chatJid, { forceRefresh: true });
              const found = groupMeta.participants.find((p) => {
                const pnRaw = (p as { phoneNumber?: string }).phoneNumber;
                return (
                  expandedTargetSet.has(p.id) ||
                  (pnRaw ? expandedTargetSet.has(pnRaw) : false) ||
                  (normalizeOwnerDmJid(p.id) ? expandedTargetSet.has(normalizeOwnerDmJid(p.id)!) : false)
                );
              });
              if (found) {
                roleText =
                  found.admin === 'superadmin'
                    ? 'Group Owner'
                    : found.admin === 'admin'
                    ? 'Group Admin'
                    : 'Member';
                const pnField = (found as { phoneNumber?: string }).phoneNumber;
                if (pnField && pnField.endsWith('@s.whatsapp.net')) {
                  resolvedPnJid = normalizeOwnerDmJid(pnField) || pnField;
                } else if (found.id.endsWith('@s.whatsapp.net')) {
                  resolvedPnJid = normalizeOwnerDmJid(found.id) || found.id;
                }
                expandedTargetSet.add(found.id);
                if (pnField) expandedTargetSet.add(pnField);
              }
            } catch {
              roleText = 'Member';
            }
          }

          if (!resolvedPnJid) {
            for (const cand of expandedTargetSet) {
              if (cand.endsWith('@s.whatsapp.net')) {
                resolvedPnJid = normalizeOwnerDmJid(cand) || cand;
                break;
              }
              const mapped = this.lidToPn.get(cand);
              if (mapped && mapped.endsWith('@s.whatsapp.net')) {
                resolvedPnJid = normalizeOwnerDmJid(mapped) || mapped;
                break;
              }
            }
          }
          if (!resolvedPnJid && isSelf) {
            const selfPn =
              normalizeOwnerDmJid(sock.user?.id) ||
              normalizeOwnerDmJid(this.connectedUser?.jid);
            if (selfPn && selfPn.endsWith('@s.whatsapp.net')) {
              resolvedPnJid = selfPn;
            }
          }

          const normTarget = resolvedPnJid || normalizeOwnerDmJid(target) || target;
          const pnDigits = resolvedPnJid ? resolvedPnJid.split('@')[0].split(':')[0] : '';
          const phoneReadable =
            pnDigits && /^\d{7,15}$/.test(pnDigits) ? `+${pnDigits}` : 'Hidden (Privacy ID)';
          const country = pnDigits ? resolveCountryFromPhone(pnDigits) : null;
          const carrier = pnDigits ? resolveCarrierFromPhone(pnDigits) : null;

          const contact = this.lookupContactForSender(target, resolvedPnJid || normTarget);
          const savedName = contact?.name?.trim() || null;
          const pushName = isSelf
            ? sock.user?.name?.trim() || contact?.notify?.trim() || null
            : contact?.notify?.trim() || null;
          const displayName =
            pushName ||
            savedName ||
            (isSelf
              ? phoneReadable
              : this.resolveGreetingDisplayName(resolvedPnJid || target));

          // Fetch live picture, bio, and business profile in parallel (zero cache!)
          const picCandidates = Array.from(
            new Set([resolvedPnJid, target, ...expandedTargetSet].filter(Boolean) as string[])
          );
          const bizTarget = resolvedPnJid || target;

          const [liveUserPic, statusRes, bizRes] = await Promise.all([
            this.fetchLivePictureBuffer(sock, picCandidates),
            sock.fetchStatus(bizTarget).catch(() => null),
            typeof (sock as { getBusinessProfile?: (j: string) => Promise<unknown> }).getBusinessProfile ===
            'function'
              ? (sock as { getBusinessProfile: (j: string) => Promise<unknown> })
                  .getBusinessProfile(bizTarget)
                  .catch(() => null)
              : Promise.resolve(null),
          ]);

          let bio = 'Unavailable';
          let bioSetAt: string | null = null;
          if (statusRes) {
            const first = Array.isArray(statusRes) ? statusRes[0] : statusRes;
            if (first && typeof first === 'object' && 'status' in first) {
              const sObj = (first as { status?: { status?: string; setAt?: string | Date } }).status;
              bio = String(sObj?.status || '—');
              if (sObj?.setAt) {
                const d = new Date(sObj.setAt);
                if (!Number.isNaN(d.getTime())) bioSetAt = d.toLocaleDateString();
              }
            }
          }

          const bizObj =
            bizRes && typeof bizRes === 'object'
              ? (bizRes as {
                  description?: string;
                  category?: string;
                  website?: string[];
                  email?: string;
                  address?: string;
                })
              : null;
          const isBusiness = Boolean(
            bizObj &&
              (bizObj.category || bizObj.description || bizObj.email || bizObj.address || (Array.isArray(bizObj.website) && bizObj.website.length > 0))
          );

          // Mutual groups count across ALL participating groups (no 300-entry cache cap)
          let mutualGroupsCount: number | null = null;
          const mutualGroups: MutualGroupSummary[] = [];
          const candidateDigits = new Set(
            Array.from(expandedTargetSet)
              .map((j) => j.split('@')[0].split(':')[0])
              .filter(Boolean)
          );
          const allGroupsMap = await this.fetchAllGroupsForLookup(sock, { maxAgeMs: 60_000 });
          let seenGroups = 0;
          let matchedGroups = 0;
          for (const gMeta of allGroupsMap.values()) {
            seenGroups += 1;
            const matchPart = gMeta.participants.find((p) => {
              const pPn = (p as { phoneNumber?: string }).phoneNumber;
              const pLid = (p as { lid?: string }).lid;
              return (
                expandedTargetSet.has(p.id) ||
                (pPn ? expandedTargetSet.has(pPn) : false) ||
                (pLid ? expandedTargetSet.has(pLid) : false) ||
                candidateDigits.has(p.id.split('@')[0].split(':')[0]) ||
                (pPn ? candidateDigits.has(pPn.split('@')[0].split(':')[0]) : false)
              );
            });
            if (matchPart) {
              matchedGroups += 1;
              const role: MutualGroupSummary['role'] =
                matchPart.admin === 'superadmin'
                  ? 'Owner'
                  : matchPart.admin === 'admin'
                  ? 'Admin'
                  : 'Member';
              if (gMeta.subject?.trim()) {
                mutualGroups.push({ subject: gMeta.subject.trim(), role });
              }
            }
          }
          mutualGroups.sort((a, b) => a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' }));
          if (seenGroups > 0) mutualGroupsCount = matchedGroups;

          const isFormerAdminHere = isGroup
            ? (this.formerAdminsByGroup.get(chatJid) || []).some((entry) =>
                candidateDigits.has(entry.jid.split('@')[0].split(':')[0])
              )
            : false;

          // Collect real recent activity for this user from in-memory msgStore (zero network cost)
          const userMsgEntries: Array<{ ts: number; msg: WAMessage }> = [];
          for (const stored of this.msgStore.values()) {
            if (!stored?.message) continue;
            const rJid = stored.key?.remoteJid || '';
            const matchesCurrentChat = rJid === chatJid;
            const matchesDm =
              !rJid.endsWith('@g.us') &&
              candidateDigits.has(rJid.split('@')[0].split(':')[0]);
            if (!matchesCurrentChat && !matchesDm) continue;

            const senderJid = isGroup
              ? stored.key?.participant || (stored.key?.fromMe && isSelf ? resolvedPnJid || target : '')
              : stored.key?.fromMe
              ? isSelf
                ? resolvedPnJid || target
                : ''
              : rJid;
            if (!senderJid) continue;
            const senderDigits = senderJid.split('@')[0].split(':')[0];
            if (!candidateDigits.has(senderDigits) && !expandedTargetSet.has(senderJid)) continue;

            const rawTs = stored.messageTimestamp;
            const tsNum =
              typeof rawTs === 'number'
                ? rawTs
                : rawTs && typeof rawTs === 'object' && 'toNumber' in rawTs
                ? (rawTs as { toNumber: () => number }).toNumber()
                : Number(rawTs || 0);
            userMsgEntries.push({ ts: Number.isFinite(tsNum) ? tsNum : 0, msg: stored });
          }
          userMsgEntries.sort((a, b) => b.ts - a.ts);

          let uTotal = 0;
          let uText = 0;
          let uSticker = 0;
          let uMedia = 0;
          let uVoice = 0;
          let uDoc = 0;
          let uLink = 0;
          let uPins = 0;
          const uTimestamps: number[] = [];
          const userSnippets: string[] = [];
          const sharedPinDetails: string[] = [];

          for (const entry of userMsgEntries.slice(0, 140)) {
            const inner = unwrapContainer(entry.msg.message as Record<string, unknown>) as
              | Record<string, unknown>
              | null;
            if (!inner) continue;
            const keys = Object.keys(inner).filter((k) => k !== 'messageContextInfo');
            if (keys.length === 0) continue;
            if (
              keys.every(
                (k) =>
                  k === 'protocolMessage' ||
                  k === 'reactionMessage' ||
                  k === 'senderKeyDistributionMessage'
              )
            ) {
              continue;
            }
            uTotal += 1;
            if (entry.ts > 0) uTimestamps.push(entry.ts);
            const text = extractMessageText(entry.msg.message).trim();
            if (inner.locationMessage || inner.liveLocationMessage) {
              uPins += 1;
              const locNode = (inner.locationMessage || inner.liveLocationMessage) as {
                name?: string | null;
                address?: string | null;
                caption?: string | null;
              };
              const pinParts = [
                typeof locNode.name === 'string' ? locNode.name.trim() : '',
                typeof locNode.address === 'string' ? locNode.address.trim() : '',
                typeof locNode.caption === 'string' ? locNode.caption.trim() : '',
              ].filter(Boolean);
              if (pinParts.length > 0 && sharedPinDetails.length < 6) {
                const pinText = pinParts.join(', ').replace(/\s+/g, ' ').slice(0, 90);
                if (!sharedPinDetails.includes(pinText)) sharedPinDetails.push(pinText);
              }
            } else if (inner.stickerMessage) {
              uSticker += 1;
            } else if (inner.imageMessage || inner.videoMessage || inner.ptvMessage) {
              uMedia += 1;
            } else if (inner.audioMessage) {
              uVoice += 1;
            } else if (inner.documentMessage || inner.documentWithCaptionMessage) {
              uDoc += 1;
            } else if (text) {
              uText += 1;
            }
            if (text && /https?:\/\/|chat\.whatsapp\.com|t\.me\//i.test(text)) {
              uLink += 1;
            }
            if (
              text &&
              !text.startsWith('.') &&
              text.length >= 4 &&
              userSnippets.length < 35
            ) {
              userSnippets.push(text.replace(/\s+/g, ' ').slice(0, 100));
            }
          }

          const activity = computeUserActivityStats({
            totalMessages: uTotal,
            textCount: uText,
            stickerCount: uSticker,
            mediaCount: uMedia,
            voiceCount: uVoice,
            docCount: uDoc,
            linkCount: uLink,
            locationPinCount: uPins,
            timestampsSec: uTimestamps,
          });
          const localTimeHint = getLocalTimeHintFromDialCode(country?.dialCode ?? null);
          const mutualGroupNames = mutualGroups.map((g) => g.subject);
          const locationEstimate = extractProfileLocationClues({
            businessAddress: bizObj?.address || null,
            bio,
            businessDescription: bizObj?.description || null,
            businessWebsite: Array.isArray(bizObj?.website) && bizObj.website[0] ? bizObj.website[0] : null,
            mutualGroupNames,
            chatSnippets: userSnippets,
            sharedPinDetails,
            locationPinCount: uPins,
            country,
          });
          const personaHint = inferUserPersonaHint({
            bio,
            businessCategory: bizObj?.category || null,
            businessDescription: bizObj?.description || null,
            mutualGroupNames,
            displayName,
            savedName,
          });
          const isFullProfile = Boolean(cmd.full);

          // Warnings & mute status (shown to admins inside groups)
          const groupWarnMap = isGroup ? this.groupSecurityConfig.warnings[chatJid] || {} : {};
          let warnCount = 0;
          for (const cand of expandedTargetSet) {
            const c = groupWarnMap[cand];
            if (typeof c === 'number' && c > warnCount) warnCount = c;
          }
          const warnLimit =
            (isGroup ? this.groupSecurityConfig.groups[chatJid]?.warnLimit : undefined) ??
            DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;

          let muteLabel: string | null = null;
          if (isGroup && roles.senderIsAdmin) {
            const muteMap = this.groupMutedMembers[chatJid] || {};
            const mKey = findMutedMemberKey(muteMap, Array.from(expandedTargetSet));
            const mRec = mKey ? muteMap[mKey] : null;
            if (mRec && !isMuteExpired(mRec, Date.now())) {
              const remMs = getMuteRemainingMs(mRec, Date.now());
              muteLabel =
                remMs === null
                  ? 'Muted (Permanent)'
                  : `Muted (${formatMuteRemainingMs(remMs)} left)`;
            } else {
              muteLabel = 'Not muted';
            }
          }

          // Full multimodal AI profile assessment (photo + name + country + bio + business + mutual groups + chats + honest region)
          const nameForAssessment =
            (pushName && pushName !== phoneReadable ? pushName : null) ||
            (savedName && savedName !== phoneReadable ? savedName : null) ||
            (displayName !== phoneReadable && displayName !== 'Member' ? displayName : null);
          const aiAssessment = await assessProfileGenderWithAi({
            imageBuffer: liveUserPic,
            name: nameForAssessment,
            savedName: savedName && savedName !== phoneReadable ? savedName : null,
            country: country?.name ?? null,
            dialCode: country?.dialCode ?? null,
            carrierName: carrier?.name ?? null,
            about: bio,
            businessCategory: bizObj?.category ?? null,
            businessDescription: bizObj?.description ?? null,
            businessAddress: bizObj?.address ?? null,
            businessWebsite: Array.isArray(bizObj?.website) && bizObj.website[0] ? bizObj.website[0] : null,
            mutualGroupNames,
            sharedPinDetails,
            chatSnippets: userSnippets,
            localLocationHint: locationEstimate.label,
            localLocationBasis: locationEstimate.basis,
            personaHint,
            activityStyle: activity.totalMessages > 0 ? activity.styleLabel : null,
            isFullReport: isFullProfile,
          });
          const assessment: ProfileAssessment = aiAssessment
            ? {
                source: 'ai',
                malePercent: aiAssessment.malePercent,
                femalePercent: aiAssessment.femalePercent,
                winner: aiAssessment.winner,
                confidence: aiAssessment.confidence,
                checkedSignals: aiAssessment.checkedSignals,
                photoMatch: aiAssessment.photoMatch,
                summary: aiAssessment.summary,
                personaHint: aiAssessment.personaHint || personaHint,
                likelyLocation: aiAssessment.likelyLocation || locationEstimate.label,
                locationConfidence: aiAssessment.locationConfidence || locationEstimate.confidence,
                locationBasis: aiAssessment.locationBasis || locationEstimate.basis,
                deepSummary: aiAssessment.deepSummary || aiAssessment.summary,
              }
            : buildLocalProfileAssessment({
                name: nameForAssessment,
                savedName: savedName && savedName !== phoneReadable ? savedName : null,
                country: country?.name ?? null,
                dialCode: country?.dialCode ?? null,
                about: bio,
                businessCategory: bizObj?.category ?? null,
                hasPhoto: Boolean(liveUserPic),
                locationEstimate,
                personaHint,
              });
          const avatarKind: AvatarGender | null = liveUserPic ? null : assessment.winner;

          const profileCardInput = {
            displayName,
            savedName,
            tag: `@${target.split('@')[0]}`,
            phoneReadable,
            country,
            carrier,
            localTimeHint,
            isBusiness,
            businessCategory: bizObj?.category || null,
            businessDescription: bizObj?.description || null,
            businessWebsite: Array.isArray(bizObj?.website) && bizObj.website[0] ? bizObj.website[0] : null,
            businessEmail: bizObj?.email || null,
            businessAddress: bizObj?.address || null,
            bio,
            bioSetAt,
            isGroup,
            roleText,
            isFormerAdminHere,
            showAdminModeration: isGroup && roles.senderIsAdmin,
            warnCount,
            warnLimit,
            muteLabel,
            mutualGroupsCount,
            mutualGroups,
            activity,
            locationEstimate,
            personaHint,
            usingFallbackAvatar: !liveUserPic,
            avatarKind,
            assessment,
          };
          const caption = formatProfileCard(profileCardInput);

          const photoBuf =
            liveUserPic ?? (await this.loadFallbackAvatarBuffer(avatarKind || 'neutral'));
          let quotedTarget: WAMessage = msg;
          let sentPhotoCard = false;
          if (photoBuf) {
            try {
              const sent = await sock.sendMessage(
                chatJid,
                { image: photoBuf, caption, mentions: [target] },
                { quoted: msg }
              );
              const sentId = sent?.key?.id;
              if (sentId) {
                this.menuSentIds.add(sentId);
                this.extCommandSentIds.add(sentId);
                if (this.menuSentIds.size > 1000) {
                  const oldest = this.menuSentIds.values().next().value;
                  if (oldest) this.menuSentIds.delete(oldest);
                }
                if (this.extCommandSentIds.size > 1500) {
                  const oldest = this.extCommandSentIds.values().next().value;
                  if (oldest) this.extCommandSentIds.delete(oldest);
                }
              }
              if (sent) quotedTarget = sent;
              sentPhotoCard = true;
            } catch {
              // Fall back to plain edit/text only if WhatsApp rejects image caption send
            }
          }
          if (!sentPhotoCard && !this.disposed && this.sock === sock && this.isSocketLive()) {
            await editReply(caption, [target]);
          }

          if (isFullProfile && !this.disposed && this.sock === sock && this.isSocketLive()) {
            const fullText = formatFullProfileReportMessage(profileCardInput);
            try {
              const sentFull = await sock.sendMessage(
                chatJid,
                { text: fullText },
                { quoted: quotedTarget }
              );
              const fullId = sentFull?.key?.id;
              if (fullId) {
                this.menuSentIds.add(fullId);
                this.extCommandSentIds.add(fullId);
                if (this.menuSentIds.size > 1000) {
                  const oldest = this.menuSentIds.values().next().value;
                  if (oldest) this.menuSentIds.delete(oldest);
                }
                if (this.extCommandSentIds.size > 1500) {
                  const oldest = this.extCommandSentIds.values().next().value;
                  if (oldest) this.extCommandSentIds.delete(oldest);
                }
              }
            } catch {
              if (!this.disposed && this.sock === sock && this.isSocketLive()) {
                await editReply(fullText);
              }
            }
          }
          this.extReportCooldownUntil.set(profReportKey, Date.now() + 8_000);
          } finally {
            this.extReportInFlight.delete(profReportKey);
          }
          break;
        }

        case 'profile_groups': {
          const target = this.extractProfileGroupTarget(msg, chatJid, isGroup, ownerJid);
          const ownerIds = this.collectOwnerIdentityJids(sock);
          const isSelf =
            target === ownerJid ||
            ownerIds.has(target) ||
            (normalizeOwnerDmJid(target) ? ownerIds.has(normalizeOwnerDmJid(target)!) : false);

          const batchReqKey = `profile_groups:${chatJid}:${target}`;
          const batchCooldownUntil = this.extReportCooldownUntil.get(batchReqKey) || 0;
          if (this.extReportInFlight.has(batchReqKey) || Date.now() < batchCooldownUntil) {
            return;
          }
          this.extReportInFlight.add(batchReqKey);
          try {
            const allGroupsMap = await this.fetchAllGroupsForLookup(sock, { forceRefresh: true });
            const expandedTargetSet = new Set(this.expandJidsWithLidMap([target]));
            if (isSelf) {
              for (const id of ownerIds) expandedTargetSet.add(id);
            }
            const candidateDigits = new Set(
              Array.from(expandedTargetSet)
                .map((j) => j.split('@')[0].split(':')[0])
                .filter(Boolean)
            );

            // Second-pass expand any newly discovered LID/PN links across all fetched groups
            for (const gMeta of allGroupsMap.values()) {
              for (const p of gMeta.participants || []) {
                const pPn = (p as { phoneNumber?: string }).phoneNumber;
                const pLid = (p as { lid?: string }).lid;
                const hit =
                  expandedTargetSet.has(p.id) ||
                  (pPn ? expandedTargetSet.has(pPn) : false) ||
                  (pLid ? expandedTargetSet.has(pLid) : false) ||
                  candidateDigits.has(p.id.split('@')[0].split(':')[0]) ||
                  (pPn ? candidateDigits.has(pPn.split('@')[0].split(':')[0]) : false);
                if (hit) {
                  expandedTargetSet.add(p.id);
                  if (pPn) {
                    expandedTargetSet.add(pPn);
                    candidateDigits.add(pPn.split('@')[0].split(':')[0]);
                  }
                  if (pLid) expandedTargetSet.add(pLid);
                }
              }
            }

            const matched: ProfileGroupEntry[] = [];
            for (const gMeta of allGroupsMap.values()) {
              const participants = Array.isArray(gMeta.participants) ? gMeta.participants : [];
              const matchPart = participants.find((p) => {
                const pPn = (p as { phoneNumber?: string }).phoneNumber;
                const pLid = (p as { lid?: string }).lid;
                return (
                  expandedTargetSet.has(p.id) ||
                  (pPn ? expandedTargetSet.has(pPn) : false) ||
                  (pLid ? expandedTargetSet.has(pLid) : false) ||
                  candidateDigits.has(p.id.split('@')[0].split(':')[0]) ||
                  (pPn ? candidateDigits.has(pPn.split('@')[0].split(':')[0]) : false)
                );
              });
              if (matchPart) {
                const role: MutualGroupSummary['role'] =
                  matchPart.admin === 'superadmin'
                    ? 'Owner'
                    : matchPart.admin === 'admin'
                    ? 'Admin'
                    : 'Member';
                matched.push({
                  groupJid: gMeta.id,
                  subject: gMeta.subject?.trim() || gMeta.id,
                  role,
                });
              }
            }

            const targetContact = this.lookupContactForSender(target, target);
            const targetDigits = target.split('@')[0].split(':')[0];
            const targetLabel = isSelf
              ? (sock.user?.name?.trim() || this.connectedUser?.name?.trim() || 'Your Groups')
              : (targetContact?.name?.trim() ||
                  targetContact?.notify?.trim() ||
                  (/^\d{7,15}$/.test(targetDigits) ? `+${targetDigits}` : 'User'));

            if (matched.length === 0) {
              await editReply(`No groups found for *${targetLabel}*.`);
              return;
            }

            const batches = buildProfileGroupBatches({ targetLabel, groups: matched });
            for (const batch of batches) {
              if (this.disposed || this.sock !== sock || !this.isSocketLive()) break;
              const sent = await sock.sendMessage(
                chatJid,
                { text: batch.text },
                { quoted: msg }
              );
              const sentId = sent?.key?.id;
              this.trackSentExtId(sentId);
              if (sentId) {
                this.recordProfileGroupBatch(sentId, {
                  chatJid,
                  targetJid: target,
                  targetLabel,
                  batchIndex: batch.batchIndex,
                  totalBatches: batch.totalBatches,
                  startNumber: batch.startNumber,
                  endNumber: batch.endNumber,
                  items: batch.items,
                });
              }
              if (batches.length > 1) {
                await new Promise((resolve) => setTimeout(resolve, 350));
              }
            }
            this.extReportCooldownUntil.set(batchReqKey, Date.now() + 6_000);
          } finally {
            this.extReportInFlight.delete(batchReqKey);
          }
          break;
        }

        case 'profile_group_item': {
          const quotedCtx = extractQuotedContext(msg.message);
          if (!quotedCtx.stanzaId) {
            await editReply(
              `Reply directly to a *.profile group* batch message with *.profile group ${cmd.index}*.`
            );
            return;
          }
          const batch = this.profileGroupBatches.get(quotedCtx.stanzaId);
          if (!batch) {
            await editReply(
              'That message is not an active *.profile group* batch. Run *.profile group* first, then reply to its batch.'
            );
            return;
          }
          const item = batch.items.find((entry) => entry.number === cmd.index);
          if (!item) {
            const range =
              batch.startNumber === batch.endNumber
                ? `${batch.startNumber}`
                : `${batch.startNumber}–${batch.endNumber}`;
            await editReply(
              `Group *#${cmd.index}* is not in this batch (this batch covers *${range}*). Reply to the batch that contains it.`
            );
            return;
          }

          const itemReqKey = `profile_group_item:${chatJid}:${item.groupJid}:${cmd.full ? 'full' : 'card'}`;
          const itemCooldownUntil = this.extReportCooldownUntil.get(itemReqKey) || 0;
          if (this.extReportInFlight.has(itemReqKey) || Date.now() < itemCooldownUntil) {
            return;
          }
          this.extReportInFlight.add(itemReqKey);
          try {
            const targetIsSameChat = item.groupJid === chatJid;
            let showPhantomStatus = targetIsSameChat && roles.senderIsAdmin;
            if (!targetIsSameChat) {
              const ownerIds = Array.from(this.collectOwnerIdentityJids(sock));
              const targetRoles = await resolveLiveGroupRoles({
                fetchMetadata: () =>
                  this.getCachedGroupMetadata(sock, item.groupJid, { forceRefresh: false }),
                senderJids: ownerIds,
                botJids: ownerIds,
              });
              showPhantomStatus = targetRoles.senderIsAdmin;
            }
            await this.sendGroupInfoReport({
              sock,
              msg,
              chatJid,
              targetGroupJid: item.groupJid,
              isFullReport: Boolean(cmd.full),
              showPhantomStatus,
              includeInviteLink: true,
              skipCrossChatMentions: !targetIsSameChat,
              editReply,
            });
            this.extReportCooldownUntil.set(itemReqKey, Date.now() + 6_000);
          } catch {
            await editReply(`Could not load full details for *${item.subject}*.`);
          } finally {
            this.extReportInFlight.delete(itemReqKey);
          }
          break;
        }

        case 'pin': {
          const quotedCtx = extractQuotedContext(msg.message);
          if (!quotedCtx.stanzaId) {
            await editReply(
              '⚠️ Reply to the message you want to pin with *.pin [24h|7d|30d]*.'
            );
            return;
          }
          const pinTime: 86400 | 604800 | 2592000 =
            cmd.durationSeconds === 86400
              ? 86400
              : cmd.durationSeconds === 2592000
              ? 2592000
              : 604800;
          const pinIsOwn =
            fromOwner &&
            (!quotedCtx.participant ||
              isFromConnectedAccount({
                fromMe: false,
                participant: quotedCtx.participant,
                ownerDmJid,
                ownerLidJid,
              }));
          await sock.sendMessage(chatJid, {
            pin: {
              remoteJid: chatJid,
              fromMe: pinIsOwn,
              id: quotedCtx.stanzaId,
              ...(isGroup && !pinIsOwn && quotedCtx.participant
                ? { participant: quotedCtx.participant }
                : {}),
            },
            type: 1,
            time: pinTime,
          });
          const label = pinTime === 86400 ? '24h' : pinTime === 2592000 ? '30d' : '7d';
          await editReply(`📌 Message pinned for *${label}*.`);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: ownerJid,
            action: 'pin',
            detail: `Pinned message (${label})`,
          });
          break;
        }

        case 'del': {
          const quotedCtx = extractQuotedContext(msg.message);
          const ownerJids = this.collectOwnerIdentityJids(sock);
          const ownerJidList = Array.from(ownerJids);
          if (quotedCtx.stanzaId && cmd.count === 1) {
            const quotedIsOwn =
              fromOwner &&
              (!quotedCtx.participant ||
                isFromConnectedAccount({
                  fromMe: false,
                  participant: quotedCtx.participant,
                  ownerDmJid,
                  ownerLidJid,
                }) ||
                this.expandJidsWithLidMap([quotedCtx.participant]).some((j) => ownerJids.has(j)));
            if (isGroup && !quotedIsOwn && !roles.botIsAdmin) {
              await editReply(
                '⚠️ Cannot delete another member’s message — PHANTOM needs WhatsApp group admin permission.'
              );
              this.pushGroupSecurityLog({
                groupJid: chatJid,
                groupName,
                actorJid,
                action: 'del',
                detail: 'Deletion blocked (bot is not group admin)',
              });
              return;
            }
            const delKey: WAMessageKey = {
              remoteJid: chatJid,
              fromMe: quotedIsOwn,
              id: quotedCtx.stanzaId,
              ...(isGroup && !quotedIsOwn && quotedCtx.participant
                ? { participant: quotedCtx.participant }
                : {}),
            };
            let delRes = await this.safeDeleteMessage(sock, delKey);
            if (!delRes.ok && isGroup && !quotedIsOwn && quotedCtx.participant) {
              const altParts = this.expandJidsWithLidMap([quotedCtx.participant]).filter(
                (j) => j !== quotedCtx.participant && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'))
              );
              for (const alt of altParts) {
                delRes = await this.safeDeleteMessage(sock, { ...delKey, participant: alt });
                if (delRes.ok) break;
              }
            }
            if (!delRes.ok) {
              await editReply(
                `⚠️ Could not delete message: ${delRes.error || 'insufficient WhatsApp permission.'}`
              );
              this.pushGroupSecurityLog({
                groupJid: chatJid,
                groupName,
                actorJid,
                action: 'del',
                detail: `Deletion failed: ${delRes.error || 'permission denied'}`,
              });
              return;
            }
            await editReply('✅ Message deleted.');
            return;
          }

          // Bulk .delete N / .del N (1–100): scan strictly from bottom upward (newest -> oldest).
          // When admin in a group: delete anyone's messages in a row EXCEPT other admins.
          // When NOT admin (or in a DM): delete only own messages from bottom upward.
          const isGroupAdminMode = isGroup && roles.metadataOk && roles.botIsAdmin;
          let participants: GroupMetadata['participants'] = [];
          if (isGroupAdminMode) {
            try {
              const meta = await this.getCachedGroupMetadata(sock, chatJid, { forceRefresh: true });
              participants = meta.participants || [];
            } catch {
              participants = [];
            }
          }

          const isEligibleCandidate = (m: WAMessage): boolean => {
            if (m.key?.remoteJid !== chatJid || !m.key?.id || m.key.id === msg.key?.id) return false;
            if (this.botDeletedIds.has(m.key.id)) return false;
            if (m.messageStubType) return false;
            const inner = m.message
              ? (unwrapContainer(m.message as Record<string, unknown>) as Record<string, unknown> | null)
              : null;
            if (inner?.protocolMessage || inner?.reactionMessage) return false;
            if (!isGroupAdminMode) {
              // Non-admin or DM: strictly own messages only
              const mIsOwn =
                Boolean(m.key.fromMe) ||
                this.collectMsgSenderCandidateJids(m).some((j) => ownerJids.has(j));
              return mIsOwn;
            }
            return true;
          };

          const isOtherAdminMessage = (m: WAMessage): boolean => {
            if (!isGroupAdminMode || m.key?.fromMe) return false;
            const senderCands = this.collectMsgSenderCandidateJids(m);
            if (senderCands.some((j) => ownerJids.has(j))) return false;
            return isJidAdminInParticipants(participants, senderCands).isAdmin;
          };

          const collectSortedChatMessages = (): WAMessage[] =>
            Array.from(this.msgStore.values())
              .filter(isEligibleCandidate)
              .sort((a, b) => Number(b.messageTimestamp || 0) - Number(a.messageTimestamp || 0));

          let candidates = collectSortedChatMessages();

          // Pull older messages from before bot connected via WhatsApp history sync when cache is short
          const sockWithHistory = sock as unknown as {
            fetchMessageHistory?: (
              count: number,
              oldestMsgKey: WAMessageKey,
              oldestMsgTimestamp: number
            ) => Promise<string>;
          };
          if (
            candidates.length < cmd.count &&
            typeof sockWithHistory.fetchMessageHistory === 'function'
          ) {
            await editReply(`⏳ Fetching older messages for *.delete ${cmd.count}*...`).catch(() => undefined);
            let lastStoreSize = -1;
            for (let page = 0; page < 3 && candidates.length < cmd.count; page += 1) {
              const allInChat = Array.from(this.msgStore.values())
                .filter((m) => m.key?.remoteJid === chatJid && m.key?.id)
                .sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0));
              const oldest = allInChat[0];
              if (!oldest?.key?.id) break;
              const oldestTsMs = this.parseMessageTimestampMs(oldest.messageTimestamp) ?? 0;
              if (oldestTsMs <= 0 || allInChat.length === lastStoreSize) break;
              lastStoreSize = allInChat.length;
              const batchSize = Math.min(50, Math.max(20, cmd.count - candidates.length + 10));
              try {
                await sockWithHistory.fetchMessageHistory(batchSize, oldest.key, oldestTsMs);
              } catch {
                break;
              }
              await new Promise<void>((resolve) => {
                const t = setTimeout(resolve, 2500);
                if (typeof t.unref === 'function') t.unref();
              });
              candidates = collectSortedChatMessages();
            }
          }

          let deletedCount = 0;
          let skippedAdminsCount = 0;
          let failedCount = 0;
          let scannedCount = 0;
          for (const targetMsg of candidates) {
            if (deletedCount >= cmd.count) break;
            scannedCount += 1;
            if (isOtherAdminMessage(targetMsg)) {
              skippedAdminsCount += 1;
              continue;
            }
            const targetIsOwn =
              Boolean(targetMsg.key?.fromMe) ||
              this.collectMsgSenderCandidateJids(targetMsg).some((j) => ownerJids.has(j));
            const delKey: WAMessageKey = {
              remoteJid: chatJid,
              fromMe: targetIsOwn,
              id: targetMsg.key.id,
              ...(isGroup && !targetIsOwn && targetMsg.key.participant
                ? { participant: targetMsg.key.participant }
                : {}),
            };
            let delRes = await this.safeDeleteMessage(sock, delKey);
            if (!delRes.ok && isGroup && !targetIsOwn && targetMsg.key.participant) {
              const altParts = this.expandJidsWithLidMap([targetMsg.key.participant]).filter(
                (j) =>
                  j !== targetMsg.key.participant &&
                  (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'))
              );
              for (const alt of altParts) {
                delRes = await this.safeDeleteMessage(sock, { ...delKey, participant: alt });
                if (delRes.ok) break;
              }
            }
            if (delRes.ok) deletedCount += 1;
            else failedCount += 1;
          }

          const notes: string[] = [];
          if (!isGroupAdminMode && isGroup) {
            notes.push('own messages only (not group admin)');
          }
          if (skippedAdminsCount > 0) {
            notes.push(`skipped ${skippedAdminsCount} admin message(s)`);
          }
          if (failedCount > 0) {
            notes.push(`${failedCount} failed/too old to delete`);
          }
          if (deletedCount < cmd.count && scannedCount >= candidates.length && ownerJidList.length >= 0) {
            notes.push(`only ${deletedCount} deletable message(s) available in chat history`);
          }
          const summaryIcon = failedCount > 0 && deletedCount === 0 ? '⚠️' : '✅';
          const suffix = notes.length > 0 ? `\n_${notes.join(' · ')}_` : '';
          await editReply(`${summaryIcon} Deleted *${deletedCount}* message(s).${suffix}`);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid,
            action: 'del',
            detail: `Deleted ${deletedCount}/${cmd.count}${skippedAdminsCount ? `, skipped ${skippedAdminsCount} admin(s)` : ''}${failedCount ? `, ${failedCount} failed` : ''}`,
          });
          break;
        }

        case 'admins': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const meta = await this.getCachedGroupMetadata(sock, chatJid);
          const admins = meta.participants
            .filter((p) => p.admin === 'admin' || p.admin === 'superadmin')
            .map((p) => p.id);
          await editReply(
            `👑 *Group Admins (${admins.length})*\n${admins
              .map((j) => `@${j.split('@')[0]}`)
              .join(' ')}`,
            admins
          );
          break;
        }

        case 'kick': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const targets = this.extractTargetParticipants(msg);
          if (targets.length === 0) {
            await editReply('⚠️ Mention or reply to the user to kick.');
            return;
          }
          const res = await this.verifiedGroupParticipantsUpdate(sock, chatJid, targets, 'remove');
          const lines: string[] = [];
          if (res.succeeded.length > 0) {
            lines.push(`🚫 Removed ${res.succeeded.map((j) => `@${j.split('@')[0]}`).join(' ')}.`);
          }
          for (const f of res.failed) {
            lines.push(`⚠️ Could not remove @${f.jid.split('@')[0]} — ${f.reason}.`);
          }
          await editReply(lines.join('\n') || '⚠️ No users were removed.', [
            ...res.succeeded,
            ...res.failed.map((f) => f.jid),
          ]);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: ownerJid,
            action: 'kick',
            detail: `Removed ${res.succeeded.length}/${targets.length}${
              res.failed.length ? ` (${res.failed.map((f) => f.reason).join('; ')})` : ''
            }`,
          });
          break;
        }

        case 'add': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const jidToAdd = `${cmd.phone}@s.whatsapp.net`;
          const res = await this.verifiedGroupParticipantsUpdate(sock, chatJid, [jidToAdd], 'add');
          if (res.succeeded.length > 0) {
            await editReply(`✅ Added @${cmd.phone}.`, [jidToAdd]);
            this.pushGroupSecurityLog({
              groupJid: chatJid,
              groupName,
              actorJid: ownerJid,
              action: 'add',
              detail: `Added +${cmd.phone}`,
            });
          } else {
            const failReason = res.failed[0]?.reason || 'WhatsApp rejected adding this user';
            await editReply(`⚠️ Could not add @${cmd.phone} — ${failReason}.`, [jidToAdd]);
            this.pushGroupSecurityLog({
              groupJid: chatJid,
              groupName,
              actorJid: ownerJid,
              action: 'add',
              detail: `Failed to add +${cmd.phone}: ${failReason}`,
            });
          }
          break;
        }

        case 'promote':
        case 'demote': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const targets = this.extractTargetParticipants(msg);
          if (targets.length === 0) {
            await editReply(`⚠️ Mention or reply to the user to ${cmd.kind}.`);
            return;
          }
          const res = await this.verifiedGroupParticipantsUpdate(sock, chatJid, targets, cmd.kind);
          const lines: string[] = [];
          if (res.succeeded.length > 0) {
            lines.push(
              `${cmd.kind === 'promote' ? '👑 Promoted' : '👤 Demoted'} ${res.succeeded
                .map((j) => `@${j.split('@')[0]}`)
                .join(' ')}.`
            );
          }
          for (const f of res.failed) {
            lines.push(`⚠️ Could not ${cmd.kind} @${f.jid.split('@')[0]} — ${f.reason}.`);
          }
          await editReply(lines.join('\n') || `⚠️ No users were ${cmd.kind}d.`, [
            ...res.succeeded,
            ...res.failed.map((f) => f.jid),
          ]);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: ownerJid,
            action: cmd.kind,
            detail: `${cmd.kind === 'promote' ? 'Promoted' : 'Demoted'} ${res.succeeded.length}/${targets.length}${
              res.failed.length ? ` (${res.failed.map((f) => f.reason).join('; ')})` : ''
            }`,
          });
          break;
        }

        case 'lock':
        case 'unlock': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          await sock.groupSettingUpdate(
            chatJid,
            cmd.kind === 'lock' ? 'announcement' : 'not_announcement'
          );
          this.groupMetadataCache.invalidate(chatJid);
          await editReply(
            cmd.kind === 'lock'
              ? '🔒 Group closed (locked) — only admins can send messages.'
              : '🔓 Group opened (unlocked) — all members can send messages.'
          );
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: ownerJid,
            action: cmd.kind,
            detail: cmd.kind === 'lock' ? 'Closed (locked) group' : 'Opened (unlocked) group',
          });
          break;
        }

        case 'toggle_setting': {
          const stateWord = cmd.enabled ? 'ON' : 'OFF';
          if (cmd.setting === 'autoreact_global') {
            await this.updateAutoReactGlobal(cmd.enabled);
            await editReply(`⚡ Global *Auto-React* is now *${stateWord}*.`);
          } else if (cmd.setting === 'autoreact') {
            if (isGroup) {
              await this.updateAutoReactGroup(chatJid, { enabled: cmd.enabled });
              await editReply(
                `⚡ *Auto-React* is now *${stateWord}* in this group.${
                  cmd.enabled && this.autoReactConfig.enabled === false
                    ? '\n_Global Auto-React is OFF — enable it with *.autoreact global on*._'
                    : ''
                }`
              );
            } else {
              await this.updateAutoReactGlobal(cmd.enabled);
              await editReply(`⚡ Global *Auto-React* is now *${stateWord}*.`);
            }
          } else if (cmd.setting === 'channelreact') {
            await this.updateChannelAutoReact({ enabled: cmd.enabled });
            await editReply(`📢 *Channel Auto-React* is now *${stateWord}*.`);
          } else if (cmd.setting === 'autoreply') {
            await this.updateAutoReplyEnabled(cmd.enabled);
            await editReply(`💬 *Auto-Reply* is now *${stateWord}*.`);
          } else if (cmd.setting === 'autostatus') {
            await this.updateStatusAutomation({ autoViewEnabled: cmd.enabled });
            await editReply(`👁️ *Status Auto-View* is now *${stateWord}*.`);
          } else if (cmd.setting === 'statuslike') {
            await this.updateStatusAutomation({ autoLikeEnabled: cmd.enabled });
            if (cmd.enabled && !this.statusAutomationConfig.autoViewEnabled) {
              await editReply(
                `${STATUS_LIKE_EMOJI} *Status Auto-Like* stays *OFF* because Status Auto-View is OFF.\n_Turn it on first with *.autostatus on*._`
              );
            } else {
              await editReply(
                `${STATUS_LIKE_EMOJI} *Status Auto-Like* is now *${
                  this.statusAutomationConfig.autoLikeEnabled ? 'ON' : 'OFF'
                }*.`
              );
            }
          } else if (cmd.setting === 'autoviewonce') {
            await this.updateVivAutoSendToDm(cmd.enabled);
            await editReply(`🔓 *Auto-Capture View-Once* is now *${stateWord}*.`);
          } else if (cmd.setting === 'greetings') {
            await this.updateGroupGreetingsMaster(cmd.enabled);
            await editReply(`👋 Global *Group Greetings* is now *${stateWord}*.`);
          } else if (cmd.setting === 'fakeonline') {
            await this.updateFakeTyping({ onlineEnabled: cmd.enabled });
            await editReply(formatFakeOnlineStatusReply(this.fakeTypingConfig));
          } else if (cmd.setting === 'typing') {
            if (cmd.enabled && !this.fakeTypingConfig.onlineEnabled) {
              await editReply(
                '⌨️ *Fake Typing* stays *OFF* because *Fake Online* is OFF.\n_Turn it on first with *.fake online on* (or *.fakeonline on*)._'
              );
            } else {
              await this.updateFakeTyping({ enabled: cmd.enabled });
              await editReply(formatFakeTypingStatusReply(this.fakeTypingConfig));
            }
          } else if (cmd.setting === 'newyear') {
            await this.updateNewYearWish({ enabled: cmd.enabled });
            const season = await getSeasonUpdateState().catch(() => null);
            await editReply(
              formatNewYearWishStatusReply(
                this.newYearWishConfig,
                Boolean(season?.enabled && season?.activeUpdate?.style === 'newyear')
              )
            );
          }
          break;
        }

        case 'fakeonline_status': {
          await editReply(formatFakeOnlineStatusReply(this.fakeTypingConfig));
          break;
        }

        case 'typing_status': {
          await editReply(formatFakeTypingStatusReply(this.fakeTypingConfig));
          break;
        }

        case 'newyear_status': {
          const season = await getSeasonUpdateState().catch(() => null);
          await editReply(
            formatNewYearWishStatusReply(
              this.newYearWishConfig,
              Boolean(season?.enabled && season?.activeUpdate?.style === 'newyear')
            )
          );
          break;
        }

        case 'newyear_reset': {
          const cleared = await this.resetNewYearWishSentHistory();
          await editReply(
            `♻️ *New Year 2027 Auto-Wish reset!*\nCleared *${cleared}* previously wished test contact${cleared === 1 ? '' : 's'}. Everyone who wishes you *Happy New Year* will now get the fresh 2027 reply again.`
          );
          break;
        }

        case 'toggle_security': {
          if (!isGroup) {
            if (cmd.feature === 'antidelete') {
              await this.updateAntiDeleteDirect(cmd.enabled);
              await editReply(
                `🛡️ *Anti-Delete (1v1 chats)* is now *${cmd.enabled ? 'ON' : 'OFF'}*.`
              );
            } else if (cmd.feature === 'antiedit') {
              await this.updateAntiEditDirect(cmd.enabled);
              await editReply(
                `🛡️ *Anti-Edit (1v1 chats)* is now *${cmd.enabled ? 'ON' : 'OFF'}*.`
              );
            } else {
              await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            }
            return;
          }
          if (cmd.feature === 'antilink') {
            await this.updateGroupSecurity(chatJid, { antiLinkEnabled: cmd.enabled });
          } else if (cmd.feature === 'antispam') {
            await this.updateGroupSecurity(chatJid, { antiSpamEnabled: cmd.enabled });
          } else if (cmd.feature === 'antibot') {
            await this.updateGroupSecurity(chatJid, { antiBotEnabled: cmd.enabled });
          } else if (cmd.feature === 'antistatus') {
            await this.updateGroupSecurity(chatJid, { antiStatusEnabled: cmd.enabled });
          } else if (cmd.feature === 'antidelete') {
            await this.updateAntiDeleteGroup(chatJid, cmd.enabled);
          } else if (cmd.feature === 'antiedit') {
            await this.updateAntiEditGroup(chatJid, cmd.enabled);
          } else if (cmd.feature === 'mute') {
            await this.updateGroupSecurity(chatJid, { muteEnabled: cmd.enabled });
          } else if (
            cmd.feature === 'autowelcome' ||
            cmd.feature === 'autogoodbye' ||
            cmd.feature === 'autoon'
          ) {
            // Strict global guard: if general auto-greetings switch is OFF on website, refuse configuration
            if (!this.groupGreetingsConfig.masterEnabled) {
              await editReply(
                '⚠️ *Group Greetings Disabled Globally*\nTurn it *ON* first with *.greetings on* or from Automation → Controls.'
              );
              return;
            }
            if (cmd.feature === 'autowelcome') {
              await this.updateGroupGreetingSettings(chatJid, {
                enabled:
                  cmd.enabled ||
                  Boolean(this.groupGreetingsConfig.groups[chatJid]?.goodbyeEnabled),
                welcomeEnabled: cmd.enabled,
              });
            } else if (cmd.feature === 'autogoodbye') {
              await this.updateGroupGreetingSettings(chatJid, {
                enabled:
                  cmd.enabled ||
                  Boolean(this.groupGreetingsConfig.groups[chatJid]?.welcomeEnabled),
                goodbyeEnabled: cmd.enabled,
              });
            } else {
              await this.updateGroupGreetingSettings(chatJid, {
                enabled: cmd.enabled,
                welcomeEnabled: cmd.enabled,
                goodbyeEnabled: cmd.enabled,
              });
            }
          }
          await editReply(
            `🛡️ *${cmd.feature}* is now *${cmd.enabled ? 'ON' : 'OFF'}* in this group.`
          );
          break;
        }

        case 'warnlimit': {
          if (!isGroup) {
            await editReply('⚠️ Use *.warnlimit <1-20>* inside a group chat.');
            return;
          }
          await this.updateGroupSecurity(chatJid, { warnLimit: cmd.limit });
          await editReply(`⚙️ Max warnings for this group updated to *${cmd.limit}*.`);
          break;
        }

        case 'mute': {
          if (!isGroup) {
            await editReply('⚠️ Use *.mute* inside a group chat.');
            return;
          }
          if (isMentioningAllToken(cmd.rawArgs)) {
            await notifyOwnerDm('⚠️ You cannot use *.mute @all*. Mention specific member(s) or reply to their message.');
            return;
          }
          if (!roles.botIsAdmin) {
            await notifyOwnerDm('⚠️ Make PHANTOM a WhatsApp group admin first so it can delete muted messages.');
            return;
          }
          const groupSec = this.groupSecurityConfig.groups[chatJid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
          if (groupSec.muteEnabled === false) {
            await editReply('⚠️ Mute is currently *OFF* for this group. Run *.mute on* first.');
            return;
          }
          const durationParsed = parseMuteCommandArgs(cmd.rawArgs);
          if (!durationParsed.ok) {
            await editReply(`⚠️ ${durationParsed.error}`);
            return;
          }
          const targets = this.extractTargetParticipants(msg, true);
          if (targets.length === 0) {
            await editReply(
              '⚠️ Mention the member(s) or reply to a message to mute.\nExample: *.mute @user 30* (1–1000 min) or *.mute @user* (indefinite).'
            );
            return;
          }
          const reply = await this.executeMuteTargets({
            sock,
            groupJid: chatJid,
            groupName,
            targetJids: targets,
            durationMinutes: durationParsed.durationMinutes,
            actorJid: ownerJid,
          });
          await editReply(reply.text, reply.mentions);
          break;
        }

        case 'muted': {
          if (!isGroup) {
            await editReply('⚠️ Use *.muted* inside a group chat.');
            return;
          }
          const listMsg = await this.buildAndCacheMutedSnapshot(sock, chatJid);
          await editReply(listMsg.text, listMsg.mentions);
          break;
        }

        case 'unmute': {
          if (!isGroup) {
            await editReply('⚠️ Use *.unmute* inside a group chat.');
            return;
          }
          const targets = this.extractTargetParticipants(msg, true);
          if (targets.length > 0 && !cmd.rawArgs.match(/^\d/)) {
            const reply = await this.executeUnmuteByJids({
              sock,
              groupJid: chatJid,
              groupName,
              targetJids: targets,
              actorJid: ownerJid,
              reason: 'admin_unmute',
            });
            await editReply(reply.text, reply.mentions);
            await this.recordMuteAuditInformed(chatJid, reply.informedTargets, ownerJid, 'admin_unmute');
            return;
          }
          const selection = parseUnmuteCommandArgs(cmd.rawArgs);
          if (selection.mode === 'empty') {
            const listMsg = await this.buildAndCacheMutedSnapshot(sock, chatJid);
            await editReply(listMsg.text, listMsg.mentions);
            return;
          }
          if (selection.mode === 'invalid') {
            await editReply(`⚠️ ${selection.error}`);
            return;
          }
          const snapshot = this.getValidMuteSnapshot(chatJid);
          if (!snapshot || snapshot.entries.length === 0) {
            const fresh = await this.buildAndCacheMutedSnapshot(sock, chatJid);
            await editReply(
              fresh.mentions.length > 0
                ? `${fresh.text}\n\n_Run *.unmute* with the numbers from this list._`
                : fresh.text,
              fresh.mentions
            );
            return;
          }
          const resolved = resolveUnmuteSelection(selection, snapshot.entries);
          if (resolved.selected.length === 0) {
            await editReply(
              resolved.capNote
                ? `⚠️ ${resolved.capNote}`
                : '⚠️ None of those numbers exist in the muted list. Run *.unmute* to see current numbers.'
            );
            return;
          }
          const notePrefix = [
            resolved.capNote,
            resolved.missingNumbers.length > 0
              ? `Skipped missing number(s): *${resolved.missingNumbers.join(', ')}*`
              : null,
          ]
            .filter(Boolean)
            .join('\n');
          const keys = resolved.selected.map((e) => e.canonicalKey);
          const reply = await this.executeUnmuteByKeys({
            sock,
            groupJid: chatJid,
            groupName,
            canonicalKeys: keys,
            actorJid: ownerJid,
            reason: 'admin_unmute',
          });
          await editReply(
            notePrefix ? `${notePrefix}\n\n${reply.text}` : reply.text,
            reply.mentions
          );
          await this.recordMuteAuditInformed(chatJid, reply.informedTargets, ownerJid, 'admin_unmute');
          break;
        }

        case 'anti_status': {
          const isAdminForView = isGroup
            ? roles.metadataOk && roles.senderIsAdmin
            : true;
          const antiDeleteOn = isGroup
            ? Boolean(this.antiDeleteConfig.groups[chatJid])
            : Boolean(this.antiDeleteConfig.directChatsEnabled);
          const antiEditOn = isGroup
            ? Boolean(this.antiEditConfig.groups[chatJid])
            : Boolean(this.antiEditConfig.directChatsEnabled);
          const message = formatAntiStatusMessage({
            isAdmin: isAdminForView,
            antiDeleteEnabled: antiDeleteOn,
            antiEditEnabled: antiEditOn,
            security: this.groupSecurityConfig.groups[chatJid],
            greetings: this.groupGreetingsConfig.groups[chatJid],
          });
          await editReply(message);
          break;
        }

        case 'warn': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const targets = this.extractTargetParticipants(msg);
          if (targets.length === 0) {
            await editReply('⚠️ Mention or reply to a user to warn.');
            return;
          }
          // Delete replied-to message ONLY if bot has verified admin role
          const quotedCtx = extractQuotedContext(msg.message);
          let deleteNote: string | null = null;
          if (quotedCtx.stanzaId) {
            if (!roles.botIsAdmin) {
              deleteNote = '_Replied message was not deleted (PHANTOM is not a group admin)._';
            } else {
              const delRes = await this.safeDeleteMessage(sock, {
                remoteJid: chatJid,
                fromMe: false,
                id: quotedCtx.stanzaId,
                participant: quotedCtx.participant ?? undefined,
              });
              if (!delRes.ok) {
                deleteNote = '_Could not delete replied message (WhatsApp permission error)._';
              }
            }
          }
          const target = targets[0];
          const policy =
            this.groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;
          const { count, limit } = await this.incrementMemberWarning(chatJid, target, {
            source: 'manual',
            reason: cmd.reason || 'Manual warning by admin',
            actorJid,
            actorLabel: fromOwner ? sock.user?.name || 'Admin' : `@${actorJid.split('@')[0]}`,
          });
          let outcome: WarningHistoryEntry['outcome'] = 'warned';
          let removeFailureNote: string | null = null;
          if (count >= limit) {
            if (policy.escalationAction === 'warn_only') {
              outcome = 'limit_reached_warn_only';
            } else if (!roles.botIsAdmin) {
              outcome = 'limit_reached_no_perm';
            } else {
              const remRes = await this.verifiedGroupParticipantsUpdate(
                sock,
                chatJid,
                [target],
                'remove'
              );
              if (remRes.succeeded.length > 0) {
                outcome = 'removed';
                await this.clearGroupWarnings(chatJid, target, { skipUnmuteReAdd: true });
              } else {
                outcome = 'limit_reached_no_perm';
                removeFailureNote = remRes.failed[0]?.reason || 'WhatsApp rejected removal';
              }
            }
          }
          const notice = buildModerationNotice({
            source: 'manual',
            memberTag: `@${target.split('@')[0]}`,
            count,
            maxWarnings: limit,
            outcome,
          });
          const extraNotes = [deleteNote, removeFailureNote ? `_Removal failed: ${removeFailureNote}._` : null]
            .filter(Boolean)
            .join('\n');
          await editReply(extraNotes ? `${notice}\n${extraNotes}` : notice, [target]);
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: target,
            action: 'warn',
            detail: `${
              outcome === 'removed'
                ? `Removed at ${count}/${limit}`
                : outcome === 'limit_reached_no_perm'
                ? `Limit ${count}/${limit} reached (${removeFailureNote || 'bot lacks admin permission to remove'})`
                : `Warned ${count}/${limit}`
            }${cmd.reason ? ` (${cmd.reason})` : ''}${deleteNote ? ' · delete skipped/failed' : ''}`,
          });
          break;
        }

        case 'warns': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const map = this.groupSecurityConfig.warnings[chatJid] || {};
          const limit =
            this.groupSecurityConfig.groups[chatJid]?.warnLimit ??
            this.groupSecurityConfig.policy?.maxWarnings ??
            DEFAULT_UNIFIED_MODERATION_POLICY.maxWarnings;
          const entries = Object.entries(map);
          if (entries.length === 0) {
            await editReply(
              `✅ No active warnings in this group (limit: ${limit}).`
            );
            return;
          }
          await editReply(
            [
              `⚠️ *Group Warnings (limit ${limit})*`,
              ...entries.map(([j, c]) => `• @${j.split('@')[0]} — *${c}/${limit}*`),
            ].join('\n'),
            entries.map(([j]) => j)
          );
          break;
        }

        case 'clearwarns': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          const targets = this.extractTargetParticipants(msg);
          if (targets.length === 0) {
            await editReply('⚠️ Mention or reply to the user whose warnings you want to clear.');
            return;
          }
          await this.clearGroupWarnings(chatJid, targets[0], {
            skipUnmuteReAdd: true,
            actorJid: ownerJid,
          });
          const unmuteReply = await this.unmuteMutedTargetsAfterWarningClear({
            groupJid: chatJid,
            memberJid: targets[0],
            actorJid: ownerJid,
            reason: 'admin_clearwarns',
          });
          const clearedText = `✅ Cleared warnings for @${targets[0].split('@')[0]}.`;
          const mergedMentions = Array.from(
            new Set([targets[0], ...unmuteReply.mentions].filter(Boolean))
          );
          await editReply(
            unmuteReply.text ? `${clearedText}\n${unmuteReply.text}` : clearedText,
            mergedMentions
          );
          await this.recordMuteAuditInformed(chatJid, unmuteReply.informedTargets, ownerJid, 'admin_clearwarns');
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: targets[0],
            action: 'clearwarns',
            detail: `Cleared warnings for ${targets[0].split('@')[0]}${
              unmuteReply.informedTargets.length > 0 ? ' (unmuted & processed re-add)' : ''
            }`,
          });
          break;
        }

        case 'resetwarns': {
          if (!isGroup) {
            await editReply('⚠️ This command can only be used inside a WhatsApp group.');
            return;
          }
          await this.clearGroupWarnings(chatJid, undefined, {
            skipUnmuteReAdd: true,
            actorJid: ownerJid,
          });
          const unmuteReply = await this.unmuteMutedTargetsAfterWarningClear({
            groupJid: chatJid,
            actorJid: ownerJid,
            reason: 'admin_resetwarns',
          });
          const clearedText = '✅ All group warnings reset to 0.';
          await editReply(
            unmuteReply.text ? `${clearedText}\n${unmuteReply.text}` : clearedText,
            unmuteReply.mentions
          );
          await this.recordMuteAuditInformed(chatJid, unmuteReply.informedTargets, ownerJid, 'admin_resetwarns');
          this.pushGroupSecurityLog({
            groupJid: chatJid,
            groupName,
            actorJid: ownerJid,
            action: 'resetwarns',
            detail: `Reset all group warnings to 0${
              unmuteReply.informedTargets.length > 0
                ? ` (unmuted ${unmuteReply.informedTargets.length} member(s))`
                : ''
            }`,
          });
          break;
        }

        case 'stop_spam': {
          this.stopActiveSpam();
          await editReply('🛑 Active burst stopped.');
          break;
        }

        case 'spam': {
          const delayMs = clampSpamDelayMs(this.spamSettings.delayMs);
          await editReply(`📨 Sending *${cmd.count}* message(s)...`);
          this.spamActiveAbort = false;
          this.spamStatus = {
            running: true,
            sent: 0,
            total: cmd.count,
            chatJid,
            delayMs,
          };
          this.emitState();

          let lastEmitMs = Date.now();
          for (let i = 0; i < cmd.count; i++) {
            if (this.spamActiveAbort || !this.isSocketLive()) break;
            await sock.sendMessage(chatJid, { text: cmd.message });
            this.spamStatus = { ...this.spamStatus, sent: i + 1 };
            const nowEmit = Date.now();
            if (nowEmit - lastEmitMs >= 150 || i === cmd.count - 1) {
              lastEmitMs = nowEmit;
              this.emitState();
            }
            if (i < cmd.count - 1) {
              await new Promise((r) => setTimeout(r, delayMs));
            }
          }
          const finalSent = this.spamStatus.sent;
          this.spamStatus = { ...this.spamStatus, running: false };
          this.emitState();
          await editReply(`✅ Finished sending *${finalSent}/${cmd.count}* message(s).`);
          break;
        }
      }
    } catch (err) {
      const errText = `⚠️ ${formatWhatsAppConnectionError(
        err,
        'Command could not be completed right now.'
      )}`;
      await editReply(errText).catch(() => undefined);
    }
  }

  public async updateStatusPrivacyConfig(
    patch: Partial<StatusPrivacySettings>
  ): Promise<WhatsAppStateSnapshot> {
    const next = sanitizeStatusPrivacySettings({
      ...this.statusPrivacyConfig,
      ...patch,
      updatedAt: new Date().toISOString(),
      source: patch.source ?? 'manual',
    });
    this.statusPrivacyConfig = next;
    await saveUserBotConfigPatch(this.ownerUid, { statusPrivacy: next });
    this.emitState();
    return this.getSnapshot();
  }

  private startMuteExpiryScheduler(): void {
    if (this.muteExpiryTimer) return;
    // Tick every 1 second so MongoDB-backed re-add countdowns log every second and execute promptly at 0s
    this.muteExpiryTimer = setInterval(() => {
      void this.tickGroupMutes();
    }, 1_000);
    if (typeof this.muteExpiryTimer.unref === 'function') {
      this.muteExpiryTimer.unref();
    }
  }

  private async persistGroupMutedMembers(
    groupJid: string,
    map: Record<string, MutedMemberRecord>
  ): Promise<void> {
    const clean = sanitizeMutedMembersMap(map);
    this.groupMutedMembers = {
      ...this.groupMutedMembers,
      [groupJid]: clean,
    };
    await saveSharedGroupPatch(groupJid, { mutedMembers: clean });
    this.emitState();
  }

  private schedulePendingReAddTimer(groupJid: string, executeAtMs: number): void {
    const existing = this.muteReAddTimers.get(groupJid);
    if (existing) {
      clearTimeout(existing);
      this.muteReAddTimers.delete(groupJid);
    }
    const delayMs = Math.max(250, Math.min(60_000, executeAtMs - Date.now() + 150));
    const timer = setTimeout(() => {
      this.muteReAddTimers.delete(groupJid);
      if (this.disposed) return;
      const sock = this.sock;
      if (!sock || !this.isSocketLive()) return;
      void this.processPendingMuteReAddsForGroup(sock, groupJid, Date.now()).catch((err) => {
        console.error('[PHANTOM][re-add] scheduled timer failed:', {
          groupJid,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, delayMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.muteReAddTimers.set(groupJid, timer);
  }

  private async persistGroupPendingReAdds(
    groupJid: string,
    map: Record<string, PendingMuteReAddRecord>
  ): Promise<void> {
    const clean = sanitizePendingMuteReAddsMap(map);
    this.groupPendingReAdds = {
      ...this.groupPendingReAdds,
      [groupJid]: clean,
    };
    await saveSharedGroupPatch(groupJid, { pendingReAdds: clean }).catch((err) => {
      console.warn('[PHANTOM][re-add] failed saving pendingReAdds to MongoDB (kept in memory):', {
        groupJid,
        error: err instanceof Error ? err.message : String(err),
      });
    });
    const values = Object.values(clean);
    if (values.length > 0) {
      const soonest = Math.min(...values.map((r) => r.executeAtMs));
      this.schedulePendingReAddTimer(groupJid, soonest);
    } else {
      const existing = this.muteReAddTimers.get(groupJid);
      if (existing) {
        clearTimeout(existing);
        this.muteReAddTimers.delete(groupJid);
      }
    }
  }

  private resolveMuteParticipantMeta(
    participants: GroupMetadata['participants'],
    rawJid: string
  ): {
    pnJid: string | null;
    lidJid: string | null;
    canonicalKey: string;
    mentionJid: string;
    displayName: string;
    isAdmin: boolean;
  } {
    const normRaw = normalizeMuteJid(rawJid);
    const digitsRaw = normalizeMuteDigits(rawJid);
    let found: GroupMetadata['participants'][number] | undefined;
    for (const p of participants) {
      const pNorm = normalizeMuteJid(p.id);
      const pPhone = normalizeMuteJid((p as { phoneNumber?: string }).phoneNumber);
      if (
        p.id === rawJid ||
        (normRaw && (pNorm === normRaw || pPhone === normRaw)) ||
        (digitsRaw &&
          (normalizeMuteDigits(p.id) === digitsRaw ||
            normalizeMuteDigits((p as { phoneNumber?: string }).phoneNumber) === digitsRaw))
      ) {
        found = p;
        break;
      }
    }
    const foundId = found ? normalizeMuteJid(found.id) : null;
    const foundPhone = found
      ? normalizeMuteJid((found as { phoneNumber?: string }).phoneNumber)
      : null;
    const mappedPn =
      normRaw && normRaw.endsWith('@lid')
        ? normalizeMuteJid(this.lidToPn.get(normRaw))
        : foundId && foundId.endsWith('@lid')
          ? normalizeMuteJid(this.lidToPn.get(foundId))
          : null;
    const pnJid =
      (foundPhone && foundPhone.endsWith('@s.whatsapp.net') ? foundPhone : null) ||
      (foundId && foundId.endsWith('@s.whatsapp.net') ? foundId : null) ||
      (normRaw && normRaw.endsWith('@s.whatsapp.net') ? normRaw : null) ||
      mappedPn ||
      null;
    const lidJid =
      (foundId && foundId.endsWith('@lid') ? foundId : null) ||
      (normRaw && normRaw.endsWith('@lid') ? normRaw : null) ||
      null;
    const canonicalKey = buildMuteCanonicalKey({ pnJid, lidJid, fallbackJid: rawJid });
    const mentionJid = pnJid || lidJid || rawJid;
    const contact = this.lookupContactForSender(mentionJid, pnJid);
    const displayName =
      contact?.name ||
      contact?.notify ||
      this.resolveGreetingDisplayName(mentionJid) ||
      (pnJid ? `+${pnJid.split('@')[0]}` : canonicalKey);
    const isAdmin = Boolean(found && (found.admin === 'admin' || found.admin === 'superadmin'));
    return { pnJid, lidJid, canonicalKey, mentionJid, displayName, isAdmin };
  }

  private getValidMuteSnapshot(groupJid: string): MuteListSnapshot | null {
    const snap = this.muteListSnapshots.get(groupJid);
    if (!snap) return null;
    if (Date.now() - snap.createdAtMs > MUTE_SNAPSHOT_TTL_MS) {
      this.muteListSnapshots.delete(groupJid);
      return null;
    }
    return snap;
  }

  private async buildAndCacheMutedSnapshot(
    sock: WASocket,
    groupJid: string
  ): Promise<{ text: string; mentions: string[] }> {
    const shared = await getSharedGroupState(groupJid);
    const map = sanitizeMutedMembersMap(shared.mutedMembers);
    this.groupMutedMembers = { ...this.groupMutedMembers, [groupJid]: map };
    const records = Object.values(map).sort((a, b) =>
      (a.mutedAt || '').localeCompare(b.mutedAt || '')
    );
    if (records.length === 0) {
      this.muteListSnapshots.delete(groupJid);
      return buildMutedListMessage([]);
    }
    let participants: GroupMetadata['participants'] = [];
    try {
      const meta = await this.getCachedGroupMetadata(sock, groupJid);
      participants = meta.participants || [];
    } catch {
      // Fall back to stored removedAt flags if metadata temporarily unavailable
    }
    const entries: MuteSnapshotEntry[] = records.map((rec, idx) => {
      const mentionJid = rec.pnJid || rec.lidJid || `${rec.canonicalKey}@s.whatsapp.net`;
      const inGroup =
        participants.length > 0
          ? participants.some((p) => {
              const pNorm = normalizeMuteJid(p.id);
              const pPhone = normalizeMuteJid((p as { phoneNumber?: string }).phoneNumber);
              return (
                (rec.pnJid && (pNorm === rec.pnJid || pPhone === rec.pnJid)) ||
                (rec.lidJid && pNorm === rec.lidJid)
              );
            })
          : !rec.removedAt;
      const phoneLabel = rec.pnJid ? `+${rec.pnJid.split('@')[0]}` : null;
      return {
        number: idx + 1,
        canonicalKey: rec.canonicalKey,
        mentionJid,
        displayName: rec.displayName || phoneLabel || rec.canonicalKey,
        phoneLabel,
        isRemoved: !inGroup,
        frozenAsAdmin: rec.frozenAsAdmin,
        durationMinutes: rec.durationMinutes,
        expiresAt: rec.expiresAt,
        remainingMs: rec.remainingMs,
      };
    });
    this.muteListSnapshots.set(groupJid, {
      groupJid,
      createdAtMs: Date.now(),
      entries,
    });
    return buildMutedListMessage(entries);
  }

  private async handleMuteRoleChange(
    groupJid: string,
    participantJids: string[],
    action: 'promote' | 'demote'
  ): Promise<void> {
    if (!groupJid.endsWith('@g.us') || participantJids.length === 0) return;
    const shared = await getSharedGroupState(groupJid);
    const map = { ...sanitizeMutedMembersMap(shared.mutedMembers) };
    let changed = false;
    const nowMs = Date.now();
    for (const rawJid of participantJids) {
      const key = findMutedMemberKey(map, this.expandJidsWithLidMap([rawJid]));
      if (!key) continue;
      const current = map[key];
      if (action === 'promote' && !current.frozenAsAdmin) {
        map[key] = freezeMutedMember(current, nowMs);
        changed = true;
      } else if (action === 'demote' && current.frozenAsAdmin) {
        map[key] = unfreezeMutedMember(current, nowMs);
        changed = true;
      }
    }
    if (changed) {
      await this.persistGroupMutedMembers(groupJid, map);
    }
  }

  private async executeMuteTargets(params: {
    sock: WASocket;
    groupJid: string;
    groupName: string;
    targetJids: string[];
    durationMinutes: number | null;
    actorJid: string;
  }): Promise<{ text: string; mentions: string[] }> {
    const { sock, groupJid, groupName, targetJids, durationMinutes, actorJid } = params;
    const meta = await this.getCachedGroupMetadata(sock, groupJid, { forceRefresh: true });
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const shared = await getSharedGroupState(groupJid);
    const map = { ...sanitizeMutedMembersMap(shared.mutedMembers) };

    const mutedJids: string[] = [];
    const skippedAdmins: string[] = [];
    let skippedOwner = false;
    const nowMs = Date.now();
    const expiresAt =
      durationMinutes !== null
        ? new Date(nowMs + durationMinutes * 60_000).toISOString()
        : null;

    for (const raw of targetJids) {
      const info = this.resolveMuteParticipantMeta(meta.participants || [], raw);
      if (!info.canonicalKey) continue;
      const isSelf = isFromConnectedAccount({
        fromMe: false,
        participant: info.pnJid || info.lidJid || raw,
        ownerDmJid: ownerDm,
        ownerLidJid: ownerLid,
      });
      if (isSelf) {
        skippedOwner = true;
        continue;
      }
      // Strictly NEVER mute an admin or group creator!
      if (info.isAdmin) {
        skippedAdmins.push(info.mentionJid);
        continue;
      }
      map[info.canonicalKey] = {
        canonicalKey: info.canonicalKey,
        pnJid: info.pnJid,
        lidJid: info.lidJid,
        displayName: info.displayName,
        mutedAt: new Date(nowMs).toISOString(),
        mutedBy: actorJid,
        durationMinutes,
        expiresAt,
        remainingMs: null,
        frozenAsAdmin: false,
        warnings: 0,
        kickScheduledAt: null,
        removedAt: null,
        reAddPending: false,
        reAddBlocked: false,
        lastNoticeAt: null,
      };
      mutedJids.push(info.mentionJid);
    }

    if (mutedJids.length > 0) {
      await this.persistGroupMutedMembers(groupJid, map);
      const nowIso = new Date(nowMs).toISOString();
      const muteAuditRows: MuteAuditEntry[] = [];
      for (const raw of targetJids) {
        const info = this.resolveMuteParticipantMeta(meta.participants || [], raw);
        if (!info.canonicalKey || !map[info.canonicalKey] || info.isAdmin) continue;
        if (!mutedJids.includes(info.mentionJid)) continue;
        muteAuditRows.push({
          id: `ma_mute_${info.canonicalKey}_${nowMs}`,
          groupJid,
          canonicalKey: info.canonicalKey,
          memberJid: info.mentionJid,
          displayName: info.displayName,
          action: 'muted',
          reason: 'manual_mute',
          actorJid,
          inGroupBefore: true,
          timestamp: nowIso,
          detail:
            durationMinutes === null
              ? 'Muted indefinitely'
              : `Muted for ${durationMinutes} min`,
        });
      }
      if (muteAuditRows.length > 0) {
        void appendSharedGroupMuteAudit(groupJid, muteAuditRows).catch(() => undefined);
      }
      this.pushGroupSecurityLog({
        groupJid,
        groupName,
        actorJid,
        action: 'mute',
        detail: `Muted ${mutedJids.length} member(s) (${
          durationMinutes === null ? 'indefinite' : `${durationMinutes} min`
        })`,
      });
    }

    return buildMuteAppliedMessage({
      mutedJids,
      durationMinutes,
      skippedAdmins,
      skippedOwner,
    });
  }

  private async maybeHandleMutedGroupMessage(
    sock: WASocket,
    msg: WAMessage,
    text: string
  ): Promise<boolean> {
    const groupJid = msg.key?.remoteJid || '';
    const msgId = msg.key?.id || '';
    const senderJid = msg.key?.participant || '';
    if (!groupJid.endsWith('@g.us') || !senderJid || !msgId) return false;

    const sec = this.groupSecurityConfig.groups[groupJid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
    if (sec.muteEnabled === false) return false;

    const localMap = this.groupMutedMembers[groupJid];
    if (!localMap || Object.keys(localMap).length === 0) return false;

    const senderCandidates = this.collectMsgSenderCandidateJids(msg);
    const key = findMutedMemberKey(localMap, senderCandidates);
    if (!key) return false;

    const record = localMap[key];
    if (!record) return false;

    const nowMs = Date.now();
    // Ignore genuinely old backlog messages sent well before the mute started,
    // while allowing 60s tolerance for server/container clock skew right after .mute.
    const msgTsMs = this.parseMessageTimestampMs(msg.messageTimestamp);
    const mutedAtMs = Date.parse(record.mutedAt);
    if (msgTsMs !== null && Number.isFinite(mutedAtMs) && msgTsMs < mutedAtMs - 60_000) {
      return false;
    }

    // If timed mute already expired, unmute FIRST, add back if out, and THEN inform!
    if (isMuteExpired(record, nowMs)) {
      const wasLateSleep = nowMs - Date.parse(record.expiresAt || '') > MUTE_LATE_APOLOGY_MS;
      void this.executeUnmuteByKeys({
        sock,
        groupJid,
        groupName: this.groupNames.get(groupJid) || groupJid,
        canonicalKeys: [key],
        actorJid: 'system',
        reason: 'time_expired',
        wasLateSleep,
      })
        .then(async (reply) => {
          if (reply.text) {
            await sock
              .sendMessage(groupJid, { text: reply.text, mentions: reply.mentions })
              .catch(() => undefined);
            await this.recordMuteAuditInformed(groupJid, reply.informedTargets, 'system', 'time_expired');
          }
        })
        .catch(() => undefined);
      return false;
    }

    // Check live roles (never touch admins; freeze mute if member was promoted!)
    const ownerDm = normalizeOwnerDmJid(sock.user?.id);
    const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
    const ownerJids = Array.from(this.collectOwnerIdentityJids(sock));
    let roles = await resolveLiveGroupRoles({
      fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid),
      senderJids: senderCandidates,
      botJids: ownerJids,
    });
    if (!roles.metadataOk || !roles.botIsAdmin) {
      // Force-refresh once in case the bot was freshly promoted to admin within the 60s cache window
      roles = await resolveLiveGroupRoles({
        fetchMetadata: () => this.getCachedGroupMetadata(sock, groupJid, { forceRefresh: true }),
        senderJids: senderCandidates,
        botJids: ownerJids,
      });
    }
    if (!roles.metadataOk) {
      console.warn('[PHANTOM][mute] skipped delete — groupMetadata unavailable:', { groupJid, msgId });
      return false;
    }

    if (roles.senderIsAdmin) {
      if (!record.frozenAsAdmin) {
        const nextMap = { ...localMap, [key]: freezeMutedMember(record, nowMs) };
        await this.persistGroupMutedMembers(groupJid, nextMap);
      }
      return false;
    }

    if (record.frozenAsAdmin) {
      const resumed = unfreezeMutedMember(record, nowMs);
      const nextMap = { ...localMap, [key]: resumed };
      await this.persistGroupMutedMembers(groupJid, nextMap);
    }

    if (!roles.botIsAdmin) {
      if (!this.muteAdminLostNotified.has(groupJid)) {
        this.muteAdminLostNotified.add(groupJid);
        // Strictly private: NEVER announce missing admin permission inside the group chat!
        const dmTarget = ownerDm || ownerLid;
        if (dmTarget) {
          const gName = this.groupNames.get(groupJid) || groupJid;
          await sock
            .sendMessage(dmTarget, {
              text: `⚠️ Cannot enforce mute in *${gName}* right now — your account needs WhatsApp group admin permission.`,
            })
            .catch(() => undefined);
        }
      }
      return false;
    }
    this.muteAdminLostNotified.delete(groupJid);

    // Anti-Spam handoff: if Anti-Spam is ON and this message triggers spam,
    // mute calms down immediately and lets Anti-Spam handle deleting/warning/removing!
    if (sec.antiSpamEnabled) {
      const probe = this.spamIncidentTracker.recordAndEvaluate({
        groupJid,
        memberJid: normalizeMuteJid(senderJid) || senderJid,
        messageId: msgId,
        messageKey: msg.key,
        text: text || '',
        nowMs,
        policy: this.groupSecurityConfig.policy,
      });
      if (probe.isSpam) {
        const preKey = `${groupJid}::${msgId}`;
        this.preEvaluatedSpam.set(preKey, probe);
        if (this.preEvaluatedSpam.size > 500) {
          const oldest = this.preEvaluatedSpam.keys().next().value;
          if (oldest) this.preEvaluatedSpam.delete(oldest);
        }
        return false;
      }
    }

    // Timer-only unlimited fast delete: ZERO warnings, ZERO removals, ZERO DB round-trips before deleting!
    // Deletes ANY message (text, group mentions, media, stickers, voice notes) until mute expires or admin unmutes.
    const primaryDelKey: WAMessageKey = {
      remoteJid: groupJid,
      fromMe: false,
      id: msgId,
      participant: msg.key?.participant || senderJid,
    };
    let delRes = await this.safeDeleteMessage(sock, primaryDelKey);
    if (!delRes.ok) {
      const altParticipants = this.expandJidsWithLidMap([
        senderJid,
        record.pnJid,
        record.lidJid,
        ...senderCandidates,
      ]).filter(
        (j) =>
          j !== primaryDelKey.participant &&
          (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'))
      );
      for (const alt of altParticipants) {
        delRes = await this.safeDeleteMessage(sock, { ...primaryDelKey, participant: alt });
        if (delRes.ok) break;
      }
    }
    if (!delRes.ok) {
      console.warn('[PHANTOM][mute] failed to delete muted member message:', {
        groupJid,
        msgId,
        senderJid,
        canonicalKey: record.canonicalKey,
        error: delRes.error,
      });
      return false;
    }
    return true;
  }

  private async recordMutedMembersRemovedExternally(
    groupJid: string,
    participantJids: string[],
    removedBy: string
  ): Promise<void> {
    if (!groupJid.endsWith('@g.us') || participantJids.length === 0) return;
    const shared = await getSharedGroupState(groupJid);
    const map = { ...sanitizeMutedMembersMap(shared.mutedMembers) };
    const nowIso = new Date().toISOString();
    const auditEntries: MuteAuditEntry[] = [];
    let changed = false;
    for (const rawJid of participantJids) {
      if (!rawJid) continue;
      const key = findMutedMemberKey(map, [rawJid]);
      if (!key) continue;
      const rec = map[key];
      if (!rec) continue;
      map[key] = {
        ...rec,
        removedAt: nowIso,
        removedBy,
        reAddPending: rec.durationMinutes !== null,
        reAddStatus: 'pending',
        kickScheduledAt: null,
      };
      changed = true;
      auditEntries.push({
        id: `ma_extrm_${key}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        groupJid,
        canonicalKey: key,
        memberJid: rec.pnJid || rec.lidJid || rawJid,
        displayName: rec.displayName || rawJid,
        action: 'removed',
        reason: 'external_remove',
        actorJid: removedBy,
        inGroupBefore: true,
        timestamp: nowIso,
        detail: `Removed from group while muted (by ${removedBy})`,
      });
    }
    if (changed) {
      await this.persistGroupMutedMembers(groupJid, map);
      void appendSharedGroupMuteAudit(groupJid, auditEntries).catch(() => undefined);
    }
  }

  private async recordMuteAuditInformed(
    groupJid: string,
    targets: Array<{ canonicalKey: string; memberJid: string; displayName: string; inGroupBefore: boolean }>,
    actorJid: string,
    reason: MuteAuditReason
  ): Promise<void> {
    if (!targets || targets.length === 0) return;
    const nowIso = new Date().toISOString();
    const entries: MuteAuditEntry[] = targets.map((t) => ({
      id: `ma_inf_${t.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      groupJid,
      canonicalKey: t.canonicalKey,
      memberJid: t.memberJid,
      displayName: t.displayName,
      action: 'informed',
      reason,
      actorJid,
      inGroupBefore: t.inGroupBefore,
      timestamp: nowIso,
      detail: t.inGroupBefore
        ? 'Informed in group they can now talk/type'
        : 'Added back then informed they can now talk/type',
    }));
    await appendSharedGroupMuteAudit(groupJid, entries).catch(() => undefined);
  }

  private async unmuteMutedTargetsAfterWarningClear(params: {
    groupJid: string;
    memberJid?: string;
    actorJid: string;
    reason: MuteAuditReason;
  }): Promise<{
    text: string;
    mentions: string[];
    informedTargets: Array<{
      canonicalKey: string;
      memberJid: string;
      displayName: string;
      inGroupBefore: boolean;
    }>;
  }> {
    const shared = await getSharedGroupState(params.groupJid);
    const map = sanitizeMutedMembersMap(shared.mutedMembers);
    const keys: string[] = [];
    if (params.memberJid) {
      const k = findMutedMemberKey(map, [params.memberJid]);
      if (k) keys.push(k);
    } else {
      keys.push(...Object.keys(map));
    }
    if (keys.length === 0) {
      return { text: '', mentions: [], informedTargets: [] };
    }

    const sock = this.sock;
    if (sock && this.isSocketLive()) {
      return this.executeUnmuteByKeys({
        sock,
        groupJid: params.groupJid,
        groupName: this.groupNames.get(params.groupJid) || params.groupJid,
        canonicalKeys: keys,
        actorJid: params.actorJid,
        reason: params.reason,
      });
    }

    // Offline fallback: mark unmuted in MongoDB immediately & log audit
    const next = { ...map };
    const nowIso = new Date().toISOString();
    const auditEntries: MuteAuditEntry[] = [];
    for (const k of keys) {
      const rec = next[k];
      if (!rec) continue;
      const memberJid =
        resolveMuteReAddJid(rec) || rec.pnJid || rec.lidJid || `${k}@s.whatsapp.net`;
      delete next[k];
      auditEntries.push({
        id: `ma_unm_${k}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        groupJid: params.groupJid,
        canonicalKey: k,
        memberJid,
        displayName: rec.displayName || k,
        action: 'unmuted',
        reason: params.reason,
        actorJid: params.actorJid,
        inGroupBefore: !rec.removedAt,
        timestamp: nowIso,
        detail: 'Unmuted while socket offline (warnings cleared)',
      });
    }
    await this.persistGroupMutedMembers(params.groupJid, next);
    void appendSharedGroupMuteAudit(params.groupJid, auditEntries).catch(() => undefined);
    return { text: '', mentions: [], informedTargets: [] };
  }

  private async executeUnmuteByJids(params: {
    sock: WASocket;
    groupJid: string;
    groupName: string;
    targetJids: string[];
    actorJid: string;
    reason?: MuteAuditReason;
  }): Promise<{
    text: string;
    mentions: string[];
    informedTargets: Array<{
      canonicalKey: string;
      memberJid: string;
      displayName: string;
      inGroupBefore: boolean;
    }>;
  }> {
    const shared = await getSharedGroupState(params.groupJid);
    const map = sanitizeMutedMembersMap(shared.mutedMembers);
    const keys: string[] = [];
    for (const jid of params.targetJids) {
      const k = findMutedMemberKey(map, this.expandJidsWithLidMap([jid]));
      if (k && !keys.includes(k)) keys.push(k);
    }
    if (keys.length === 0) {
      return {
        text: '✅ None of those user(s) are currently muted.',
        mentions: [],
        informedTargets: [],
      };
    }
    return this.executeUnmuteByKeys({
      ...params,
      canonicalKeys: keys,
      reason: params.reason ?? 'admin_unmute',
    });
  }

  private async executeUnmuteByKeys(params: {
    sock: WASocket;
    groupJid: string;
    groupName: string;
    canonicalKeys: string[];
    actorJid: string;
    reason?: MuteAuditReason;
    wasLateSleep?: boolean;
    announceProgress?: boolean;
  }): Promise<{
    text: string;
    mentions: string[];
    informedTargets: Array<{
      canonicalKey: string;
      memberJid: string;
      displayName: string;
      inGroupBefore: boolean;
    }>;
  }> {
    const { sock, groupJid, groupName, canonicalKeys, actorJid } = params;
    const reason: MuteAuditReason = params.reason ?? 'admin_unmute';
    const shared = await getSharedGroupState(groupJid);
    const map = { ...sanitizeMutedMembersMap(shared.mutedMembers) };

    const targets: MutedMemberRecord[] = [];
    for (const k of canonicalKeys) {
      const rec = map[k];
      if (!rec) continue;
      targets.push(rec);
      delete map[k];
    }

    if (targets.length === 0) {
      return {
        text: '✅ No matching muted members were found.',
        mentions: [],
        informedTargets: [],
      };
    }

    // Step 1: ALWAYS clear the mute FIRST in MongoDB & memory!
    await this.persistGroupMutedMembers(groupJid, map);

    // Step 2: Timer-only mute never removes users, so ALWAYS greet/inform ALL unmuted members immediately
    // (tagged in chunks of up to 20), even if someone happened to leave the group.
    const greetJids: string[] = [];
    const informedTargets: Array<{
      canonicalKey: string;
      memberJid: string;
      displayName: string;
      inGroupBefore: boolean;
    }> = [];
    const nowIso = new Date().toISOString();
    const auditEntries: MuteAuditEntry[] = [];

    for (const rec of targets) {
      const mappedPn = rec.lidJid ? this.lidToPn.get(rec.lidJid) ?? null : null;
      const memberJid =
        normalizeMuteJid(rec.pnJid || mappedPn) ||
        resolveMuteReAddJid(rec) ||
        rec.lidJid ||
        `${rec.canonicalKey}@s.whatsapp.net`;
      greetJids.push(memberJid);
      informedTargets.push({
        canonicalKey: rec.canonicalKey,
        memberJid,
        displayName: rec.displayName || memberJid,
        inGroupBefore: !rec.removedAt,
      });
      auditEntries.push({
        id: `ma_unm_${rec.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        groupJid,
        canonicalKey: rec.canonicalKey,
        memberJid,
        displayName: rec.displayName || memberJid,
        action: 'unmuted' as MuteAuditAction,
        reason,
        actorJid,
        inGroupBefore: !rec.removedAt,
        timestamp: nowIso,
        detail: 'Unmuted and greeted immediately',
      });
    }

    // Save unmute audit history to MongoDB
    await appendSharedGroupMuteAudit(groupJid, auditEntries).catch(() => undefined);

    this.pushGroupSecurityLog({
      groupJid,
      groupName,
      actorJid,
      action: 'unmute',
      detail: `Unmuted and greeted ${targets.length} member(s) [${reason}]`,
    });

    const noticeParts = buildMuteInGroupGreetingMessages({
      memberJids: greetJids,
      wasLateSleep: params.wasLateSleep,
    });

    return {
      text: noticeParts.map((p) => p.text).join('\n\n'),
      mentions: Array.from(new Set(noticeParts.flatMap((p) => p.mentions))),
      informedTargets,
    };
  }

  public async unmuteGroupMembers(
    groupJid: string,
    canonicalKeys?: string[],
    options?: { reason?: MuteAuditReason; actorJid?: string }
  ): Promise<WhatsAppStateSnapshot> {
    if (!groupJid.endsWith('@g.us')) {
      throw new Error('Valid group JID ending in @g.us is required.');
    }
    const reason: MuteAuditReason = options?.reason ?? 'admin_unmute';
    const sock = this.sock;
    const shared = await getSharedGroupState(groupJid);
    const allKeys = Object.keys(sanitizeMutedMembersMap(shared.mutedMembers));
    const keysToUnmute =
      Array.isArray(canonicalKeys) && canonicalKeys.length > 0
        ? canonicalKeys.filter((k) => allKeys.includes(k))
        : allKeys;
    if (keysToUnmute.length === 0) return this.getSnapshot();

    if (sock && this.isSocketLive()) {
      const ownerJid = options?.actorJid || normalizeOwnerDmJid(sock.user?.id) || 'dashboard';
      const reply = await this.executeUnmuteByKeys({
        sock,
        groupJid,
        groupName: this.groupNames.get(groupJid) || groupJid,
        canonicalKeys: keysToUnmute,
        actorJid: ownerJid,
        reason,
      });
      if (reply.text) {
        await sock
          .sendMessage(groupJid, { text: reply.text, mentions: reply.mentions })
          .catch((err) => {
            console.warn('[PHANTOM][mute] failed to send unmute notice to group:', {
              groupJid,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        await this.recordMuteAuditInformed(groupJid, reply.informedTargets, ownerJid, reason);
      }
    } else {
      const map = { ...sanitizeMutedMembersMap(shared.mutedMembers) };
      const nowIso = new Date().toISOString();
      const actorJid = options?.actorJid || 'dashboard';
      const auditEntries: MuteAuditEntry[] = [];
      for (const k of keysToUnmute) {
        const rec = map[k];
        if (!rec) continue;
        const memberJid =
          resolveMuteReAddJid(rec) || rec.pnJid || rec.lidJid || `${k}@s.whatsapp.net`;
        delete map[k];
        auditEntries.push({
          id: `ma_unm_${k}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          groupJid,
          canonicalKey: k,
          memberJid,
          displayName: rec.displayName || k,
          action: 'unmuted',
          reason,
          actorJid,
          inGroupBefore: !rec.removedAt,
          timestamp: nowIso,
          detail: 'Unmuted while socket offline',
        });
      }
      await this.persistGroupMutedMembers(groupJid, map);
      void appendSharedGroupMuteAudit(groupJid, auditEntries).catch(() => undefined);
    }
    return this.getSnapshot();
  }

  private async processPendingMuteReAddsForGroup(
    sock: WASocket,
    groupJid: string,
    nowMs: number
  ): Promise<void> {
    if (this.muteReAddBusyGroups.has(groupJid)) return;
    const rawMap = this.groupPendingReAdds[groupJid];
    if (!rawMap || typeof rawMap !== 'object') return;
    const entries = Object.values(rawMap);
    if (entries.length === 0) return;

    const groupName = this.groupNames.get(groupJid) || groupJid;
    const due: PendingMuteReAddRecord[] = [];
    for (const rec of entries) {
      if (rec.executeAtMs > nowMs) {
        const secsLeft = Math.max(1, Math.ceil((rec.executeAtMs - nowMs) / 1000));
        if (rec.lastLoggedSecond !== secsLeft) {
          rec.lastLoggedSecond = secsLeft;
          console.log(
            `[PHANTOM][re-add] ${groupName} · ${rec.displayName} (${rec.memberJid}) — adding back in ${secsLeft}s`
          );
          if (secsLeft === 5 || secsLeft === 3 || secsLeft === 2 || secsLeft === 1) {
            this.pushGroupSecurityLog({
              groupJid,
              groupName,
              actorJid: rec.actorJid,
              action: 'unmute',
              detail: `Re-add countdown: ${rec.displayName} adding back in ${secsLeft}s`,
            });
          }
        }
      } else {
        due.push(rec);
      }
    }

    if (due.length === 0) return;

    this.muteReAddBusyGroups.add(groupJid);
    try {
      // Merge authoritative MongoDB state + in-memory queue so a transient DB read miss NEVER drops queued users!
      let remotePending: Record<string, PendingMuteReAddRecord> = {};
      try {
        const shared = await getSharedGroupState(groupJid);
        remotePending = sanitizePendingMuteReAddsMap(shared.pendingReAdds);
      } catch {
        remotePending = {};
      }
      const localPending = sanitizePendingMuteReAddsMap(this.groupPendingReAdds[groupJid]);
      const pendingMap: Record<string, PendingMuteReAddRecord> = {
        ...remotePending,
        ...localPending,
      };
      const stillDue = due.filter((d) => Boolean(pendingMap[d.canonicalKey]));
      if (stillDue.length === 0) return;

      // Cross-bot election keyed by canonicalKey + queuedAt + attempt so retries and re-unmutes NEVER collide!
      const claimKey = `readd:${stillDue
        .map((d) => `${d.canonicalKey}@${d.queuedAt}#${d.attempts || 0}`)
        .sort()
        .join(',')}`;
      const won = await claimRandomGroupAction({
        groupJid,
        kind: 'mute',
        eventKey: claimKey,
        ownerUid: this.ownerUid,
        ttlMs: 45_000,
      });
      if (!won) {
        console.log(`[PHANTOM][re-add] ${groupName} · Another connected admin bot claimed ${claimKey}`);
        return;
      }

      // Check fresh live membership so we never call 'add' for someone who already rejoined
      let participants: GroupMetadata['participants'] = [];
      try {
        const meta = await this.getCachedGroupMetadata(sock, groupJid, { forceRefresh: true });
        participants = meta.participants || [];
      } catch (err) {
        console.warn('[PHANTOM][re-add] metadata refresh failed, proceeding with add:', {
          groupJid,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      const addedBack: PendingMuteReAddRecord[] = [];
      const alreadyBack: PendingMuteReAddRecord[] = [];
      const failedFinal: PendingMuteReAddRecord[] = [];
      const auditEntries: MuteAuditEntry[] = [];
      let adminLostDuringAdd = false;

      // Add spaced one-by-one (MUTE_READD_SPACE_MS) so WhatsApp allows 30+ adds reliably
      for (let i = 0; i < stillDue.length; i += 1) {
        if (this.disposed || !this.isSocketLive()) break;
        const item = stillDue[i];
        const mappedPn = item.lidJid
          ? this.lidToPn.get(item.lidJid) ?? null
          : item.memberJid.endsWith('@lid')
            ? this.lidToPn.get(item.memberJid) ?? null
            : null;
        const pnCandidate = normalizeMuteJid(
          item.pnJid ||
            mappedPn ||
            (item.memberJid.endsWith('@s.whatsapp.net') ? item.memberJid : null) ||
            (/^\d{5,20}$/.test(item.canonicalKey) ? `${item.canonicalKey}@s.whatsapp.net` : null)
        );
        const lidCandidate = normalizeMuteJid(
          item.lidJid || (item.memberJid.endsWith('@lid') ? item.memberJid : null)
        );
        const candidateJids = Array.from(
          new Set([pnCandidate, item.memberJid, lidCandidate].filter((j): j is string => Boolean(j)))
        );

        const fakeRec: MutedMemberRecord = {
          canonicalKey: item.canonicalKey,
          pnJid: pnCandidate,
          lidJid: lidCandidate,
          displayName: item.displayName,
          mutedAt: item.queuedAt,
          mutedBy: item.actorJid,
          durationMinutes: null,
          expiresAt: null,
          remainingMs: null,
          frozenAsAdmin: false,
          warnings: 0,
          kickScheduledAt: null,
          removedAt: item.queuedAt,
          reAddPending: true,
          reAddBlocked: false,
          lastNoticeAt: null,
        };

        if (participants.length > 0 && isParticipantInGroupList(fakeRec, participants)) {
          delete pendingMap[item.canonicalKey];
          alreadyBack.push({ ...item, memberJid: pnCandidate || item.memberJid });
          await this.persistGroupPendingReAdds(groupJid, pendingMap);
          continue;
        }

        const attemptNum = (item.attempts || 0) + 1;
        let added = false;
        let permanentPrivacyBlock = false;
        let lastStatus: number | null = null;
        let lastErrorMsg = '';
        let addedJid = pnCandidate || item.memberJid;

        for (const targetJid of candidateJids) {
          console.log(
            `[PHANTOM][re-add] ${groupName} · Adding back ${item.displayName} (${targetJid}) [attempt ${attemptNum}/${MUTE_READD_MAX_ATTEMPTS}] (${i + 1}/${stillDue.length})`
          );
          try {
            const res = await sock.groupParticipantsUpdate(groupJid, [targetJid], 'add');
            const first = Array.isArray(res) ? (res[0] as { status?: unknown; jid?: string }) : null;
            const status = first?.status !== undefined ? Number(first.status) : 200;
            lastStatus = Number.isFinite(status) ? status : 200;
            console.log(
              `[PHANTOM][re-add] ${groupName} · Add result for ${targetJid}: status=${lastStatus} raw=${JSON.stringify(res)}`
            );
            if (lastStatus >= 200 && lastStatus < 300) {
              added = true;
              addedJid = first?.jid || targetJid;
              break;
            }
            if (lastStatus === 409) {
              // Already a participant
              added = true;
              addedJid = first?.jid || targetJid;
              break;
            }
            if (lastStatus === 403) {
              permanentPrivacyBlock = true;
              break;
            }
            if (lastStatus === 401) {
              adminLostDuringAdd = true;
              lastErrorMsg = 'Bot is no longer a WhatsApp group admin (401)';
              break;
            }
          } catch (err) {
            lastErrorMsg = err instanceof Error ? err.message : String(err);
            console.warn(
              `[PHANTOM][re-add] ${groupName} · Exception adding ${targetJid}: ${lastErrorMsg}`
            );
            if (/not-authorized|forbidden|admin/i.test(lastErrorMsg)) {
              adminLostDuringAdd = true;
            }
          }
        }

        if (added) {
          delete pendingMap[item.canonicalKey];
          addedBack.push({ ...item, memberJid: addedJid });
          auditEntries.push({
            id: `ma_add_${item.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            groupJid,
            canonicalKey: item.canonicalKey,
            memberJid: addedJid,
            displayName: item.displayName,
            action: 're_added',
            reason: item.reason,
            actorJid: item.actorJid,
            inGroupBefore: false,
            timestamp: new Date().toISOString(),
            detail: `Added back automatically after countdown (status=${lastStatus ?? 200}, spaced ${MUTE_READD_SPACE_MS}ms)`,
          });
          await this.persistGroupPendingReAdds(groupJid, pendingMap);
        } else if (permanentPrivacyBlock || attemptNum >= MUTE_READD_MAX_ATTEMPTS || adminLostDuringAdd) {
          delete pendingMap[item.canonicalKey];
          failedFinal.push({ ...item, memberJid: pnCandidate || item.memberJid });
          await this.persistGroupPendingReAdds(groupJid, pendingMap);
        } else {
          // Transient error (e.g. 408 / network): keep in MongoDB and retry in 5 seconds!
          pendingMap[item.canonicalKey] = {
            ...item,
            attempts: attemptNum,
            executeAtMs: Date.now() + 5_000,
            lastLoggedSecond: 5,
          };
          console.log(
            `[PHANTOM][re-add] ${groupName} · Will retry ${item.displayName} in 5s (status=${lastStatus ?? 'err'} ${lastErrorMsg})`
          );
          await this.persistGroupPendingReAdds(groupJid, pendingMap);
        }

        // Space out adds so WhatsApp never rejects bulk re-adds (e.g. 30+ members)
        if (i < stillDue.length - 1) {
          await new Promise((r) => setTimeout(r, MUTE_READD_SPACE_MS));
        }
      }

      if (adminLostDuringAdd) {
        const ownerDm = normalizeOwnerDmJid(sock.user?.id);
        const ownerLid = normalizeOwnerDmJid((sock.user as { lid?: string } | undefined)?.lid);
        const dmTarget = ownerDm || ownerLid;
        if (dmTarget) {
          await sock
            .sendMessage(dmTarget, {
              text: `⚠️ Could not automatically add unmuted member(s) back to *${groupName}* because your account is missing WhatsApp group admin permission.`,
            })
            .catch(() => undefined);
        }
      }

      if (addedBack.length > 0) {
        this.groupMetadataCache.invalidate(groupJid);
      }

      // Send invite link DM for users blocked by privacy settings
      const failedInviteSent: string[] = [];
      const failedNoLink: string[] = [];
      if (failedFinal.length > 0) {
        let inviteUrl: string | null = null;
        try {
          const code = await sock.groupInviteCode(groupJid);
          if (code) inviteUrl = `https://chat.whatsapp.com/${code}`;
        } catch {
          inviteUrl = null;
        }
        for (const item of failedFinal) {
          if (!inviteUrl) {
            failedNoLink.push(item.memberJid);
            auditEntries.push({
              id: `ma_fail_${item.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              groupJid,
              canonicalKey: item.canonicalKey,
              memberJid: item.memberJid,
              displayName: item.displayName,
              action: 're_add_failed',
              reason: item.reason,
              actorJid: item.actorJid,
              inGroupBefore: false,
              timestamp: new Date().toISOString(),
              detail: 'Could not add back directly or fetch invite link',
            });
            continue;
          }
          try {
            await sock.sendMessage(item.memberJid, {
              text: `🔊 You have been unmuted in *${groupName}*! I couldn't add you back directly because of WhatsApp privacy settings — use this link to rejoin and talk/type 👄:\n${inviteUrl}`,
            });
            failedInviteSent.push(item.memberJid);
            auditEntries.push({
              id: `ma_inv_${item.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              groupJid,
              canonicalKey: item.canonicalKey,
              memberJid: item.memberJid,
              displayName: item.displayName,
              action: 're_add_invite_sent',
              reason: item.reason,
              actorJid: item.actorJid,
              inGroupBefore: false,
              timestamp: new Date().toISOString(),
              detail: 'Privacy blocked direct add; sent invite link via DM',
            });
          } catch {
            failedNoLink.push(item.memberJid);
            auditEntries.push({
              id: `ma_fail_${item.canonicalKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              groupJid,
              canonicalKey: item.canonicalKey,
              memberJid: item.memberJid,
              displayName: item.displayName,
              action: 're_add_failed',
              reason: item.reason,
              actorJid: item.actorJid,
              inGroupBefore: false,
              timestamp: new Date().toISOString(),
              detail: 'Direct add and invite DM both failed',
            });
          }
        }
      }

      if (auditEntries.length > 0) {
        await appendSharedGroupMuteAudit(groupJid, auditEntries).catch(() => undefined);
      }

      // Greet everyone AFTER they are back in the group (tagged in chunks of up to 20)!
      const wasLateSleep = stillDue.some((d) => d.wasLateSleep);
      const greetingMessages = buildMuteUnmutedBatchMessages({
        alreadyInGroup: alreadyBack.map((x) => x.memberJid),
        addedBack: addedBack.map((x) => x.memberJid),
        failedInviteSent,
        failedNoLink,
        wasLateSleep,
      });
      for (const gm of greetingMessages) {
        await sock
          .sendMessage(groupJid, { text: gm.text, mentions: gm.mentions })
          .catch((err) => {
            console.warn('[PHANTOM][re-add] failed sending welcome-back greeting:', {
              groupJid,
              error: err instanceof Error ? err.message : String(err),
            });
          });
      }

      const greetTargets = [...alreadyBack, ...addedBack];
      if (greetTargets.length > 0) {
        await this.recordMuteAuditInformed(
          groupJid,
          greetTargets.map((g) => ({
            canonicalKey: g.canonicalKey,
            memberJid: g.memberJid,
            displayName: g.displayName,
            inGroupBefore: alreadyBack.some((a) => a.canonicalKey === g.canonicalKey),
          })),
          greetTargets[0].actorJid,
          greetTargets[0].reason
        );
      }

      if (addedBack.length > 0 || alreadyBack.length > 0 || failedInviteSent.length > 0 || failedNoLink.length > 0) {
        this.pushGroupSecurityLog({
          groupJid,
          groupName,
          actorJid: stillDue[0].actorJid,
          action: 'unmute',
          detail: `Auto re-add complete (added: ${addedBack.length}, already back: ${alreadyBack.length}, invite DM: ${failedInviteSent.length}, failed: ${failedNoLink.length})`,
        });
      }
    } finally {
      this.muteReAddBusyGroups.delete(groupJid);
    }
  }

  private async tickGroupMutes(): Promise<void> {
    if (this.muteExpiryBusy || this.disposed) return;
    const sock = this.sock;
    if (!sock || !this.isSocketLive()) return;

    this.muteExpiryBusy = true;
    try {
      const nowMs = Date.now();

      // 1) Tick expired mutes — unmute immediately, greet in-group users, queue out-of-group users in MongoDB
      for (const [groupJid, map] of Object.entries(this.groupMutedMembers)) {
        try {
          if (!map || typeof map !== 'object') continue;
          const expiredKeys: string[] = [];
          let hasLate = false;
          for (const [key, rec] of Object.entries(map)) {
            if (!isMuteExpired(rec, nowMs)) continue;
            expiredKeys.push(key);
            const expMs = Date.parse(rec.expiresAt || '');
            if (Number.isFinite(expMs) && nowMs - expMs > MUTE_LATE_APOLOGY_MS) {
              hasLate = true;
            }
          }
          if (expiredKeys.length === 0) continue;

          const expireEventKey = `expire:${expiredKeys
            .map((k) => `${k}@${map[k]?.expiresAt || ''}`)
            .sort()
            .join(',')}`;
          const won = await claimRandomGroupAction({
            groupJid,
            kind: 'mute',
            eventKey: expireEventKey,
            ownerUid: this.ownerUid,
            ttlMs: 30_000,
          });
          if (!won) continue;

          const reply = await this.executeUnmuteByKeys({
            sock,
            groupJid,
            groupName: this.groupNames.get(groupJid) || groupJid,
            canonicalKeys: expiredKeys,
            actorJid: 'system',
            reason: 'time_expired',
            wasLateSleep: hasLate,
          });
          if (reply.text) {
            await sock
              .sendMessage(groupJid, { text: reply.text, mentions: reply.mentions })
              .catch((err) => {
                console.warn('[PHANTOM][mute] failed to send expiry unmute notice to group:', {
                  groupJid,
                  error: err instanceof Error ? err.message : String(err),
                });
              });
            await this.recordMuteAuditInformed(groupJid, reply.informedTargets, 'system', 'time_expired');
          }
        } catch (err) {
          console.error('[PHANTOM][mute] expiry tick failed for group:', {
            groupJid,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Legacy pendingReAdds 1-second loop removed: timer-only mute no longer kicks/re-adds members.
    } finally {
      this.muteExpiryBusy = false;
    }
  }

  /**
   * Sends a plain WhatsApp text message through this user's own live Baileys socket.
   * Used by admin direct-message / broadcast jobs (zero database persistence).
   */
  public async sendDirectTextMessage(phoneOrJid: string, text: string): Promise<void> {
    const cleanText = text.trim();
    if (!cleanText) {
      throw new Error('Message cannot be empty.');
    }
    const sock = this.sock;
    if (!sock || !this.isSocketLive() || this.status !== 'connected') {
      throw new Error('Your WhatsApp bot is not connected right now. Please link or reconnect it first.');
    }

    const raw = phoneOrJid.trim();
    let targetJid = '';
    if (raw.includes('@')) {
      targetJid = raw;
    } else {
      let digits = raw.replace(/\D/g, '');
      if (digits.length === 11 && digits.startsWith('0')) {
        digits = `234${digits.slice(1)}`;
      }
      if (digits.length < 7 || digits.length > 16) {
        throw new Error('Invalid phone number.');
      }
      targetJid = `${digits}@s.whatsapp.net`;
      try {
        const lookup = await sock.onWhatsApp(targetJid);
        if (Array.isArray(lookup) && lookup[0]?.exists && lookup[0]?.jid) {
          targetJid = lookup[0].jid;
        }
      } catch {
        // Fallback to standard JID format if lookup fails transiently
      }
    }

    const payload = await buildWhatsAppTextPayload(cleanText, {
      uploadImage: sock.waUploadToServer,
      baseOrigin: getRegisteredPrimaryOrigin(),
    });
    const sent = await sock.sendMessage(targetJid, payload);
    const sentId = sent?.key?.id;
    if (sentId) {
      this.sendSentIds.add(sentId);
      if (this.sendSentIds.size > 500) {
        const oldest = this.sendSentIds.values().next().value;
        if (oldest) this.sendSentIds.delete(oldest);
      }
    }
  }

  public isBroadcastSocketLive(): boolean {
    return Boolean(this.sock && this.isSocketLive() && this.status === 'connected');
  }

  private getOwnBroadcastKeys(): Set<string> {
    const ownerDmNorm = normalizeOwnerDmJid(this.sock?.user?.id || this.connectedUser?.jid);
    const ownerLidNorm = normalizeOwnerDmJid(
      (this.sock?.user as { lid?: string } | undefined)?.lid
    );
    const ownKeys = new Set<string>();
    if (ownerDmNorm) {
      const k = normalizeBroadcastKey(ownerDmNorm);
      if (k) {
        ownKeys.add(k);
        const digits = k.endsWith('@s.whatsapp.net') ? k.split('@')[0] : '';
        if (digits) ownKeys.add(digits);
      }
    }
    if (ownerLidNorm) {
      const k = normalizeBroadcastKey(ownerLidNorm);
      if (k) ownKeys.add(k);
    }
    return ownKeys;
  }

  private resolveCanonicalDirectJid(rawJid: string): string {
    const norm = normalizeOwnerDmJid(rawJid);
    if (norm && norm.endsWith('@lid')) {
      const mapped = this.lidToPn.get(norm);
      if (mapped && mapped.endsWith('@s.whatsapp.net')) return mapped;
    }
    return norm || rawJid;
  }

  private recordDirectChat(
    rawJid?: string | null,
    opts?: { timestampMs?: number; nameHint?: string; pushName?: string }
  ): void {
    const trimmed = String(rawJid || '').trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (
      lower.endsWith('@g.us') ||
      lower.endsWith('@newsletter') ||
      lower.endsWith('@broadcast') ||
      lower === 'status@broadcast'
    ) {
      return;
    }
    const norm = normalizeOwnerDmJid(trimmed);
    if (!norm) return;
    const rawKey = normalizeBroadcastKey(norm);
    if (!rawKey) return;
    const canonical = this.resolveCanonicalDirectJid(norm);
    const key = normalizeBroadcastKey(canonical) || rawKey;

    const oldLidMeta = key !== rawKey ? this.knownDirectChats.get(rawKey) : undefined;
    const existing = this.knownDirectChats.get(key) ?? oldLidMeta;
    const nextTs = Number(opts?.timestampMs || 0) || 0;
    const nameHint = opts?.nameHint?.trim() || existing?.nameHint;
    const pushName = opts?.pushName?.trim() || existing?.pushName;
    const nextLastChatAt = Math.max(existing?.lastChatAt || 0, oldLidMeta?.lastChatAt || 0, nextTs);
    const changed =
      !this.knownDirectChats.has(key) ||
      Boolean(oldLidMeta) ||
      existing?.lastChatAt !== nextLastChatAt ||
      (nameHint || '') !== (existing?.nameHint || '') ||
      (pushName || '') !== (existing?.pushName || '');
    // Never evict or delete any unique 1-on-1 chat record; collapse @lid alias into canonical key.
    if (oldLidMeta && key !== rawKey) {
      this.knownDirectChats.delete(rawKey);
    }
    this.knownDirectChats.set(key, {
      lastChatAt: nextLastChatAt,
      ...(nameHint ? { nameHint } : {}),
      ...(pushName ? { pushName } : {}),
    });
    if (changed) {
      this.schedulePersistContacts();
      if (this.ownerUid) {
        const entry = this.lookupContactForSender(rawKey, canonical);
        userDirectoryStore.upsertBatch(
          this.ownerUid,
          [
            {
              jid: canonical,
              rawJid: rawKey !== key ? rawKey : undefined,
              name: entry?.name?.trim() || nameHint,
              username: entry?.username?.trim() || entry?.notify?.trim() || pushName,
              phone: extractDirectUserPhone(canonical),
              lastChatAt: nextLastChatAt,
            },
          ],
          { excludeKeys: this.getOwnBroadcastKeys() }
        );
      }
    }
  }

  private getCachedBroadcastAvatar(jid: string): string | null | undefined {
    const key = normalizeBroadcastKey(jid);
    const cached = this.broadcastAvatarCache.get(key);
    if (!cached) return undefined;
    const ttlMs = cached.url ? 6 * 60 * 60_000 : 30 * 60_000;
    if (Date.now() - cached.fetchedAtMs > ttlMs) return undefined;
    return cached.url;
  }

  /**
   * Collects live in-memory 1-on-1 chats (knownDirectChats + msgStore) using strict
   * 3-source display name priority: saved contact name -> username/display name -> phone.
   */
  private getLiveDirectChatOverlay(): BroadcastAudienceDirect[] {
    const ownKeys = this.getOwnBroadcastKeys();
    const isExcluded = (raw: string): boolean => {
      const lower = raw.trim().toLowerCase();
      if (!lower) return true;
      if (
        lower.endsWith('@g.us') ||
        lower.endsWith('@newsletter') ||
        lower.endsWith('@broadcast') ||
        lower === 'status@broadcast'
      ) {
        return true;
      }
      const key = normalizeBroadcastKey(lower);
      return !key || ownKeys.has(key);
    };

    const buildItem = (
      rawJid: string,
      lastChatAt: number,
      nameHint?: string,
      pushName?: string
    ): BroadcastAudienceDirect | null => {
      if (!rawJid || isExcluded(rawJid)) return null;
      const canonical = this.resolveCanonicalDirectJid(rawJid);
      if (isExcluded(canonical)) return null;
      const entry = this.lookupContactForSender(rawJid, canonical);
      const phone = extractDirectUserPhone(canonical);
      const displayName = resolveDirectUserDisplayName({
        savedName: entry?.name?.trim() || nameHint?.trim(),
        username: entry?.username?.trim() || entry?.notify?.trim() || pushName?.trim(),
        phone,
        fallback: canonical,
      });

      return {
        jid: canonical,
        name: displayName || canonical,
        phone,
        hasChatted: true,
        ...(lastChatAt > 0 ? { lastChatAt } : {}),
        avatarUrl: this.getCachedBroadcastAvatar(canonical),
      };
    };

    const rawItems: BroadcastAudienceDirect[] = [];

    for (const [jidKey, meta] of this.knownDirectChats.entries()) {
      const item = buildItem(jidKey, meta.lastChatAt, meta.nameHint, meta.pushName);
      if (item) rawItems.push(item);
    }

    for (const msg of this.msgStore.values()) {
      const remoteJid = msg?.key?.remoteJid;
      if (!remoteJid || isExcluded(remoteJid)) continue;
      const tsMs = this.parseMessageTimestampMs(msg?.messageTimestamp) ?? 0;
      const item = buildItem(
        remoteJid,
        tsMs,
        undefined,
        !msg.key?.fromMe && msg.pushName ? msg.pushName : undefined
      );
      if (item) rawItems.push(item);
    }

    return dedupeDirectContacts(rawItems);
  }

  /**
   * Returns a paginated view of permanently stored 1-on-1 users from sharded MongoDB
   * merged with live session chats. Works even while disconnected and never deletes anyone.
   */
  public async getPermanentDirectUsersPage(params?: {
    offset?: number;
    limit?: number;
    search?: string;
  }): Promise<BroadcastDirectChatsPage> {
    const overlayItems = this.getLiveDirectChatOverlay();
    // Ensure any chats discovered from local disk cache / msgStore are also persisted forever
    if (overlayItems.length > 0) {
      await userDirectoryStore.ensureHydrated(this.ownerUid);
      const ownKeys = this.getOwnBroadcastKeys();
      userDirectoryStore.upsertBatch(
        this.ownerUid,
        overlayItems.map((item) => {
          const entry = this.lookupContactForSender(item.jid, item.jid);
          return {
            jid: item.jid,
            name: entry?.name?.trim() || undefined,
            username: entry?.username?.trim() || entry?.notify?.trim() || undefined,
            phone: item.phone || extractDirectUserPhone(item.jid),
            lastChatAt: item.lastChatAt || 0,
          };
        }),
        { excludeKeys: ownKeys }
      );
    }

    return userDirectoryStore.getPage({
      ownerUid: this.ownerUid,
      offset: params?.offset,
      limit: params?.limit,
      search: params?.search,
      connected: this.isBroadcastSocketLive(),
      overlayItems,
      resolveCanonicalJid: (jid) => this.resolveCanonicalDirectJid(jid),
      resolveAvatar: (jid) => this.getCachedBroadcastAvatar(jid),
      resolveName: (jid) => {
        const canonical = this.resolveCanonicalDirectJid(jid);
        const entry = this.lookupContactForSender(jid, canonical);
        const phone = extractDirectUserPhone(canonical);
        return {
          savedName: entry?.name?.trim(),
          username: entry?.username?.trim() || entry?.notify?.trim(),
          phone,
        };
      },
      excludeKeys: this.getOwnBroadcastKeys(),
    });
  }

  /**
   * Copies directly from the existing Groups state and cached group pictures (zero blocking reload).
   */
  public getBroadcastGroups(): BroadcastAudienceGroup[] {
    return this.groups
      .filter((g) => Boolean(g?.jid && g.jid.endsWith('@g.us')))
      .map((g) => ({
        jid: g.jid,
        subject: g.subject || g.jid,
        participantCount: g.participantCount || 0,
        isAdmin: Boolean(g.isAdmin),
        announce: Boolean(g.announce),
        pictureUrl: g.pictureUrl ?? this.groupPictureCache.get(g.jid)?.url ?? null,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject));
  }

  /**
   * Safely fetches up to 5 lightweight 'preview' profile picture URLs per call with caching.
   */
  public async fetchBroadcastProfilePictures(
    jids: string[]
  ): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    const batch = Array.from(
      new Set(
        jids
          .map((raw) => String(raw || '').trim())
          .filter(Boolean)
      )
    ).slice(0, BROADCAST_AVATAR_BATCH_SIZE);

    const sock = this.sock;
    const live = Boolean(sock && this.isSocketLive() && this.status === 'connected');

    for (let i = 0; i < batch.length; i += 1) {
      const jid = batch[i];
      const key = normalizeBroadcastKey(jid);
      if (!key) {
        out[jid] = null;
        continue;
      }
      const cached = this.broadcastAvatarCache.get(key);
      if (cached) {
        const ttlMs = cached.url ? 6 * 60 * 60_000 : 30 * 60_000;
        if (Date.now() - cached.fetchedAtMs <= ttlMs) {
          out[jid] = cached.url;
          continue;
        }
      }
      if (!live || !sock) {
        out[jid] = null;
        continue;
      }
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      try {
        const url = await sock.profilePictureUrl(jid, 'preview');
        const resolved = typeof url === 'string' && url.trim() ? url.trim() : null;
        this.broadcastAvatarCache.set(key, { url: resolved, fetchedAtMs: Date.now() });
        out[jid] = resolved;
      } catch {
        // 404 / hidden privacy setting -> cache null so we don't keep retrying
        this.broadcastAvatarCache.set(key, { url: null, fetchedAtMs: Date.now() });
        out[jid] = null;
      }
    }

    return out;
  }

  /**
   * T-10s pre-send lock: strictly REDUCES the user's saved selection.
   * Never adds contacts or groups that were not saved before the lock.
   */
  public async prepareBroadcastRecipients(
    direct: BroadcastRecipientItem[],
    groups: BroadcastRecipientItem[]
  ): Promise<{
    valid: BroadcastRecipientItem[];
    skipped: BroadcastSkippedItem[];
  }> {
    const valid: BroadcastRecipientItem[] = [];
    const skipped: BroadcastSkippedItem[] = [];
    const seen = new Set<string>();

    const sock = this.sock;
    const ownerDmNorm = normalizeOwnerDmJid(sock?.user?.id || this.connectedUser?.jid);
    const ownerLidNorm = normalizeOwnerDmJid(
      (sock?.user as { lid?: string } | undefined)?.lid
    );
    const ownKeys = new Set<string>();
    if (ownerDmNorm) ownKeys.add(normalizeBroadcastKey(ownerDmNorm));
    if (ownerLidNorm) ownKeys.add(normalizeBroadcastKey(ownerLidNorm));

    // Safely load user's own WhatsApp blocklist so blocked numbers are skipped cleanly
    const blockedKeys = new Set<string>();
    if (sock && this.isSocketLive()) {
      try {
        const list = await sock.fetchBlocklist();
        if (Array.isArray(list)) {
          for (const raw of list) {
            const norm = normalizeOwnerDmJid(raw);
            if (norm) {
              blockedKeys.add(normalizeBroadcastKey(norm));
              const mapped = this.lidToPn.get(norm);
              if (mapped) blockedKeys.add(normalizeBroadcastKey(mapped));
            }
          }
        }
      } catch (err) {
        console.warn('[broadcast] fetchBlocklist skipped:', err instanceof Error ? err.message : String(err));
      }
    }

    for (const item of direct) {
      const rawNorm = normalizeOwnerDmJid(item.jid);
      const canonical =
        rawNorm && rawNorm.endsWith('@lid')
          ? this.lidToPn.get(rawNorm) || rawNorm
          : rawNorm || item.jid;
      const key = normalizeBroadcastKey(canonical);
      if (!key) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'direct', reason: 'Invalid contact' });
        continue;
      }
      if (ownKeys.has(key)) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'direct', reason: 'Own number' });
        continue;
      }
      if (blockedKeys.has(key) || (rawNorm && blockedKeys.has(normalizeBroadcastKey(rawNorm)))) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'direct', reason: 'Blocked contact' });
        continue;
      }
      if (seen.has(key)) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'direct', reason: 'Duplicate contact' });
        continue;
      }
      seen.add(key);
      valid.push({ ...item, jid: canonical, kind: 'direct' });
    }

    // Refresh groups snapshot if live so left groups or newly restricted groups are filtered out
    const groupsMap = new Map<string, WhatsAppGroupSummary>();
    if (sock && this.isSocketLive() && groups.length > 0) {
      try {
        await this.refreshGroups();
      } catch {
        // Fall back to cached group summaries if socket stayed live
      }
      if (!this.isSocketLive()) {
        // Return current valid direct recipients; broadcastService checks isSocketLive() and pauses cleanly
        return { valid, skipped };
      }
    }
    for (const g of this.groups) {
      if (g?.jid) groupsMap.set(normalizeBroadcastKey(g.jid), g);
    }

    for (const item of groups) {
      const key = normalizeBroadcastKey(item.jid);
      if (!key || !key.endsWith('@g.us')) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'group', reason: 'Invalid group' });
        continue;
      }
      if (seen.has(key)) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'group', reason: 'Duplicate group' });
        continue;
      }
      const liveGroup = groupsMap.get(key);
      if (!liveGroup) {
        skipped.push({ jid: item.jid, name: item.name || item.jid, kind: 'group', reason: 'No longer in group' });
        continue;
      }
      if (liveGroup.announce && !liveGroup.isAdmin) {
        skipped.push({ jid: item.jid, name: liveGroup.subject || item.name, kind: 'group', reason: 'Admins only' });
        continue;
      }
      seen.add(key);
      valid.push({ ...item, jid: liveGroup.jid, name: liveGroup.subject || item.name, kind: 'group' });
    }

    return { valid, skipped };
  }

  public async sendBroadcastText(jid: string, text: string): Promise<void> {
    const cleanText = text.trim();
    if (!cleanText) throw new Error('Message cannot be empty.');
    const sock = this.sock;
    if (!sock || !this.isSocketLive() || this.status !== 'connected') {
      throw new Error('WhatsApp is disconnected.');
    }
    const sent = await sock.sendMessage(jid, { text: cleanText });
    const sentId = sent?.key?.id;
    if (sentId) {
      this.sendSentIds.add(sentId);
      if (this.sendSentIds.size > 500) {
        const oldest = this.sendSentIds.values().next().value;
        if (oldest) this.sendSentIds.delete(oldest);
      }
    }
  }

  private stopFakeOnlineLoop(): void {
    if (this.fakeOnlineTimer) {
      clearInterval(this.fakeOnlineTimer);
      this.fakeOnlineTimer = null;
    }
    if (this.fakeOnlineBurstTimers.length > 0) {
      for (const t of this.fakeOnlineBurstTimers) {
        clearTimeout(t);
      }
      this.fakeOnlineBurstTimers = [];
    }
  }

  private async syncFakeOnlinePresence(
    sock: WASocket,
    force = false,
    fullSession = false
  ): Promise<void> {
    const wsOpen = Boolean((sock as { ws?: { isOpen?: boolean } }).ws?.isOpen);
    if (
      this.disposed ||
      this.manualDisconnect ||
      this.sock !== sock ||
      !wsOpen ||
      !this.fakeTypingConfig.onlineEnabled
    ) {
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastFakeOnlinePingMs < FAKE_ONLINE_THROTTLE_MS) {
      return;
    }
    this.lastFakeOnlinePingMs = now;
    try {
      const rawSendNode = (sock as unknown as {
        sendNode?: (frame: { tag: string; attrs: Record<string, string> }) => Promise<void>;
      }).sendNode;
      if (!fullSession && typeof rawSendNode === 'function') {
        // Lightweight presence heartbeat: sends <presence type="available"/> WITHOUT re-firing sendUnifiedSession()
        const attrs: Record<string, string> = { type: 'available' };
        const pushName = sock.user?.name?.replace(/@/g, '');
        if (pushName) {
          attrs.name = pushName;
        }
        await rawSendNode({ tag: 'presence', attrs });
      } else {
        await sock.sendPresenceUpdate('available');
      }
    } catch (err) {
      if (now - this.lastFakeOnlineWarnMs > 30_000) {
        this.lastFakeOnlineWarnMs = now;
        console.warn('[PHANTOM][fake-online] presence push failed:', {
          uid: this.ownerUid,
          fullSession,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private startFakeOnlineLoop(sock: WASocket, mySeq: number, fullConnectPulse = false): void {
    this.stopFakeOnlineLoop();
    if (!this.fakeTypingConfig.onlineEnabled || this.disposed || this.manualDisconnect) {
      return;
    }
    // Immediate assertion + short burst (1.5s, 4s) to beat any post-connect/phone 'unavailable' race
    void this.syncFakeOnlinePresence(sock, true, fullConnectPulse);
    for (const delayMs of [1_500, 4_000]) {
      const burstTimer = setTimeout(() => {
        if (
          mySeq !== this.sessionSeq ||
          this.disposed ||
          this.manualDisconnect ||
          this.sock !== sock ||
          !this.fakeTypingConfig.onlineEnabled
        ) {
          return;
        }
        void this.syncFakeOnlinePresence(sock, true, false);
      }, delayMs);
      if (typeof burstTimer.unref === 'function') {
        burstTimer.unref();
      }
      this.fakeOnlineBurstTimers.push(burstTimer);
    }

    this.fakeOnlineTimer = setInterval(() => {
      if (
        mySeq !== this.sessionSeq ||
        this.disposed ||
        this.manualDisconnect ||
        this.sock !== sock ||
        !this.fakeTypingConfig.onlineEnabled
      ) {
        this.stopFakeOnlineLoop();
        return;
      }
      void this.syncFakeOnlinePresence(sock, true, false);
    }, FAKE_ONLINE_KEEPALIVE_MS);
    if (typeof this.fakeOnlineTimer.unref === 'function') {
      this.fakeOnlineTimer.unref();
    }
  }

  public async updateFakeTyping(
    patch: Partial<FakeTypingConfig>
  ): Promise<WhatsAppStateSnapshot> {
    const prevOnline = this.fakeTypingConfig.onlineEnabled;
    this.fakeTypingConfig = applyFakeTypingPatch(this.fakeTypingConfig, patch);
    const nextOnline = this.fakeTypingConfig.onlineEnabled;

    if (prevOnline !== nextOnline) {
      if (nextOnline) {
        if (this.sock && (this.sock as { ws?: { isOpen?: boolean } }).ws?.isOpen) {
          this.startFakeOnlineLoop(this.sock, this.sessionSeq, true);
        }
      } else {
        this.stopFakeOnlineLoop();
        this.lastFakeOnlinePingMs = 0;
        if (this.sock && (this.sock as { ws?: { isOpen?: boolean } }).ws?.isOpen) {
          try {
            await this.sock.sendPresenceUpdate('unavailable');
          } catch (err) {
            console.warn('[PHANTOM][fake-online] unavailable push failed:', {
              uid: this.ownerUid,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }
    }

    await saveUserBotConfigPatch(this.ownerUid, {
      fakeTypingConfig: this.fakeTypingConfig,
    });
    this.emitState();
    return this.getSnapshot();
  }

  public async updateNewYearWish(
    patch: Partial<NewYearWishConfig>
  ): Promise<WhatsAppStateSnapshot> {
    this.newYearWishConfig = sanitizeNewYearWishConfig({
      ...this.newYearWishConfig,
      ...patch,
    });
    await saveUserBotConfigPatch(this.ownerUid, {
      newYearWishConfig: this.newYearWishConfig,
    });
    this.emitState();
    return this.getSnapshot();
  }

  public async resetNewYearWishSentHistory(): Promise<number> {
    const clearedCount = this.newYearWishSentContacts.size;
    this.newYearWishSentContacts.clear();
    this.newYearWishClaimedContacts.clear();
    await saveUserBotConfigPatch(this.ownerUid, {
      newYearWishSentJids2027: [],
      newYearWishSentJids2027V2: [],
    });
    return clearedCount;
  }

  private resolveNewYearWishContactKeys(rawChatJid: string): {
    primaryKey: string;
    altKey: string | null;
  } {
    const primaryKey = (normalizeOwnerDmJid(rawChatJid) || rawChatJid).trim().toLowerCase();
    const mappedPn = this.lidToPn.get(rawChatJid) || this.lidToPn.get(primaryKey) || null;
    const altKey = mappedPn
      ? (normalizeOwnerDmJid(mappedPn) || mappedPn).trim().toLowerCase()
      : null;
    return {
      primaryKey,
      altKey: altKey && altKey !== primaryKey ? altKey : null,
    };
  }

  private maybeTriggerNewYearAutoWish(
    sock: WASocket,
    msg: WAMessage,
    rawChatJid: string,
    text: string
  ): void {
    if (!this.newYearWishConfig.enabled) return;
    if (!isOneOnOneWishCandidateJid(rawChatJid)) return;
    if (!hasNewYearWishKeywordHint(text)) return;
    if (this.newYearWishActiveCount >= MAX_CONCURRENT_NEW_YEAR_WISHES) return;

    const { primaryKey, altKey } = this.resolveNewYearWishContactKeys(rawChatJid);
    // "Grab first" synchronous duplicate lock BEFORE any async AI/send work
    if (
      this.newYearWishSentContacts.has(primaryKey) ||
      this.newYearWishClaimedContacts.has(primaryKey) ||
      (altKey &&
        (this.newYearWishSentContacts.has(altKey) ||
          this.newYearWishClaimedContacts.has(altKey)))
    ) {
      return;
    }

    this.newYearWishClaimedContacts.add(primaryKey);
    if (altKey) this.newYearWishClaimedContacts.add(altKey);

    // Run truly in parallel per contact (never queued behind another contact's 5-step animation)
    void this.runNewYearAutoWishFlow(sock, msg, rawChatJid, primaryKey, altKey, text);
  }

  private async runNewYearAutoWishFlow(
    sock: WASocket,
    msg: WAMessage,
    rawChatJid: string,
    primaryKey: string,
    altKey: string | null,
    text: string
  ): Promise<void> {
    this.newYearWishActiveCount += 1;
    try {
      const season = await getSeasonUpdateState().catch(() => null);
      if (!season || !season.enabled || season.activeUpdate.style !== 'newyear') {
        return;
      }

      // Instant fast-path: obvious wishes skip AI wait completely so the card sends in milliseconds!
      // Ambiguous phrases ("may your new year be blessed", etc.) still use fast AI verification.
      const isWish = isLikelyObviousNewYearWish(text)
        ? true
        : await verifyNewYearWishWithAi(text, isLikelyObviousNewYearWish);
      if (!isWish) return;

      if (!this.isSocketLive() || this.sock !== sock || this.disposed) return;

      // Mark sent once per contact for 2027 BEFORE sending so mid-animation texts never double-send
      this.newYearWishSentContacts.add(primaryKey);
      if (altKey) this.newYearWishSentContacts.add(altKey);
      void saveUserBotConfigPatch(this.ownerUid, {
        newYearWishSentJids2027V2: Array.from(this.newYearWishSentContacts).slice(-2000),
      }).catch(() => {});

      const { loopMp4, cardJpg, thumbJpg } = await loadNewYear2027MediaBuffers();
      const steps = buildNewYearWishSteps(msg.pushName);
      if (steps.length === 0) return;

      let sent: WAMessage | undefined;
      let mediaKind: 'video' | 'image' | null = null;

      // Primary: ultra-light 98KB Constrained-Baseline MP4 GIF loop + crisp 11KB thumbnail + exact 480x360/2s dims
      if (loopMp4) {
        try {
          sent = await sock.sendMessage(
            rawChatJid,
            {
              video: loopMp4,
              gifPlayback: true,
              mimetype: 'video/mp4',
              width: 480,
              height: 360,
              seconds: 2,
              ...(thumbJpg ? { jpegThumbnail: thumbJpg } : {}),
              caption: steps[0],
            } as AnyMessageContent,
            { quoted: msg }
          );
          if (sent?.key?.id) {
            mediaKind = 'video';
          }
        } catch (err) {
          console.warn('[PHANTOM][newyear-wish] animated clip send failed, trying instant image:', {
            uid: this.ownerUid,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Guaranteed ultra-fast fallback: 71KB crisp glowing 2027 JPEG auto-loads instantaneously
      if (!sent?.key?.id && cardJpg) {
        sent = await sock.sendMessage(
          rawChatJid,
          {
            image: cardJpg,
            mimetype: 'image/jpeg',
            width: 800,
            height: 600,
            ...(thumbJpg ? { jpegThumbnail: thumbJpg } : {}),
            caption: steps[0],
          } as AnyMessageContent,
          { quoted: msg }
        );
        if (sent?.key?.id) {
          mediaKind = 'image';
        }
      }

      // Last-resort text fallback if media files were missing
      if (!sent?.key?.id || !mediaKind) {
        await sock.sendMessage(
          rawChatJid,
          { text: steps[steps.length - 1] },
          { quoted: msg }
        );
        return;
      }

      // Edit caption in place using Baileys v7's official editCaption API (exact WhatsApp Web wire format!)
      // Spread across 8 seconds total (4 edits x 2s) with one retry per step so it ALWAYS finishes cleanly.
      const editKey = {
        ...sent.key,
        remoteJid: sent.key.remoteJid || rawChatJid,
        fromMe: true,
      };
      for (let i = 1; i < steps.length; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, NEW_YEAR_WISH_EDIT_DELAY_MS));
        if (!this.isSocketLive() || this.sock !== sock || this.disposed) break;

        const nextCaption = steps[i];
        let editedOk = false;
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          try {
            await sock.sendMessage(editKey.remoteJid, {
              editCaption: {
                key: editKey,
                mediaType: mediaKind,
                caption: nextCaption,
              },
            } as AnyMessageContent);
            editedOk = true;
            break;
          } catch (editErr) {
            console.warn('[PHANTOM][newyear-wish] caption edit step error:', {
              uid: this.ownerUid,
              step: i + 1,
              attempt,
              mediaKind,
              error: editErr instanceof Error ? editErr.message : String(editErr),
            });
            if (attempt < 2) {
              await new Promise((resolve) => setTimeout(resolve, 750));
            }
          }
        }
        // Even if one intermediate edit hiccups, keep going so the final wish still arrives!
        if (!editedOk && i < steps.length - 1) {
          continue;
        }
      }
    } catch (err) {
      console.warn('[PHANTOM][newyear-wish] flow error:', {
        uid: this.ownerUid,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.newYearWishActiveCount = Math.max(0, this.newYearWishActiveCount - 1);
      this.newYearWishClaimedContacts.delete(primaryKey);
      if (altKey) this.newYearWishClaimedContacts.delete(altKey);
    }
  }

  private collectOwnerIdentityJids(sock: WASocket): Set<string> {
    const ownerJids = new Set<string>();
    const addVariants = (raw: string | undefined | null) => {
      if (!raw) return;
      const norm = normalizeParticipantId(normalizeOwnerDmJid(raw) || raw);
      if (norm) ownerJids.add(norm);
      const rawNorm = normalizeParticipantId(raw);
      if (rawNorm) ownerJids.add(rawNorm);
      const dmNorm = normalizeOwnerDmJid(raw);
      if (dmNorm) ownerJids.add(dmNorm);
    };

    addVariants(sock.user?.id);
    addVariants((sock.user as { lid?: string } | undefined)?.lid);
    addVariants(this.connectedUser?.jid);

    // Cross-match known LID <-> PN mappings so group mentions/replies match either form
    const initial = Array.from(ownerJids);
    for (const id of initial) {
      const mappedPn = this.lidToPn.get(id);
      if (mappedPn) addVariants(mappedPn);
    }
    if (this.lidToPn.size > 0) {
      for (const [lid, pn] of this.lidToPn.entries()) {
        const lidNorm = normalizeParticipantId(lid);
        const pnNorm = normalizeParticipantId(pn);
        if ((lidNorm && ownerJids.has(lidNorm)) || (pnNorm && ownerJids.has(pnNorm))) {
          addVariants(lid);
          addVariants(pn);
        }
      }
    }

    return ownerJids;
  }

  private async sendPresenceWithRetry(
    sock: WASocket,
    state: 'composing' | 'paused',
    chatJid: string
  ): Promise<string | null> {
    if (this.disposed || !this.isSocketLive() || this.sock !== sock) return null;
    try {
      await sock.sendPresenceUpdate(state, chatJid);
      return chatJid;
    } catch (firstErr) {
      if (state === 'paused') return null;
      const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      // Transient cold-start / fresh @lid presence failure: retry once quickly, then try PN fallback if known
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 600);
        if (typeof t.unref === 'function') t.unref();
      });
      if (this.disposed || !this.isSocketLive() || this.sock !== sock) return null;
      try {
        await sock.sendPresenceUpdate(state, chatJid);
        return chatJid;
      } catch (retryErr) {
        const chatNorm = normalizeParticipantId(chatJid);
        const fallbackPn =
          chatJid.endsWith('@lid') && chatNorm ? this.lidToPn.get(chatNorm) ?? null : null;
        if (fallbackPn && fallbackPn !== chatJid) {
          try {
            await sock.sendPresenceUpdate(state, fallbackPn);
            return fallbackPn;
          } catch (fbErr) {
            console.warn('[PHANTOM][fake-typing] presence failed (primary + PN fallback):', {
              chatJid,
              fallbackPn,
              firstError: firstMsg,
              retryError: retryErr instanceof Error ? retryErr.message : String(retryErr),
              fallbackError: fbErr instanceof Error ? fbErr.message : String(fbErr),
            });
            return null;
          }
        }
        console.warn('[PHANTOM][fake-typing] composing presence failed:', {
          chatJid,
          firstError: firstMsg,
          retryError: retryErr instanceof Error ? retryErr.message : String(retryErr),
        });
        return null;
      }
    }
  }

  private runFakeTypingPulse(sock: WASocket, chatJid: string): Promise<void> {
    if (
      this.disposed ||
      !this.isSocketLive() ||
      this.sock !== sock ||
      !this.fakeTypingConfig.onlineEnabled ||
      !this.fakeTypingConfig.enabled
    ) {
      return Promise.resolve();
    }
    const durationMs = pickFakeTypingDurationMs();
    const { firstHalfMs, breakMs, secondHalfMs } = splitFakeTypingDuration(durationMs);
    const desiredEndAtMs = Date.now() + durationMs + breakMs;

    // Coordinate overlapping triggers on the same chat so an earlier pulse never sends 'paused' mid-way
    const existing = this.fakeTypingActivePulses.get(chatJid);
    if (existing) {
      existing.targetEndAtMs = Math.max(existing.targetEndAtMs, desiredEndAtMs);
      return existing.promise;
    }

    let resolveMidpoint!: () => void;
    const midpointPromise = new Promise<void>((resolve) => {
      resolveMidpoint = resolve;
    });

    const pulseState = {
      targetEndAtMs: desiredEndAtMs,
      activeJid: chatJid,
      promise: Promise.resolve(),
      midpointPromise,
      resolveMidpoint,
      midpointReached: false,
    };

    const signalMidpoint = () => {
      if (!pulseState.midpointReached) {
        pulseState.midpointReached = true;
        pulseState.resolveMidpoint();
      }
    };

    const sleepChunk = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(0, ms));
        if (typeof t.unref === 'function') t.unref();
      });

    const runComposingSegment = async (segmentEndAtMs: number): Promise<boolean> => {
      while (
        !this.disposed &&
        this.isSocketLive() &&
        this.sock === sock &&
        this.fakeTypingConfig.onlineEnabled &&
        this.fakeTypingConfig.enabled
      ) {
        const remainingMs = segmentEndAtMs - Date.now();
        if (remainingMs <= 0) return true;
        await sleepChunk(Math.min(FAKE_TYPING_KEEPALIVE_MS, remainingMs));
        if (
          this.disposed ||
          !this.isSocketLive() ||
          this.sock !== sock ||
          !this.fakeTypingConfig.onlineEnabled ||
          !this.fakeTypingConfig.enabled
        ) {
          return false;
        }
        // Refresh 'composing' every ~4s inside a half so WhatsApp never drops it early
        if (segmentEndAtMs - Date.now() > 800) {
          try {
            await sock.sendPresenceUpdate('composing', pulseState.activeJid);
          } catch (keepaliveErr) {
            console.warn('[PHANTOM][fake-typing] keepalive composing failed:', {
              chatJid: pulseState.activeJid,
              error: keepaliveErr instanceof Error ? keepaliveErr.message : String(keepaliveErr),
            });
          }
        }
      }
      return false;
    };

    const promise = (async () => {
      try {
        // First half: start composing
        const activeJid = await this.sendPresenceWithRetry(sock, 'composing', chatJid);
        if (!activeJid) {
          signalMidpoint();
          return;
        }
        pulseState.activeJid = activeJid;

        const firstOk = await runComposingSegment(Date.now() + firstHalfMs);
        if (!firstOk) {
          signalMidpoint();
          return;
        }

        // Single realistic midpoint break (30ms pause) — Auto-Reply sends right here!
        await this.sendPresenceWithRetry(sock, 'paused', pulseState.activeJid);
        signalMidpoint();
        await sleepChunk(breakMs);

        if (
          this.disposed ||
          !this.isSocketLive() ||
          this.sock !== sock ||
          !this.fakeTypingConfig.onlineEnabled ||
          !this.fakeTypingConfig.enabled
        ) {
          return;
        }

        // Second half: resume composing until the pulse (or any extended overlap) finishes
        await this.sendPresenceWithRetry(sock, 'composing', pulseState.activeJid);
        const secondEndAtMs = Math.max(Date.now() + secondHalfMs, pulseState.targetEndAtMs);
        let loopEnd = secondEndAtMs;
        while (await runComposingSegment(loopEnd)) {
          if (pulseState.targetEndAtMs > loopEnd + 200) {
            loopEnd = pulseState.targetEndAtMs;
          } else {
            break;
          }
        }

        if (!this.disposed && this.isSocketLive() && this.sock === sock) {
          await this.sendPresenceWithRetry(sock, 'paused', pulseState.activeJid);
          if (this.fakeTypingConfig.onlineEnabled) {
            void this.syncFakeOnlinePresence(sock, true, false);
          }
        }
      } finally {
        signalMidpoint();
        if (this.fakeTypingActivePulses.get(chatJid) === pulseState) {
          this.fakeTypingActivePulses.delete(chatJid);
        }
      }
    })();

    pulseState.promise = promise;
    this.fakeTypingActivePulses.set(chatJid, pulseState);
    return promise;
  }

  private enqueueFakeTypingForMessage(
    sock: WASocket,
    msg: WAMessage,
    chatJid: string,
    isGroup: boolean
  ): void {
    if (!this.fakeTypingConfig.onlineEnabled || !this.fakeTypingConfig.enabled || !chatJid) return;
    const msgId = msg.key?.id || '';
    if (msgId) {
      if (this.fakeTypingHandledMsgIds.has(msgId)) return;
      this.fakeTypingHandledMsgIds.add(msgId);
      if (this.fakeTypingHandledMsgIds.size > 2000) {
        const oldest = this.fakeTypingHandledMsgIds.values().next().value;
        if (oldest) this.fakeTypingHandledMsgIds.delete(oldest);
      }
    }

    const isChannelOrStatus =
      chatJid === 'status@broadcast' ||
      chatJid.endsWith('@broadcast') ||
      chatJid.endsWith('@newsletter');
    if (isChannelOrStatus) return;

    const inner = msg.message
      ? (unwrapContainer(msg.message as Record<string, unknown>) as Record<string, unknown> | null)
      : null;
    const hasReaction = Boolean(inner?.reactionMessage);
    const hasProtocol = Boolean(inner?.protocolMessage);
    const isIgnoredEvent = !inner || hasReaction || hasProtocol || Boolean(msg.messageStubType);
    const isSticker = Boolean(inner?.stickerMessage);

    let isReplyToOwner = false;
    let isMentionedOwner = false;
    let isTagAll = false;

    if (isGroup && !isIgnoredEvent) {
      const ownerJids = this.collectOwnerIdentityJids(sock);

      const quotedCtx = extractQuotedContext(msg.message);
      const storedOriginal = quotedCtx.stanzaId
        ? this.getStoredMessage(chatJid, quotedCtx.stanzaId)
        : null;
      if (storedOriginal?.key?.fromMe) {
        isReplyToOwner = true;
      } else {
        const quotedRaw = quotedCtx.participant ?? undefined;
        const quotedNorm = normalizeParticipantId(normalizeOwnerDmJid(quotedRaw) || quotedRaw);
        const quotedDm = normalizeOwnerDmJid(quotedRaw);
        if ((quotedNorm && ownerJids.has(quotedNorm)) || (quotedDm && ownerJids.has(quotedDm))) {
          isReplyToOwner = true;
        }
      }

      const mentionedJids = extractMentionedJids(msg.message);
      const broadcastMention = hasGroupBroadcastMention(msg.message);
      isMentionedOwner = isBotMentionedInJids(mentionedJids, ownerJids);
      const groupInfo = this.groups.find((g) => g.jid === chatJid);
      const participantCount = groupInfo?.participantCount || 0;
      isTagAll = isGroupTagAllMatch({
        mentionedCount: mentionedJids.length,
        participantCount,
        isMentionedOwner,
        hasGroupBroadcastMention: broadcastMention,
      });
    }

    const decision = classifyFakeTypingTrigger({
      config: this.fakeTypingConfig,
      isLiveNotify: true,
      fromMe: Boolean(msg.key?.fromMe),
      isSelfChat: false,
      isGroup,
      isChannelOrStatus,
      isIgnoredEvent,
      isSticker,
      isReplyToOwner,
      isTagAll,
      isMentionedOwner,
    });

    if (!decision.shouldTrigger) return;

    // Instant group trigger (Reply To / TagAll / Mention): NO 5s reset gap
    if (!decision.useResetTimer) {
      const pulse = this.runFakeTypingPulse(sock, chatJid).finally(() => {
        if (this.fakeTypingInstantActive.get(chatJid) === pulse) {
          this.fakeTypingInstantActive.delete(chatJid);
        }
      });
      this.fakeTypingInstantActive.set(chatJid, pulse);
      return;
    }

    // Timer-paced mode (1-on-1 per person OR Group Everyone per group): 5s gap + max 3 burst queue
    let state = this.fakeTypingChatQueues.get(chatJid);
    if (!state) {
      state = { running: false, activePromise: null, queued: 0, lastFinishedAtMs: 0 };
      this.fakeTypingChatQueues.set(chatJid, state);
    }

    if (state.running) {
      if (state.queued < FAKE_TYPING_MAX_BURST_QUEUE) {
        state.queued += 1;
      }
      return;
    }

    state.running = true;
    const runLoop = async () => {
      try {
        const elapsed = Date.now() - state!.lastFinishedAtMs;
        if (state!.lastFinishedAtMs > 0 && elapsed < FAKE_TYPING_RESET_GAP_MS) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, FAKE_TYPING_RESET_GAP_MS - elapsed);
            if (typeof t.unref === 'function') t.unref();
          });
        }
        await this.runFakeTypingPulse(sock, chatJid);
        state!.lastFinishedAtMs = Date.now();

        while (
          state!.queued > 0 &&
          !this.disposed &&
          this.isSocketLive() &&
          this.fakeTypingConfig.onlineEnabled &&
          this.fakeTypingConfig.enabled
        ) {
          state!.queued -= 1;
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, FAKE_TYPING_RESET_GAP_MS);
            if (typeof t.unref === 'function') t.unref();
          });
          if (
            this.disposed ||
            !this.isSocketLive() ||
            !this.fakeTypingConfig.onlineEnabled ||
            !this.fakeTypingConfig.enabled
          ) {
            break;
          }
          await this.runFakeTypingPulse(sock, chatJid);
          state!.lastFinishedAtMs = Date.now();
        }
      } finally {
        state!.running = false;
        state!.activePromise = null;
        state!.queued = 0;
      }
    };

    state.activePromise = runLoop();
  }
}
