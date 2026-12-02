import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

const servers: Server[] = [];

function listen(server: Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

/** Fake backend: every login fails, everything else returns an empty list. */
async function startApp(): Promise<string> {
  const backend = await listen(
    createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/auth/login') {
        res.statusCode = 401;
        res.end(JSON.stringify({ message: 'Invalid email or password.' }));
        return;
      }
      res.end('[]');
    }),
  );
  return listen(createServer(createApp(backend)));
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

function submitLogin(base: string): Promise<Response> {
  return fetch(`${base}/login`, {
    method: 'POST',
    headers: {
      origin: base,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'email=someone%40example.com&password=wrong-password',
    redirect: 'manual',
  });
}

describe('rate limiting', () => {
  it('blocks the 11th login attempt and shares the limit with the auth API', async () => {
    const base = await startApp();
    for (let i = 0; i < 10; i++) {
      expect((await submitLogin(base)).status).toBe(401);
    }

    const page = await submitLogin(base);
    expect(page.status).toBe(429);
    expect(page.headers.get('retry-after')).toBeTruthy();
    expect(await page.text()).toContain('Too many attempts');

    const api = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(api.status).toBe(429);
    expect(await api.json()).toEqual({
      message: 'Too many requests. Please try again later.',
    });
  });

  it('allows 100 API calls a minute, then returns 429', async () => {
    const base = await startApp();
    for (let i = 0; i < 100; i++) {
      expect((await fetch(`${base}/api/products`)).status).toBe(200);
    }
    expect((await fetch(`${base}/api/products`)).status).toBe(429);
  });
});
