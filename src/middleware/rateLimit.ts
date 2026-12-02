import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { renderErrorPage } from './errorHandler';

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_MINUTE = 60 * 1000;

function tooManyRequests(req: Request, res: Response): void {
  if (req.originalUrl.startsWith('/api/')) {
    res
      .status(429)
      .json({ message: 'Too many requests. Please try again later.' });
    return;
  }
  renderErrorPage(res, 429);
}

/** Counts per visitor IP, so `trust proxy` must be set when behind Azure. */
function limiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: tooManyRequests,
  });
}

/** Slows down password guessing and bulk account creation. */
export function createAuthRateLimit(limit = 10): RequestHandler {
  return limiter(FIFTEEN_MINUTES, limit);
}

/** Stops one visitor flooding the backend through the API proxy. */
export function createApiRateLimit(limit = 100): RequestHandler {
  return limiter(ONE_MINUTE, limit);
}
