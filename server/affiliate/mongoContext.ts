import type { ClientSession, Db, MongoClient } from 'mongodb';
import {
  getMongoAppDbName,
  getSharedMongoClient,
  getSharedMongoClientGeneration,
} from '../mongoAppStateStore.ts';

export interface AffiliateMongoContext {
  db: Db;
  runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T>;
}

/**
 * Builds an AffiliateMongoContext backed by an explicit MongoClient and Db.
 * Useful both in production (wrapping PHANTOM's shared client) and in tests.
 */
export function createAffiliateMongoContext(client: MongoClient, db: Db): AffiliateMongoContext {
  return {
    db,
    async runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
      const session = client.startSession();
      try {
        let output!: T;
        await session.withTransaction(
          async () => {
            output = await fn(session);
          },
          {
            readConcern: { level: 'snapshot' },
            writeConcern: { w: 'majority' },
            readPreference: 'primary',
          }
        );
        return output;
      } finally {
        await session.endSession();
      }
    },
  };
}

let cachedContext: AffiliateMongoContext | null = null;
let cachedClient: MongoClient | null = null;
let cachedGeneration = -1;

/**
 * Returns true if the cached context is bound to the current live pool generation.
 */
export function isAffiliateMongoContextFresh(): boolean {
  return Boolean(cachedContext && cachedClient && cachedGeneration === getSharedMongoClientGeneration());
}

/**
 * Returns the shared AffiliateMongoContext bound to PHANTOM's single existing
 * MongoClient pool and single `phantom_sessions` database.
 * Automatically rebinds if the shared pool was reset after a network timeout.
 *
 * Callers must NEVER close the underlying MongoClient.
 */
export async function getAffiliateMongoContext(): Promise<AffiliateMongoContext | null> {
  const genBefore = getSharedMongoClientGeneration();
  const client = await getSharedMongoClient();
  if (!client) {
    cachedContext = null;
    cachedClient = null;
    cachedGeneration = -1;
    return null;
  }
  const genAfter = getSharedMongoClientGeneration();
  if (cachedContext && cachedClient === client && cachedGeneration === genAfter && genBefore === genAfter) {
    return cachedContext;
  }
  const dbName = getMongoAppDbName();
  const db = client.db(dbName);
  cachedClient = client;
  cachedGeneration = genAfter;
  cachedContext = createAffiliateMongoContext(client, db);
  return cachedContext;
}
