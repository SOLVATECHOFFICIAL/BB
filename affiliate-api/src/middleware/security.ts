import type { Request, Response, NextFunction } from 'express';
import { AffiliateHttpError } from '../types.ts';

export function createSecurityHeadersMiddleware(isProduction: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

export function createCorsMiddleware(allowedOrigins: readonly string[]) {
  const allowSet = new Set(allowedOrigins.map((o) => o.replace(/\/+$/, '')));
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin && allowSet.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization,Content-Type,X-Requested-With'
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      if (origin && !allowSet.has(origin)) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  };
}

export function errorHandlerMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AffiliateHttpError) {
    res.status(err.status).json({ code: err.code, error: err.message });
    return;
  }

  // Express JSON parser malformed body or payload-too-large errors.
  if (typeof err === 'object' && err !== null) {
    const rec = err as { status?: unknown; type?: unknown };
    if (rec.type === 'entity.too.large' || rec.status === 413) {
      res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', error: 'Request payload exceeds limit.' });
      return;
    }
    if (rec.type === 'entity.parse.failed' || rec.status === 400) {
      res.status(400).json({ code: 'INVALID_JSON', error: 'Malformed JSON request body.' });
      return;
    }
  }

  console.error('[affiliate-api] Unhandled error:', err instanceof Error ? err.message : 'unknown');
  res.status(500).json({ code: 'INTERNAL_ERROR', error: 'An unexpected error occurred.' });
}
