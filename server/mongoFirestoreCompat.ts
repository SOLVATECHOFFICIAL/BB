import crypto from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { ClientSession, Collection, Db, Filter } from 'mongodb';
import {
  getLastMongoStateErrorReason,
  getMongoAppDb,
  getSharedMongoClient,
  type MongoMirroredDoc,
} from './mongoAppStateStore.ts';

/**
 * Operational collections moved permanently from Firestore to MongoDB once the
 * one-time Swap completes (`system:firebase_to_mongo_swap === 'completed'`).
 * Reads, writes, queries, batches, and transactions on these collections go
 * EXCLUSIVELY to MongoDB — never reading, writing, or backing up to Firestore.
 */
export const MONGO_OPERATIONAL_COLLECTION_MAP: Readonly<Record<string, string>> = {
  subscriptions: 'fs_subscriptions',
  licenseCodes: 'fs_license_codes',
  subscriptionPlans: 'fs_subscription_plans',
  appConfig: 'fs_app_config',
  notifications: 'fs_notifications',
  notificationStates: 'fs_notification_states',
  pushSubscriptions: 'fs_push_subscriptions',
  whatsappSessions: 'fs_whatsapp_sessions',
  paymentOrders: 'fs_payment_orders',
  paymentSubmissions: 'fs_payment_submissions',
  paymentReferences: 'fs_payment_references',
  paymentAuditLogs: 'fs_payment_audit_logs',
  activationHistory: 'fs_activation_history',
  suspensionHistory: 'fs_suspension_history',
  userBotConfigs: 'fs_user_bot_configs',
  groupSharedConfigs: 'fs_group_shared_configs',
  groupEventClaims: 'fs_group_event_claims',
};

/**
 * Read-mirror collections: Firestore remains the auth-signup identity anchor for
 * `users` and `admins`, while `firebaseAdmin.ts` keeps these MongoDB mirrors fresh
 * on every write so reads never burn Firestore quota.
 */
export const MONGO_READ_MIRROR_COLLECTION_MAP: Readonly<Record<string, string>> = {
  users: 'fs_users_mirror',
  admins: 'fs_admins_mirror',
};

export const ALL_MONGO_COLLECTION_MAP: Readonly<Record<string, string>> = {
  ...MONGO_OPERATIONAL_COLLECTION_MAP,
  ...MONGO_READ_MIRROR_COLLECTION_MAP,
};

const AUTO_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function generateFirestoreId(): string {
  const bytes = crypto.randomBytes(20);
  let out = '';
  for (let i = 0; i < 20; i += 1) {
    out += AUTO_ID_ALPHABET[bytes[i] % AUTO_ID_ALPHABET.length];
  }
  return out;
}

function isServerTimestampTransform(val: unknown): boolean {
  return (
    typeof val === 'object' &&
    val !== null &&
    val.constructor?.name === 'ServerTimestampTransform'
  );
}

function getIncrementOperand(val: unknown): number | null {
  if (
    typeof val === 'object' &&
    val !== null &&
    val.constructor?.name === 'NumericIncrementTransform' &&
    'operand' in val &&
    typeof (val as { operand?: unknown }).operand === 'number'
  ) {
    return (val as { operand: number }).operand;
  }
  return null;
}

function isDeleteTransform(val: unknown): boolean {
  return (
    typeof val === 'object' &&
    val !== null &&
    val.constructor?.name === 'DeleteTransform'
  );
}

const DELETE_SENTINEL = Symbol('DELETE_FIELD');

function normalizeValueForMongo(value: unknown, existingValue?: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (isServerTimestampTransform(value)) {
    return new Date().toISOString();
  }
  const inc = getIncrementOperand(value);
  if (inc !== null) {
    const base = typeof existingValue === 'number' && Number.isFinite(existingValue)
      ? existingValue
      : 0;
    return base + inc;
  }
  if (isDeleteTransform(value)) {
    return DELETE_SENTINEL;
  }
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      const normalized = normalizeValueForMongo(item);
      return normalized === DELETE_SENTINEL ? null : normalized;
    });
  }
  if (typeof value === 'object') {
    if ('toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function') {
      try {
        return (value as { toDate: () => Date }).toDate().toISOString();
      } catch {
        return null;
      }
    }
    const out: Record<string, unknown> = {};
    const existingObj =
      existingValue && typeof existingValue === 'object' && !Array.isArray(existingValue)
        ? (existingValue as Record<string, unknown>)
        : {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      const next = normalizeValueForMongo(v, existingObj[k]);
      if (next === DELETE_SENTINEL) continue;
      out[k] = next;
    }
    return out;
  }
  return value;
}

function getNestedValue(obj: Record<string, unknown> | null | undefined, fieldPath: string): unknown {
  if (!obj) return undefined;
  if (fieldPath === '__name__') return obj.__id;
  if (!fieldPath.includes('.')) return obj[fieldPath];
  const parts = fieldPath.split('.');
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setNestedValue(target: Record<string, unknown>, fieldPath: string, value: unknown): void {
  if (!fieldPath.includes('.')) {
    if (value === DELETE_SENTINEL) {
      delete target[fieldPath];
    } else if (value !== undefined) {
      target[fieldPath] = value;
    }
    return;
  }
  const parts = fieldPath.split('.');
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    const next = cur[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (value === DELETE_SENTINEL) {
    delete cur[leaf];
  } else if (value !== undefined) {
    cur[leaf] = value;
  }
}

function deepMergeObjects(
  base: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [k, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    if (k.includes('.')) {
      const existing = getNestedValue(result, k);
      const normalized = normalizeValueForMongo(rawVal, existing);
      setNestedValue(result, k, normalized);
      continue;
    }
    const existing = result[k];
    if (isDeleteTransform(rawVal)) {
      delete result[k];
      continue;
    }
    if (
      rawVal !== null &&
      typeof rawVal === 'object' &&
      !Array.isArray(rawVal) &&
      !(rawVal instanceof Timestamp) &&
      !(rawVal instanceof Date) &&
      !isServerTimestampTransform(rawVal) &&
      getIncrementOperand(rawVal) === null &&
      !('toDate' in rawVal && typeof (rawVal as { toDate?: unknown }).toDate === 'function') &&
      existing !== null &&
      typeof existing === 'object' &&
      !Array.isArray(existing)
    ) {
      result[k] = deepMergeObjects(
        existing as Record<string, unknown>,
        rawVal as Record<string, unknown>
      );
    } else {
      const normalized = normalizeValueForMongo(rawVal, existing);
      if (normalized === DELETE_SENTINEL) {
        delete result[k];
      } else {
        result[k] = normalized;
      }
    }
  }
  return result;
}

function normalizeQueryOperand(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return value;
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  const sa = String(a);
  const sb = String(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

function makeFirestoreError(code: number, message: string): Error {
  const err = new Error(message) as Error & { code?: number };
  err.code = code;
  return err;
}

export interface MongoCompatDocSnapshot {
  id: string;
  exists: boolean;
  ref: MongoCompatDocRef;
  data: () => Record<string, unknown> | undefined;
  get: (field: string) => unknown;
}

export interface MongoCompatQuerySnapshot {
  docs: MongoCompatDocSnapshot[];
  size: number;
  empty: boolean;
  forEach: (cb: (doc: MongoCompatDocSnapshot) => void) => void;
}

interface WhereClause {
  field: string;
  op: string;
  value: unknown;
}

interface OrderByClause {
  field: string;
  direction: 'asc' | 'desc';
}

export type MongoDbResolver = () => Promise<Db | null>;

/**
 * Per-key async mutex so transactions on the same MongoDB document execute
 * strictly sequentially without races inside a single Node.js instance.
 */
const keyMutexChains = new Map<string, Promise<void>>();

async function withOrderedKeyLocks<T>(keys: string[], fn: () => Promise<T>): Promise<T> {
  const uniqueSorted = [...new Set(keys)].sort();
  if (uniqueSorted.length === 0) return fn();

  const releases: Array<() => void> = [];
  for (const key of uniqueSorted) {
    const prev = keyMutexChains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    keyMutexChains.set(key, prev.then(() => next));
    await prev;
    releases.push(() => {
      release();
      if (keyMutexChains.get(key) === next) {
        keyMutexChains.delete(key);
      }
    });
  }

  try {
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]();
    }
  }
}

function makeDocSnapshot(ref: MongoCompatDocRef, doc: MongoMirroredDoc | null): MongoCompatDocSnapshot {
  const dataCopy = doc ? structuredClone(doc.data || {}) : undefined;
  return {
    id: ref.id,
    exists: Boolean(doc),
    ref,
    data: () => (dataCopy ? structuredClone(dataCopy) : undefined),
    get: (field: string) => (dataCopy ? getNestedValue(dataCopy, field) : undefined),
  };
}

function buildMongoFilter(clauses: WhereClause[]): Filter<MongoMirroredDoc> {
  const conditions: Array<Filter<MongoMirroredDoc>> = [];
  for (const clause of clauses) {
    const key = clause.field === '__name__' ? '_id' : `data.${clause.field}`;
    const rawVal = clause.value;
    const val = Array.isArray(rawVal)
      ? rawVal.map((item) => normalizeQueryOperand(item))
      : normalizeQueryOperand(rawVal);

    switch (clause.op) {
      case '==':
        conditions.push({ [key]: val } as Filter<MongoMirroredDoc>);
        break;
      case '!=':
        conditions.push({ [key]: { $ne: val } } as Filter<MongoMirroredDoc>);
        break;
      case '<':
        conditions.push({ [key]: { $lt: val } } as Filter<MongoMirroredDoc>);
        break;
      case '<=':
        conditions.push({ [key]: { $lte: val } } as Filter<MongoMirroredDoc>);
        break;
      case '>':
        conditions.push({ [key]: { $gt: val } } as Filter<MongoMirroredDoc>);
        break;
      case '>=':
        conditions.push({ [key]: { $gte: val } } as Filter<MongoMirroredDoc>);
        break;
      case 'in':
        conditions.push({ [key]: { $in: Array.isArray(val) ? val : [val] } } as Filter<MongoMirroredDoc>);
        break;
      case 'not-in':
        conditions.push({ [key]: { $nin: Array.isArray(val) ? val : [val] } } as Filter<MongoMirroredDoc>);
        break;
      case 'array-contains':
        conditions.push({ [key]: val } as Filter<MongoMirroredDoc>);
        break;
      case 'array-contains-any':
        conditions.push({ [key]: { $in: Array.isArray(val) ? val : [val] } } as Filter<MongoMirroredDoc>);
        break;
      default:
        break;
    }
  }
  if (conditions.length === 0) return {};
  if (conditions.length === 1) return conditions[0];
  return { $and: conditions } as Filter<MongoMirroredDoc>;
}

async function getRequiredCollection(
  resolveDb: MongoDbResolver,
  mongoCollectionName: string
): Promise<Collection<MongoMirroredDoc>> {
  const db = await resolveDb();
  if (!db) {
    const reason = getLastMongoStateErrorReason();
    throw new Error(
      reason
        ? `MongoDB is temporarily unavailable: ${reason}`
        : 'MongoDB is not reachable. Check MONGODB_URI and network access.'
    );
  }
  return db.collection<MongoMirroredDoc>(mongoCollectionName);
}

export class MongoCompatDocRef {
  public readonly __isMongoCompatRef = true;
  public readonly collectionName: string;
  public readonly mongoCollectionName: string;
  public readonly id: string;
  public readonly path: string;
  private readonly resolveDb: MongoDbResolver;

  constructor(
    resolveDb: MongoDbResolver,
    collectionName: string,
    mongoCollectionName: string,
    id: string
  ) {
    this.resolveDb = resolveDb;
    this.collectionName = collectionName;
    this.mongoCollectionName = mongoCollectionName;
    this.id = id;
    this.path = `${collectionName}/${id}`;
  }

  public get parent(): MongoCompatCollectionRef {
    return new MongoCompatCollectionRef(
      this.resolveDb,
      this.collectionName,
      this.mongoCollectionName
    );
  }

  public async get(): Promise<MongoCompatDocSnapshot> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    const doc = await col.findOne({ _id: this.id });
    return makeDocSnapshot(this, doc);
  }

  public async set(
    data: Record<string, unknown>,
    options?: { merge?: boolean; mergeFields?: string[] },
    session?: ClientSession
  ): Promise<{ writeTime: Timestamp }> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    const opts = session ? { session } : {};
    if (options?.merge) {
      const existing = await col.findOne({ _id: this.id }, opts);
      const base = existing?.data ? structuredClone(existing.data) : {};
      const merged = deepMergeObjects(base, data);
      await col.replaceOne(
        { _id: this.id },
        { data: merged, syncedAt: new Date().toISOString() },
        { upsert: true, ...opts }
      );
    } else {
      const normalized = normalizeValueForMongo(data) as Record<string, unknown>;
      await col.replaceOne(
        { _id: this.id },
        { data: normalized || {}, syncedAt: new Date().toISOString() },
        { upsert: true, ...opts }
      );
    }
    return { writeTime: Timestamp.now() };
  }

  public async create(
    data: Record<string, unknown>,
    session?: ClientSession
  ): Promise<{ writeTime: Timestamp }> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    const normalized = normalizeValueForMongo(data) as Record<string, unknown>;
    try {
      await col.insertOne(
        {
          _id: this.id,
          data: normalized || {},
          syncedAt: new Date().toISOString(),
        },
        session ? { session } : undefined
      );
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? (err as { code?: unknown }).code
          : null;
      if (code === 11000) {
        throw makeFirestoreError(6, `Document already exists: ${this.path}`);
      }
      throw err;
    }
    return { writeTime: Timestamp.now() };
  }

  public async update(
    data: Record<string, unknown>,
    session?: ClientSession
  ): Promise<{ writeTime: Timestamp }> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    const opts = session ? { session } : {};
    const existing = await col.findOne({ _id: this.id }, opts);
    if (!existing) {
      throw makeFirestoreError(5, `No document to update: ${this.path}`);
    }
    const merged = deepMergeObjects(structuredClone(existing.data || {}), data);
    await col.replaceOne(
      { _id: this.id },
      { data: merged, syncedAt: new Date().toISOString() },
      { upsert: false, ...opts }
    );
    return { writeTime: Timestamp.now() };
  }

  public async delete(session?: ClientSession): Promise<{ writeTime: Timestamp }> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    await col.deleteOne({ _id: this.id }, session ? { session } : undefined);
    return { writeTime: Timestamp.now() };
  }
}

export class MongoCompatQuery {
  public readonly __isMongoCompatQuery = true;
  protected readonly resolveDb: MongoDbResolver;
  protected readonly collectionName: string;
  protected readonly mongoCollectionName: string;
  protected readonly wheres: WhereClause[];
  protected readonly orders: OrderByClause[];
  protected readonly limitCount: number | null;
  protected readonly startAfterValues: unknown[] | null;
  protected readonly startAfterSnap: MongoCompatDocSnapshot | null;

  constructor(
    resolveDb: MongoDbResolver,
    collectionName: string,
    mongoCollectionName: string,
    wheres: WhereClause[] = [],
    orders: OrderByClause[] = [],
    limitCount: number | null = null,
    startAfterValues: unknown[] | null = null,
    startAfterSnap: MongoCompatDocSnapshot | null = null
  ) {
    this.resolveDb = resolveDb;
    this.collectionName = collectionName;
    this.mongoCollectionName = mongoCollectionName;
    this.wheres = wheres;
    this.orders = orders;
    this.limitCount = limitCount;
    this.startAfterValues = startAfterValues;
    this.startAfterSnap = startAfterSnap;
  }

  public where(field: string, op: string, value: unknown): MongoCompatQuery {
    return new MongoCompatQuery(
      this.resolveDb,
      this.collectionName,
      this.mongoCollectionName,
      [...this.wheres, { field, op, value }],
      this.orders,
      this.limitCount,
      this.startAfterValues,
      this.startAfterSnap
    );
  }

  public orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): MongoCompatQuery {
    return new MongoCompatQuery(
      this.resolveDb,
      this.collectionName,
      this.mongoCollectionName,
      this.wheres,
      [...this.orders, { field, direction }],
      this.limitCount,
      this.startAfterValues,
      this.startAfterSnap
    );
  }

  public limit(n: number): MongoCompatQuery {
    return new MongoCompatQuery(
      this.resolveDb,
      this.collectionName,
      this.mongoCollectionName,
      this.wheres,
      this.orders,
      Math.max(0, Math.floor(n)),
      this.startAfterValues,
      this.startAfterSnap
    );
  }

  public startAfter(...args: unknown[]): MongoCompatQuery {
    if (args.length === 1 && args[0] && typeof args[0] === 'object' && 'exists' in args[0] && 'id' in args[0]) {
      return new MongoCompatQuery(
        this.resolveDb,
        this.collectionName,
        this.mongoCollectionName,
        this.wheres,
        this.orders,
        this.limitCount,
        null,
        args[0] as MongoCompatDocSnapshot
      );
    }
    return new MongoCompatQuery(
      this.resolveDb,
      this.collectionName,
      this.mongoCollectionName,
      this.wheres,
      this.orders,
      this.limitCount,
      args.map((a) => normalizeQueryOperand(a)),
      null
    );
  }

  public count(): { get: () => Promise<{ data: () => { count: number } }> } {
    return {
      get: async () => {
        const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
        const filter = buildMongoFilter(this.wheres);
        const total = await col.countDocuments(filter);
        return { data: () => ({ count: total }) };
      },
    };
  }

  public async get(): Promise<MongoCompatQuerySnapshot> {
    const col = await getRequiredCollection(this.resolveDb, this.mongoCollectionName);
    const filter = buildMongoFilter(this.wheres);
    let docs = await col.find(filter).toArray();

    // Sort in memory using Firestore semantics (handles missing/ISO dates identically)
    if (this.orders.length > 0) {
      docs.sort((a, b) => {
        for (const ord of this.orders) {
          const av = ord.field === '__name__' ? a._id : getNestedValue(a.data, ord.field);
          const bv = ord.field === '__name__' ? b._id : getNestedValue(b.data, ord.field);
          const cmp = compareValues(normalizeQueryOperand(av), normalizeQueryOperand(bv));
          if (cmp !== 0) {
            return ord.direction === 'desc' ? -cmp : cmp;
          }
        }
        return compareValues(a._id, b._id);
      });
    } else {
      docs.sort((a, b) => compareValues(a._id, b._id));
    }

    if (this.startAfterSnap) {
      const idx = docs.findIndex((d) => d._id === this.startAfterSnap!.id);
      if (idx >= 0) {
        docs = docs.slice(idx + 1);
      }
    } else if (this.startAfterValues && this.startAfterValues.length > 0 && this.orders.length > 0) {
      const cursorVals = this.startAfterValues;
      docs = docs.filter((d) => {
        for (let i = 0; i < Math.min(cursorVals.length, this.orders.length); i += 1) {
          const ord = this.orders[i];
          const dv = ord.field === '__name__' ? d._id : getNestedValue(d.data, ord.field);
          const cmp = compareValues(normalizeQueryOperand(dv), cursorVals[i]);
          if (cmp !== 0) {
            return ord.direction === 'desc' ? cmp < 0 : cmp > 0;
          }
        }
        return false;
      });
    }

    if (this.limitCount !== null) {
      docs = docs.slice(0, this.limitCount);
    }

    const snaps = docs.map((d) =>
      makeDocSnapshot(
        new MongoCompatDocRef(this.resolveDb, this.collectionName, this.mongoCollectionName, d._id),
        d
      )
    );

    return {
      docs: snaps,
      size: snaps.length,
      empty: snaps.length === 0,
      forEach: (cb) => snaps.forEach(cb),
    };
  }
}

export class MongoCompatCollectionRef extends MongoCompatQuery {
  public doc(id?: string): MongoCompatDocRef {
    const docId = typeof id === 'string' && id.trim() ? id.trim() : generateFirestoreId();
    return new MongoCompatDocRef(this.resolveDb, this.collectionName, this.mongoCollectionName, docId);
  }

  public async add(data: Record<string, unknown>): Promise<MongoCompatDocRef> {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }
}

type PendingWriteOp =
  | { kind: 'set'; ref: MongoCompatDocRef; data: Record<string, unknown>; options?: { merge?: boolean } }
  | { kind: 'create'; ref: MongoCompatDocRef; data: Record<string, unknown> }
  | { kind: 'update'; ref: MongoCompatDocRef; data: Record<string, unknown> }
  | { kind: 'delete'; ref: MongoCompatDocRef };

type RawPendingWriteOp =
  | { kind: 'set'; ref: unknown; data: Record<string, unknown>; options?: { merge?: boolean } }
  | { kind: 'create'; ref: unknown; data: Record<string, unknown> }
  | { kind: 'update'; ref: unknown; data: Record<string, unknown> }
  | { kind: 'delete'; ref: unknown };

function isMongoCompatRef(value: unknown): value is MongoCompatDocRef {
  return Boolean(
    value && typeof value === 'object' && (value as { __isMongoCompatRef?: boolean }).__isMongoCompatRef === true
  );
}

function isMongoCompatQuery(value: unknown): value is MongoCompatQuery {
  return Boolean(
    value && typeof value === 'object' && (value as { __isMongoCompatQuery?: boolean }).__isMongoCompatQuery === true
  );
}

async function applyMongoWriteOp(op: PendingWriteOp, session?: ClientSession): Promise<void> {
  if (op.kind === 'set') {
    await op.ref.set(op.data, op.options, session);
  } else if (op.kind === 'create') {
    await op.ref.create(op.data, session);
  } else if (op.kind === 'update') {
    await op.ref.update(op.data, session);
  } else {
    await op.ref.delete(session);
  }
}

/**
 * Builds a Firestore-compatible object that routes all 17 operational collections
 * exclusively to MongoDB (zero Firestore reads/writes/backups) and reads `users`
 * & `admins` from their live MongoDB mirrors (`fs_users_mirror`, `fs_admins_mirror`).
 * Only non-moved identity locks (`phoneRegistry`, `nameRegistry`) touch raw Firestore.
 */
export function createMongoRoutedFirestore(
  rawDb: Firestore | null,
  resolveDb: MongoDbResolver = getMongoAppDb
): Firestore {
  const routed = {
    collection(name: string): unknown {
      const mongoCol = MONGO_OPERATIONAL_COLLECTION_MAP[name];
      if (mongoCol) {
        return new MongoCompatCollectionRef(resolveDb, name, mongoCol);
      }
      const mirrorCol = MONGO_READ_MIRROR_COLLECTION_MAP[name];
      if (mirrorCol) {
        return new MongoCompatCollectionRef(resolveDb, name, mirrorCol);
      }
      if (!rawDb) {
        throw new Error(`Collection "${name}" requires Firestore Admin, which is not configured.`);
      }
      return rawDb.collection(name);
    },

    doc(docPath: string): unknown {
      const segments = docPath.split('/').filter(Boolean);
      if (segments.length === 2) {
        const [colName, docId] = segments;
        const mongoCol = ALL_MONGO_COLLECTION_MAP[colName];
        if (mongoCol) {
          return new MongoCompatDocRef(resolveDb, colName, mongoCol, docId);
        }
      }
      if (!rawDb) {
        throw new Error(`Document "${docPath}" requires Firestore Admin, which is not configured.`);
      }
      return rawDb.doc(docPath);
    },

    async getAll(...refs: unknown[]): Promise<unknown[]> {
      if (refs.length === 0) return [];
      const results = await Promise.all(
        refs.map(async (ref) => {
          if (isMongoCompatRef(ref)) return ref.get();
          if (rawDb && ref) {
            const [snap] = await rawDb.getAll(ref as never);
            return snap;
          }
          throw new Error('Invalid document reference passed to getAll.');
        })
      );
      return results;
    },

    batch() {
      const mongoOps: PendingWriteOp[] = [];
      const rawOps: RawPendingWriteOp[] = [];
      const api = {
        set(ref: unknown, data: Record<string, unknown>, options?: { merge?: boolean }) {
          if (isMongoCompatRef(ref)) {
            mongoOps.push({ kind: 'set', ref, data, options });
          } else {
            rawOps.push({ kind: 'set', ref, data, options });
          }
          return api;
        },
        create(ref: unknown, data: Record<string, unknown>) {
          if (isMongoCompatRef(ref)) {
            mongoOps.push({ kind: 'create', ref, data });
          } else {
            rawOps.push({ kind: 'create', ref, data });
          }
          return api;
        },
        update(ref: unknown, data: Record<string, unknown>) {
          if (isMongoCompatRef(ref)) {
            mongoOps.push({ kind: 'update', ref, data });
          } else {
            rawOps.push({ kind: 'update', ref, data });
          }
          return api;
        },
        delete(ref: unknown) {
          if (isMongoCompatRef(ref)) {
            mongoOps.push({ kind: 'delete', ref });
          } else {
            rawOps.push({ kind: 'delete', ref });
          }
          return api;
        },
        async commit() {
          for (const op of mongoOps) {
            await applyMongoWriteOp(op);
          }
          if (rawOps.length > 0 && rawDb) {
            const realBatch = rawDb.batch();
            for (const op of rawOps) {
              if (op.kind === 'set') realBatch.set(op.ref as never, op.data, op.options as never);
              else if (op.kind === 'create') realBatch.create(op.ref as never, op.data);
              else if (op.kind === 'update') realBatch.update(op.ref as never, op.data as never);
              else realBatch.delete(op.ref as never);
            }
            await realBatch.commit();
          }
          return [];
        },
      };
      return api;
    },

    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const stagedMongoOps: PendingWriteOp[] = [];
      const stagedRawOps: RawPendingWriteOp[] = [];

      const txApi = {
        async get(target: unknown): Promise<unknown> {
          if (isMongoCompatRef(target)) {
            return target.get();
          }
          if (isMongoCompatQuery(target)) {
            return target.get();
          }
          if (rawDb && target && typeof target === 'object' && 'get' in target) {
            return (target as { get: () => Promise<unknown> }).get();
          }
          throw new Error('Unsupported reference passed to transaction.get().');
        },
        set(ref: unknown, data: Record<string, unknown>, options?: { merge?: boolean }) {
          if (isMongoCompatRef(ref)) {
            stagedMongoOps.push({ kind: 'set', ref, data, options });
          } else {
            stagedRawOps.push({ kind: 'set', ref, data, options });
          }
          return txApi;
        },
        create(ref: unknown, data: Record<string, unknown>) {
          if (isMongoCompatRef(ref)) {
            stagedMongoOps.push({ kind: 'create', ref, data });
          } else {
            stagedRawOps.push({ kind: 'create', ref, data });
          }
          return txApi;
        },
        update(ref: unknown, data: Record<string, unknown>) {
          if (isMongoCompatRef(ref)) {
            stagedMongoOps.push({ kind: 'update', ref, data });
          } else {
            stagedRawOps.push({ kind: 'update', ref, data });
          }
          return txApi;
        },
        delete(ref: unknown) {
          if (isMongoCompatRef(ref)) {
            stagedMongoOps.push({ kind: 'delete', ref });
          } else {
            stagedRawOps.push({ kind: 'delete', ref });
          }
          return txApi;
        },
      };

      // Serialize read-modify-write transactions and commit staged MongoDB writes
      // atomically inside a native MongoDB transaction when using the shared client.
      return withOrderedKeyLocks(['__mongo_compat_tx__'], async () => {
        const result = await fn(txApi);
        if (stagedMongoOps.length > 0) {
          const sharedClient = resolveDb === getMongoAppDb ? await getSharedMongoClient() : null;
          if (sharedClient && typeof sharedClient.startSession === 'function') {
            const session = sharedClient.startSession();
            try {
              await session.withTransaction(
                async () => {
                  for (const op of stagedMongoOps) {
                    await applyMongoWriteOp(op, session);
                  }
                },
                {
                  readConcern: { level: 'snapshot' },
                  writeConcern: { w: 'majority' },
                  readPreference: 'primary',
                }
              );
            } finally {
              await session.endSession();
            }
          } else {
            for (const op of stagedMongoOps) {
              await applyMongoWriteOp(op);
            }
          }
        }
        if (stagedRawOps.length > 0 && rawDb) {
          const realBatch = rawDb.batch();
          for (const op of stagedRawOps) {
            if (op.kind === 'set') realBatch.set(op.ref as never, op.data, op.options as never);
            else if (op.kind === 'create') realBatch.create(op.ref as never, op.data);
            else if (op.kind === 'update') realBatch.update(op.ref as never, op.data as never);
            else realBatch.delete(op.ref as never);
          }
          await realBatch.commit();
        }
        return result;
      });
    },
  };

  return routed as unknown as Firestore;
}
