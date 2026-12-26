import express, { type Express, type Request } from 'express';
import { JSON_BODY_LIMIT, type AppConfig } from './config.ts';
import type { MongoContext } from './db/mongoClient.ts';
import { createFirebaseTokenVerifier, type TokenVerifier } from './middleware/auth.ts';
import {
  createCorsMiddleware,
  createSecurityHeadersMiddleware,
  errorHandlerMiddleware,
} from './middleware/security.ts';
import { createAdminRoutes } from './routes/adminRoutes.ts';
import { createAffiliateRoutes } from './routes/affiliateRoutes.ts';
import { createInternalRoutes } from './routes/internalRoutes.ts';
import { createPublicRoutes } from './routes/publicRoutes.ts';

export interface CreateAppOptions {
  config: AppConfig;
  mongo: MongoContext;
  tokenVerifier?: TokenVerifier;
}

export function createAffiliateApp(options: CreateAppOptions): Express {
  const { config, mongo } = options;
  const verifyToken =
    options.tokenVerifier ?? createFirebaseTokenVerifier(config.firebaseProjectId);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(createSecurityHeadersMiddleware(config.isProduction));
  app.use(createCorsMiddleware(config.allowedOrigins));

  // Capture raw JSON body strictly for HMAC-SHA256 verification on /internal/* routes.
  app.use(
    express.json({
      limit: JSON_BODY_LIMIT,
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf.toString('utf8');
      },
    })
  );

  app.use(createPublicRoutes(mongo, config.referralTokenSecret));
  app.use(
    createInternalRoutes(mongo, {
      affiliateInternalSecret: config.affiliateInternalSecret,
      referralTokenSecret: config.referralTokenSecret,
      hashSalt: config.hashSalt,
    })
  );
  app.use(createAffiliateRoutes(mongo, verifyToken));
  app.use(createAdminRoutes(mongo, verifyToken, config.superAdminEmail));

  app.use((_req, res) => {
    res.status(404).json({ code: 'NOT_FOUND', error: 'Endpoint not found.' });
  });

  app.use(errorHandlerMiddleware);
  return app;
}
