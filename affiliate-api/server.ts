import { loadConfig } from './src/config.ts';
import { createAffiliateApp } from './src/app.ts';
import { ensureCollectionsAndIndexes, seedAffiliateDefaults } from './src/db/bootstrap.ts';
import { connectAffiliateMongo } from './src/db/mongoClient.ts';
import { startReconciler } from './src/services/reconciler.ts';

async function main() {
  const config = loadConfig();
  if (!config.mongoUri) {
    throw new Error('AFFILIATE_MONGODB_URI must be set before starting PHANTOM Affiliate API.');
  }
  if (!config.firebaseProjectId) {
    throw new Error('FIREBASE_PROJECT_ID must be set before starting PHANTOM Affiliate API.');
  }

  const mongo = await connectAffiliateMongo(config.mongoUri, config.mongoDbName);
  await ensureCollectionsAndIndexes(mongo.db);
  await seedAffiliateDefaults(mongo.db, config.superAdminEmail);

  const app = createAffiliateApp({ config, mongo });
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[phantom-affiliate-api] listening on port ${config.port} (db=${config.mongoDbName}, reconcile=${config.reconcileEnabled})`
    );
  });

  const reconciler =
    config.reconcileEnabled && config.phantomBaseUrl
      ? startReconciler(mongo, {
          phantomBaseUrl: config.phantomBaseUrl,
          phantomInternalSecret: config.phantomInternalSecret,
          hashSalt: config.hashSalt,
          intervalMs: config.reconcileIntervalMs,
        })
      : null;

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[phantom-affiliate-api] shutting down on ${signal}`);
    reconciler?.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongo.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[phantom-affiliate-api] fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
