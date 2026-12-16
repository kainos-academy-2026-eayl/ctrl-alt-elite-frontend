import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { createApp } from '../src/app';

describe('anti-clickjacking headers', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer(
      createApp('https://backend.example.test', {
        jwtSecret: 'test-only-profile-secret-with-at-least-32-bytes',
        rateLimit: false,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it.each([
    ['a static asset', '/assets/nav.css'],
    ['an unknown page (404)', '/no-such-page'],
    ['a login-protected redirect', '/account'],
  ])('sets both headers on %s', async (_name, path) => {
    const response = await fetch(`${baseUrl}${path}`, { redirect: 'manual' });

    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    const directives = response.headers
      .get('content-security-policy')
      ?.split(';');
    assert.ok(directives?.includes("frame-ancestors 'none'"));
    assert.ok(directives?.includes("default-src 'self'"));
    assert.ok(
      directives?.includes("form-action 'self' https://checkout.stripe.com"),
    );
  });
});
