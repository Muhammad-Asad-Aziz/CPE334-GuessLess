import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { RateLimitedError } from '../errors';

export interface LoginRateLimiterOptions {
  maxFailed: number;
  windowSeconds: number;
}

interface FailedAttemptBucket {
  failedCount: number;
  resetTimeMs: number;
}

function resolveClientIpKey(req: Request): string {
  const rawIp = req.ip ?? req.socket?.remoteAddress;
  if (!rawIp) {
    return 'unknown';
  }
  return ipKeyGenerator(rawIp);
}

function setStandardRateLimitHeaders(
  res: Response,
  limit: number,
  windowSeconds: number,
  remaining: number,
  resetSeconds: number
): void {
  if (res.headersSent) {
    return;
  }
  res.setHeader('RateLimit-Policy', `${limit};w=${windowSeconds}`);
  res.setHeader('RateLimit-Limit', String(limit));
  res.setHeader('RateLimit-Remaining', String(remaining));
  res.setHeader('RateLimit-Reset', String(resetSeconds));
}

/**
 * Per-IP failed login rate limiter (NFR-11, SR-06, DD-18).
 * Relies on Express `trust proxy` and counts ONLY actual failed login responses
 * (HTTP 400 / 401) once the response outcome is determined, so concurrent
 * in-flight valid logins from a shared IP never consume failure quota.
 */
export function createLoginRateLimiter(options: LoginRateLimiterOptions): RequestHandler {
  const { maxFailed, windowSeconds } = options;
  const windowMs = windowSeconds * 1000;
  const buckets = new Map<string, FailedAttemptBucket>();

  const cleanupPeriodMs = Math.max(1000, Math.min(windowMs, 2 ** 31 - 1));
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [entryKey, bucket] of buckets) {
      if (bucket.resetTimeMs <= now) {
        buckets.delete(entryKey);
      }
    }
  }, cleanupPeriodMs);
  cleanupInterval.unref?.();

  return function loginRateLimiter(req: Request, res: Response, next: NextFunction): void {
    const key = resolveClientIpKey(req);
    const now = Date.now();
    let bucket = buckets.get(key);
    if (bucket && bucket.resetTimeMs <= now) {
      buckets.delete(key);
      bucket = undefined;
    }

    if (bucket && bucket.failedCount >= maxFailed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetTimeMs - now) / 1000));
      setStandardRateLimitHeaders(res, maxFailed, windowSeconds, 0, retryAfterSeconds);
      if (!res.headersSent) {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      next(new RateLimitedError('Too many failed login attempts. Please try again later.'));
      return;
    }

    let recorded = false;
    const recordOutcome = (): void => {
      if (recorded) {
        return;
      }
      recorded = true;

      const status = res.statusCode;
      const outcomeTime = Date.now();
      let current = buckets.get(key);
      if (current && current.resetTimeMs <= outcomeTime) {
        buckets.delete(key);
        current = undefined;
      }

      if (status === 400 || status === 401) {
        if (!current) {
          current = {
            failedCount: 1,
            resetTimeMs: outcomeTime + windowMs,
          };
          buckets.set(key, current);
        } else {
          current.failedCount += 1;
        }
      }

      const failedCount = current?.failedCount ?? 0;
      const remaining = Math.max(maxFailed - failedCount, 0);
      const resetSeconds = current
        ? Math.max(0, Math.ceil((current.resetTimeMs - outcomeTime) / 1000))
        : windowSeconds;

      setStandardRateLimitHeaders(res, maxFailed, windowSeconds, remaining, resetSeconds);
    };

    const originalWriteHead = res.writeHead;
    res.writeHead = function wrappedWriteHead(
      this: Response,
      statusCode: number,
      ...rest: unknown[]
    ): Response {
      this.statusCode = statusCode;
      recordOutcome();
      return Reflect.apply(originalWriteHead, this, [statusCode, ...rest]) as Response;
    } as Response['writeHead'];

    res.once('finish', recordOutcome);
    next();
  };
}
