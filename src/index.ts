import 'dotenv/config';
import { createApp } from './app';
import { createCorrelatedFetch } from './util/correlation';
import { entraConfig } from './util/entraConfig';

if (!process.env.PORT) {
  throw new Error('PORT environment variable is not set');
}

const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT);

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`);
}

if (!process.env.BACKEND_ORIGIN) {
  throw new Error('BACKEND_ORIGIN environment variable is not set');
}

let BACKEND_ORIGIN: string;
try {
  BACKEND_ORIGIN = new URL(process.env.BACKEND_ORIGIN).origin;
} catch {
  throw new Error(`Invalid BACKEND_ORIGIN: ${process.env.BACKEND_ORIGIN}`);
}

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is not set');
}

if (
  process.env.TRUST_PROXY !== undefined &&
  process.env.TRUST_PROXY !== 'true' &&
  process.env.TRUST_PROXY !== 'false'
) {
  throw new Error('TRUST_PROXY must be true or false');
}

if (
  process.env.RATE_LIMIT !== undefined &&
  process.env.RATE_LIMIT !== 'true' &&
  process.env.RATE_LIMIT !== 'false'
) {
  throw new Error('RATE_LIMIT must be true or false');
}

// Every backend call made while handling a request carries its correlation id.
globalThis.fetch = createCorrelatedFetch(globalThis.fetch, BACKEND_ORIGIN);

const staffEntra = entraConfig(process.env);
const app = createApp(BACKEND_ORIGIN, {
  jwtSecret: process.env.JWT_SECRET,
  trustProxy: process.env.TRUST_PROXY === 'true',
  rateLimit: process.env.RATE_LIMIT !== 'false',
  ...(staffEntra ? { staffEntra } : {}),
});

// Register new controllers / middleware here!

// app.use('/', ...)

// Keep everything below this comment at the bottom of the file
const server = app.listen(PORT, HOST, () => {
  console.log(`Listening on http://${HOST}:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
