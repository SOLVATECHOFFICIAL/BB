import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  type GroupSecuritySettings,
  type ParsedUtilityCommand,
} from './groupSecurity.ts';
import type { GroupGreetingSettings } from './groupGreetings.ts';
import { normalizeOwnerDmJid } from './vivParser.ts';

export type GroupRoleParticipant = {
  id: string;
  admin?: 'admin' | 'superadmin' | string | null;
  phoneNumber?: string;
};

export interface LiveGroupRoleSnapshot {
  metadataOk: boolean;
  senderIsAdmin: boolean;
  senderIsSuperAdmin: boolean;
  botIsAdmin: boolean;
  botIsSuperAdmin: boolean;
}

export type PermissionCheckResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'sender_not_admin' | 'bot_not_admin' | 'metadata_unavailable' | 'groups_only';
      message: string;
    };

/**
 * Resolves a participant's admin role strictly by normalized WhatsApp JID/LID/phoneNumber.
 * Never trusts display names, contact names, or stale cached role flags.
 */
export function isJidAdminInParticipants(
  participants: GroupRoleParticipant[],
  candidateJids: Array<string | null | undefined>
): { isAdmin: boolean; isSuperAdmin: boolean } {
  const normalizedCandidates = new Set<string>();
  for (const raw of candidateJids) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (trimmed) normalizedCandidates.add(trimmed);
    const norm = normalizeOwnerDmJid(trimmed);
    if (norm) normalizedCandidates.add(norm);
  }
  if (normalizedCandidates.size === 0 || !Array.isArray(participants)) {
    return { isAdmin: false, isSuperAdmin: false };
  }

  for (const p of participants) {
    if (!p || typeof p.id !== 'string') continue;
    const pNorm = normalizeOwnerDmJid(p.id);
    const pPhoneNorm = normalizeOwnerDmJid(p.phoneNumber);
    const matched =
      normalizedCandidates.has(p.id) ||
      (pNorm !== null && normalizedCandidates.has(pNorm)) ||
      (pPhoneNorm !== null && normalizedCandidates.has(pPhoneNorm));
    if (!matched) continue;
    if (p.admin === 'superadmin') {
      return { isAdmin: true, isSuperAdmin: true };
    }
    if (p.admin === 'admin') {
      return { isAdmin: true, isSuperAdmin: false };
    }
    return { isAdmin: false, isSuperAdmin: false };
  }

  return { isAdmin: false, isSuperAdmin: false };
}

/**
 * Fetches fresh WhatsApp group metadata and verifies both the command sender's
 * and the bot's own current admin role. Fails closed if metadata lookup fails.
 */
export async function resolveLiveGroupRoles(params: {
  fetchMetadata: () => Promise<{ participants?: GroupRoleParticipant[] } | null | undefined>;
  senderJids: Array<string | null | undefined>;
  botJids: Array<string | null | undefined>;
}): Promise<LiveGroupRoleSnapshot> {
  try {
    const meta = await params.fetchMetadata();
    const participants = Array.isArray(meta?.participants) ? meta.participants : null;
    if (!participants) {
      return {
        metadataOk: false,
        senderIsAdmin: false,
        senderIsSuperAdmin: false,
        botIsAdmin: false,
        botIsSuperAdmin: false,
      };
    }
    const senderRole = isJidAdminInParticipants(participants, params.senderJids);
    const botRole = isJidAdminInParticipants(participants, params.botJids);
    return {
      metadataOk: true,
      senderIsAdmin: senderRole.isAdmin,
      senderIsSuperAdmin: senderRole.isSuperAdmin,
      botIsAdmin: botRole.isAdmin,
      botIsSuperAdmin: botRole.isSuperAdmin,
    };
  } catch {
    return {
      metadataOk: false,
      senderIsAdmin: false,
      senderIsSuperAdmin: false,
      botIsAdmin: false,
      botIsSuperAdmin: false,
    };
  }
}

export function isAdminOnlyCommand(cmd: ParsedUtilityCommand): boolean {
  switch (cmd.kind) {
    case 'kick':
    case 'promote':
    case 'demote':
    case 'pin':
    case 'lock':
    case 'unlock':
    case 'toggle_security':
    case 'warnlimit':
    case 'warn':
    case 'warns':
    case 'clearwarns':
    case 'resetwarns':
    case 'mute':
    case 'unmute':
    case 'muted':
    case 'spam':
    case 'stop_spam':
      return true;
    default:
      return false;
  }
}

export function commandRequiresBotAdmin(cmd: ParsedUtilityCommand): boolean {
  switch (cmd.kind) {
    case 'kick':
    case 'promote':
    case 'demote':
    case 'pin':
    case 'lock':
    case 'unlock':
      return true;
    default:
      return false;
  }
}

export function getCommandDisplayLabel(cmd: ParsedUtilityCommand): string {
  switch (cmd.kind) {
    case 'toggle_security':
      return `.${cmd.feature}`;
    case 'toggle_setting':
      return cmd.setting === 'autoreact_global'
        ? '.autoreact global'
        : cmd.setting === 'channelreact'
          ? '.channelreact'
          : `.${cmd.setting}`;
    case 'stop_spam':
      return '.stop';
    case 'cancel_schedule':
      return '.cancelstatus';
    case 'anti_status':
      return '.anti';
    default:
      return `.${cmd.kind}`;
  }
}

/**
 * Single authoritative server-side permission gate for all group commands.
 * Must run BEFORE any database write, warning increment, setting change, or deletion.
 */
export function evaluateGroupCommandPermission(params: {
  cmd: ParsedUtilityCommand;
  isGroup: boolean;
  roles: LiveGroupRoleSnapshot;
}): PermissionCheckResult {
  const { cmd, isGroup, roles } = params;
  const label = getCommandDisplayLabel(cmd);

  if (!isAdminOnlyCommand(cmd)) {
    return { allowed: true };
  }

  if (!isGroup) {
    // Allow 1v1 owner utility & direct-chat recovery toggles; group moderation is groups-only
    if (
      cmd.kind === 'spam' ||
      cmd.kind === 'stop_spam' ||
      cmd.kind === 'del' ||
      cmd.kind === 'pin' ||
      (cmd.kind === 'toggle_security' &&
        (cmd.feature === 'antidelete' || cmd.feature === 'antiedit'))
    ) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'groups_only',
      message: `⚠️ *${label}* can only be used inside a WhatsApp group.`,
    };
  }

  if (!roles.metadataOk) {
    return {
      allowed: false,
      reason: 'metadata_unavailable',
      message: `⚠️ Permission check failed — could not verify live group admin roles for *${label}*. No action was taken.`,
    };
  }

  if (!roles.senderIsAdmin) {
    return {
      allowed: false,
      reason: 'sender_not_admin',
      message: `🚫 Permission denied — only WhatsApp group admins can use *${label}*.`,
    };
  }

  if (commandRequiresBotAdmin(cmd) && !roles.botIsAdmin) {
    return {
      allowed: false,
      reason: 'bot_not_admin',
      message: `⚠️ Action blocked — PHANTOM needs WhatsApp group admin permission to run *${label}*.`,
    };
  }

  return { allowed: true };
}

/**
 * Formats `.anti` output strictly according to verified group admin status:
 * - Non-admin: shows ONLY Anti-Delete and Anti-Edit status.
 * - Admin: shows full group protections, recovery toggles, greetings, and warn limit.
 */
export function formatAntiStatusMessage(params: {
  isAdmin: boolean;
  antiDeleteEnabled: boolean;
  antiEditEnabled: boolean;
  security?: GroupSecuritySettings;
  greetings?: Partial<GroupGreetingSettings>;
}): string {
  const delText = params.antiDeleteEnabled ? 'ON' : 'OFF';
  const editText = params.antiEditEnabled ? 'ON' : 'OFF';

  if (!params.isAdmin) {
    return [
      '🛡️ *Message Recovery Status*',
      `• Anti-Delete (Private): *${delText}*`,
      `• Anti-Edit (Private): *${editText}*`,
    ].join('\n');
  }

  const sec = params.security ?? DEFAULT_GROUP_SECURITY_SETTINGS;
  const maxWarnings = sec.warnLimit ?? DEFAULT_GROUP_SECURITY_SETTINGS.warnLimit;
  const gr = params.greetings;

  return [
    '🛡️ *Group Protections & Recovery*',
    `• Anti-Link: *${sec.antiLinkEnabled ? 'ON' : 'OFF'}*`,
    `• Anti-Spam: *${sec.antiSpamEnabled ? 'ON' : 'OFF'}*`,
    `• Anti-Bot: *${sec.antiBotEnabled ? 'ON' : 'OFF'}*`,
    `• Anti-Status: *${sec.antiStatusEnabled ? 'ON' : 'OFF'}*`,
    `• Anti-Delete (Private): *${delText}*`,
    `• Anti-Edit (Private): *${editText}*`,
    `• Welcome: *${gr?.welcomeEnabled ? 'ON' : 'OFF'}* · Goodbye: *${gr?.goodbyeEnabled ? 'ON' : 'OFF'}*`,
    `• Group Max Warnings: *${maxWarnings}*`,
  ].join('\n');
}

export function formatDeniedActionMessage(label: string, reason: 'sender' | 'bot'): string {
  if (reason === 'bot') {
    return `⚠️ Action blocked — PHANTOM needs WhatsApp group admin permission to run *${label}*.`;
  }
  return `🚫 Permission denied — only WhatsApp group admins can use *${label}*.`;
}

export interface GroupParticipantUpdateResultItem {
  status?: string | number;
  jid?: string;
}

export interface VerifiedGroupParticipantsUpdateResult {
  succeeded: string[];
  failed: Array<{ jid: string; status: string; reason: string }>;
}

export function formatGroupParticipantStatusReason(
  status: string | number | undefined,
  action: 'add' | 'remove' | 'promote' | 'demote'
): string {
  const code = String(status ?? '').trim();
  if (code === '401') return 'not authorized (bot needs group admin permission)';
  if (code === '403') {
    return action === 'add'
      ? 'blocked by user privacy settings (invite required)'
      : 'forbidden (target may be group owner or bot lacks admin permission)';
  }
  if (code === '404') return 'user is not in this group or account not found';
  if (code === '406') return 'cannot modify this participant';
  if (code === '408') return 'user recently left — invite link required';
  if (code === '409') {
    return action === 'add'
      ? 'user is already in this group'
      : action === 'promote'
        ? 'user is already an admin'
        : action === 'demote'
          ? 'user is not an admin'
          : 'conflict with current group state';
  }
  return code ? `WhatsApp returned status ${code}` : 'action rejected by WhatsApp';
}

/**
 * Inspects Baileys v7 groupParticipantsUpdate return array so non-throwing
 * rejection codes (401/403/404/406/408/409) are never reported as success.
 */
export function classifyGroupParticipantsUpdateResults(
  targets: string[],
  rawResult: unknown,
  action: 'add' | 'remove' | 'promote' | 'demote'
): VerifiedGroupParticipantsUpdateResult {
  const succeeded: string[] = [];
  const failed: Array<{ jid: string; status: string; reason: string }> = [];

  if (!Array.isArray(rawResult) || rawResult.length === 0) {
    // Some Baileys versions/mocks return void when accepted without throwing.
    return { succeeded: [...targets], failed };
  }

  const matchedTargets = new Set<string>();
  for (let i = 0; i < rawResult.length; i += 1) {
    const item = rawResult[i] as GroupParticipantUpdateResultItem | null | undefined;
    const jid =
      (typeof item?.jid === 'string' && item.jid.trim()) ||
      targets[i] ||
      targets[0] ||
      'unknown';
    matchedTargets.add(jid);
    const status = String(item?.status ?? '200').trim();
    if (status === '200' || status === '201' || status === '') {
      succeeded.push(jid);
    } else {
      failed.push({
        jid,
        status,
        reason: formatGroupParticipantStatusReason(status, action),
      });
    }
  }

  return { succeeded, failed };
}
