import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  CORRELATION_HEADER,
  isSafeCorrelationId,
  runWithCorrelationId,
} from '../util/correlation';

// Health checks and static files would flood the logs without adding insight.
const UNLOGGED_PATHS = /^\/(health$|assets\/|client\/|product-catalog\/)/;

/**
 * Gives every request a correlation id (reusing a safe incoming one), returns
 * it in the response header and logs one JSON summary line in the same shape
 * as the backend, so both services can be joined on correlationId.
 */
export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.get(CORRELATION_HEADER);
  const correlationId =
    incoming && isSafeCorrelationId(incoming) ? incoming : randomUUID();
  res.locals.correlationId = correlationId;
  res.setHeader(CORRELATION_HEADER, correlationId);

  if (UNLOGGED_PATHS.test(req.path)) {
    runWithCorrelationId(correlationId, next);
    return;
  }

  const start = process.hrtime.bigint();
  let routePath: string | undefined;
  let route = req.route;
  Object.defineProperty(req, 'route', {
    configurable: true,
    enumerable: true,
    get: () => route,
    set: (matchedRoute: Request['route']) => {
      route = matchedRoute;
      if (matchedRoute && typeof matchedRoute.path === 'string') {
        routePath = `${req.baseUrl}${matchedRoute.path}`;
      }
    },
  });

  let finalized = false;
  const finalize = (interrupted = false) => {
    if (finalized) return;
    finalized = true;
    const status = res.statusCode;
    const level = interrupted
      ? 'warn'
      : status >= 500
        ? 'error'
        : status >= 400
          ? 'warn'
          : 'info';
    console.log(
      JSON.stringify({
        time: new Date().toISOString(),
        level,
        service: 'frontend',
        msg: 'request',
        correlationId,
        method: req.method,
        // Route pattern only, so ids and query strings are never logged. The
        // API proxy has no route; the backend logs the exact one.
        path:
          routePath ??
          (req.originalUrl.startsWith('/api/') ? '/api/*' : 'unmatched'),
        status: interrupted ? null : status,
        ...(interrupted ? { interrupted: true } : {}),
        durationMs:
          Math.round(Number(process.hrtime.bigint() - start) / 1e4) / 100,
      }),
    );
  };
  res.on('finish', () => finalize());
  res.on('close', () => {
    if (!res.writableFinished) finalize(true);
  });
  runWithCorrelationId(correlationId, next);
}
