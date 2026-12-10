import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import { RateLimitedError } from '../errors';

export interface LoginRateLimiterOptions {
  maxFailed: number;
  windowSeconds: number;
}

/**
 * Per-IP failed login rate limiter (NFR-11, SR-06, DD-18).
 * Relies on Express `trust proxy` and skips HTTP < 400 so successful logins do not consume quota.
 */
export function createLoginRateLimiter(
  options: LoginRateLimiterOptions
): RateLimitRequestHandler {
  return rateLimit({
    windowMs: options.windowSeconds * 1000,
    limit: options.maxFailed,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new RateLimitedError('Too many failed login attempts. Please try again later.'));
    },
  });
}
