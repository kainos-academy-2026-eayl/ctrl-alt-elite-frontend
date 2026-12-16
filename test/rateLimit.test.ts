import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { jwtVerify } from 'jose';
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

function requestRaw(
  base: string,
  path: string,
  method = 'GET',
): Promise<{ status: number; body: string }> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        method,
        path,
        ...(method === 'POST'
          ? { headers: { 'content-type': 'application/json' } }
          : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString(),
          });
        });
      },
    );
    req.on('error', reject);
    req.end(method === 'POST' ? '{}' : undefined);
  });
}

describe('rate limiting', () => {
  it('identifies the same visitor on both login paths and relays backend throttling', async () => {
    const jwtSecret = 'test-only-client-secret-at-least-32-bytes';
    const identities: string[] = [];
    const backend = await listen(
      createServer((req, res) => {
        if (req.url === '/api/auth/login') {
          identities.push(String(req.headers['x-login-client']));
          res.writeHead(429, {
            'Retry-After': '120',
            'content-type': 'application/json',
          });
          res.end('{"message":"Too many requests."}');
          return;
        }
        res.end('{"products":[]}');
      }),
    );
    const base = await listen(
      createServer(createApp(backend, { jwtSecret, trustProxy: true })),
    );
    for (const path of ['/login', '/api/auth/login']) {
      const form = path === '/login';
      const response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: {
          origin: base,
          'x-forwarded-for': '192.0.2.2, 192.0.2.1',
          'x-login-client': 'untrusted',
          'content-type': form
            ? 'application/x-www-form-urlencoded'
            : 'application/json',
        },
        body: form ? 'email=someone%40example.com&password=test' : '{}',
      });
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('120');
      expect(await response.text()).toContain(
        form ? 'Too many attempts' : 'Too many requests.',
      );
    }
    expect(identities).toHaveLength(2);
    for (const identity of identities) {
      const { payload } = await jwtVerify(
        identity,
        new TextEncoder().encode(jwtSecret),
        {
          issuer: 'ctrl-alt-elite-frontend',
          audience: 'ctrl-alt-elite-login-limit',
          maxTokenAge: '30s',
        },
      );
      expect(payload.sub).toBe('192.0.2.1');
    }
  });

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

  it('limits raw API auth paths after URL dot-segment normalization', async () => {
    const base = await startApp();
    for (let i = 0; i < 10; i++) {
      const path =
        i % 2 === 0 ? '/api/auth/./login' : '/api/x/../auth/register';
      const response = await requestRaw(base, path, 'POST');
      expect(response.status).toBe(i % 2 === 0 ? 401 : 200);
    }

    const blocked = await requestRaw(base, '/api/auth/./login', 'POST');
    expect(blocked.status).toBe(429);
    expect(JSON.parse(blocked.body)).toEqual({
      message: 'Too many requests. Please try again later.',
    });
  });

  it('returns JSON when exact and case-insensitive API paths are limited', async () => {
    const apiPaths: Array<[string, string]> = [
      ['/api/products', '/api'],
      ['/API/products', '/API/products'],
    ];
    for (const [path, blockedPath] of apiPaths) {
      const base = await startApp();
      for (let i = 0; i < 100; i++) {
        expect((await requestRaw(base, path)).status).toBe(200);
      }

      const blocked = await requestRaw(base, blockedPath);
      expect(blocked.status).toBe(429);
      expect(JSON.parse(blocked.body)).toEqual({
        message: 'Too many requests. Please try again later.',
      });
    }
  });
});
