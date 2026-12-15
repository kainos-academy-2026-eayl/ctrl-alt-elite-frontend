import type { NextFunction, Request, Response } from 'express';

/**
 * Stops the site being embedded in a frame on any origin (anti-clickjacking).
 * X-Frame-Options covers older browsers; frame-ancestors is the modern
 * equivalent. This is not a full CSP.
 */
export function securityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  next();
}
