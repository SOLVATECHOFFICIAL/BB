import type { Request, Response, NextFunction } from 'express';
import { NonceReplayCache, verifyHmacSignature } from '../crypto.ts';

export function createRequireInternalHmac(secret: string, nonceCache = new NonceReplayCache()) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const timestamp = String(req.headers['x-phantom-timestamp'] ?? '').trim();
    const nonce = String(req.headers['x-phantom-nonce'] ?? '').trim();
    const signature = String(req.headers['x-phantom-signature'] ?? '').trim();
    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : '';

    const result = verifyHmacSignature({
      secret,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      timestamp,
      nonce,
      signature,
      rawBody,
      nonceCache,
    });

    if (!result.valid) {
      res.status(401).json({
        code: 'INVALID_INTERNAL_SIGNATURE',
        error: result.reason,
      });
      return;
    }
    next();
  };
}
