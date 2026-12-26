import { MongoClient, type ClientSession, type Db, type TransactionOptions } from 'mongodb';

export interface MongoContext {
  client: MongoClient;
  db: Db;
  runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const DEFAULT_TX_OPTIONS: TransactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
};

export async function connectAffiliateMongo(uri: string, dbName: string): Promise<MongoContext> {
  if (!uri) {
    throw new Error('AFFILIATE_MONGODB_URI is not configured.');
  }
  const client = new MongoClient(uri, {
    maxPoolSize: 10,
    minPoolSize: 0,
    maxIdleTimeMS: 45_000,
    retryWrites: true,
    w: 'majority',
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
  });

  await client.connect();
  const db = client.db(dbName);
  await db.command({ ping: 1 });

  return {
    client,
    db,
    async runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
      const session = client.startSession();
      try {
        let result!: T;
        await session.withTransaction(async () => {
          result = await fn(session);
        }, DEFAULT_TX_OPTIONS);
        return result;
      } finally {
        await session.endSession();
      }
    },
    async close(): Promise<void> {
      await client.close();
    },
  };
}
