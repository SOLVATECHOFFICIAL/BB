import type { Request, Response, NextFunction } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyFn: (req: Request) => string;
  code?: string;
  message?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, number[]>();
  const maxKeys = 20_000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = options.keyFn(req) || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= options.maxRequests) {
      res.status(429).json({
        code: options.code ?? 'RATE_LIMITED',
        error: options.message ?? 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }

    active.push(now);
    if (!buckets.has(key) && buckets.size >= maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
    buckets.set(key, active);
    next();
  };
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}
