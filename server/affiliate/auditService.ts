import type { ClientSession, Db } from 'mongodb';
import { generateId, sanitizeMongoSafeString } from './crypto.ts';
import { AFFILIATE_COLLECTIONS } from './schema.ts';
import type { AuditLogDoc } from './types.ts';

export async function appendAuditLog(
  db: Db,
  input: {
    actorUid: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    note?: string | null;
  },
  session?: ClientSession
): Promise<AuditLogDoc> {
  const doc: AuditLogDoc = {
    _id: generateId('aud', 10),
    actorUid: sanitizeMongoSafeString(input.actorUid, 128),
    actorRole: sanitizeMongoSafeString(input.actorRole, 64),
    action: sanitizeMongoSafeString(input.action, 80),
    targetType: sanitizeMongoSafeString(input.targetType, 64),
    targetId: sanitizeMongoSafeString(input.targetId, 160),
    before: input.before ?? null,
    after: input.after ?? null,
    note: input.note ? sanitizeMongoSafeString(input.note, 500) : null,
    createdAt: new Date(),
  };
  await db
    .collection<AuditLogDoc>(AFFILIATE_COLLECTIONS.auditLogs)
    .insertOne(doc, session ? { session } : undefined);
  return doc;
}
