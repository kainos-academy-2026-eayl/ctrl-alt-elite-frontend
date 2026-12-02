import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, it, vi } from 'vitest';
import { createApp } from '../src/app';
import {
  createCorrelatedFetch,
  runWithCorrelationId,
} from '../src/util/correlation';

const TEST_JWT_SECRET = 'test-only-correlation-secret-with-at-least-32-bytes';

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('correlation id forwarding', () => {
  const backendCalls: { path: string; correlationId: string | undefined }[] =
    [];
  const backend = createServer((req, res) => {
    backendCalls.push({
      path: req.url ?? '',
      correlationId: req.headers['x-correlation-id'] as string | undefined,
    });
    req.resume();
    req.on('end', () => {
      const status = req.url === '/api/auth/login' ? 401 : 200;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(status === 200 ? '{}' : '{"message":"Incorrect"}');
    });
  });
  const realFetch = globalThis.fetch;
  let frontend: Server;
  let frontendBase: string;

  beforeAll(async () => {
    const backendBase = await listen(backend);
    vi.stubGlobal('fetch', createCorrelatedFetch(realFetch, backendBase));
    frontend = createServer(
      createApp(backendBase, { jwtSecret: TEST_JWT_SECRET, rateLimit: false }),
    );
    frontendBase = await listen(frontend);
  });

  afterEach(() => {
    backendCalls.length = 0;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await close(frontend);
    await close(backend);
  });

  it('sends the same id to the backend after a form body is parsed', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const response = await realFetch(`${frontendBase}/login`, {
      method: 'POST',
      headers: {
        origin: frontendBase,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'email=someone%40example.com&password=wrong',
    });
    await response.text();

    const id = response.headers.get('x-correlation-id');
    assert.ok(id);
    const login = backendCalls.find((call) => call.path === '/api/auth/login');
    assert.equal(login?.correlationId, id);
    for (const call of backendCalls) assert.equal(call.correlationId, id);
  });

  it('logs one JSON request line with the route pattern and no query string', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const response = await realFetch(
      `${frontendBase}/api/products?email=someone@example.com`,
      { headers: { 'x-correlation-id': 'abc-123' } },
    );
    await response.text();

    assert.equal(response.headers.get('x-correlation-id'), 'abc-123');
    assert.equal(backendCalls[0]?.correlationId, 'abc-123');
    const lines = log.mock.calls.map((call) => String(call[0]));
    assert.equal(lines.length, 1);
    const line = JSON.parse(lines[0] ?? '');
    assert.equal(line.service, 'frontend');
    assert.equal(line.msg, 'request');
    assert.equal(line.correlationId, 'abc-123');
    assert.equal(line.path, '/api/*');
    assert.equal(line.status, 200);
    assert.doesNotMatch(lines[0] ?? '', /someone@example\.com/);
  });

  it('replaces an unsafe incoming id', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const response = await realFetch(`${frontendBase}/api/products`, {
      headers: { 'x-correlation-id': 'bad id; drop table' },
    });
    await response.text();

    const id = response.headers.get('x-correlation-id');
    assert.match(id ?? '', /^[0-9a-f-]{36}$/);
    assert.equal(backendCalls[0]?.correlationId, id);
  });
});

describe('createCorrelatedFetch', () => {
  it('only adds the header for the backend origin', async () => {
    const seen: Headers[] = [];
    const baseFetch = (async (_input: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response('{}');
    }) as typeof fetch;
    const correlated = createCorrelatedFetch(
      baseFetch,
      'https://backend.example.test',
    );

    await runWithCorrelationId('abc-123', async () => {
      await correlated('https://backend.example.test/api/products', {
        headers: { accept: 'application/json' },
      });
      await correlated(new URL('https://api.postcodes.io/postcodes/BT1'));
    });

    assert.equal(seen[0]?.get('x-correlation-id'), 'abc-123');
    assert.equal(seen[0]?.get('accept'), 'application/json');
    assert.equal(seen[1]?.get('x-correlation-id'), null);
  });

  it('rejects backend redirects instead of forwarding the correlation id', async () => {
    let forwardedCorrelationId: string | undefined;
    const destination = createServer((req, res) => {
      forwardedCorrelationId = req.headers['x-correlation-id'] as
        | string
        | undefined;
      res.end();
    });
    const destinationBase = await listen(destination);
    const backend = createServer((_req, res) => {
      res.writeHead(302, { location: destinationBase });
      res.end();
    });
    const backendBase = await listen(backend);
    const correlated = createCorrelatedFetch(globalThis.fetch, backendBase);

    try {
      await runWithCorrelationId('abc-123', async () => {
        await assert.rejects(correlated(backendBase));
      });
      assert.equal(forwardedCorrelationId, undefined);
    } finally {
      await close(backend);
      await close(destination);
    }
  });
});
