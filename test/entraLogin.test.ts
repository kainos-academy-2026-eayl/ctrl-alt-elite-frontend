import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, it, vi } from 'vitest';

const msal = vi.hoisted(() => ({
  requests: [] as Record<string, unknown>[],
  exchanges: [] as Record<string, unknown>[],
  rejectExchange: false,
}));

vi.mock('@azure/msal-node', () => ({
  ConfidentialClientApplication: class {
    async getAuthCodeUrl(input: Record<string, unknown>) {
      msal.requests.push(input);
      return `https://login.microsoftonline.com/test?state=${String(input.state)}`;
    }
    async acquireTokenByCode(input: Record<string, unknown>) {
      msal.exchanges.push(input);
      if (msal.rejectExchange) {
        throw Object.assign(new Error('AADSTS7000215: private-test-detail'), {
          errorCode: 'invalid_client',
        });
      }
      return { idToken: 'signed-test-id-token' };
    }
  },
}));

import { createApp } from '../src/app';
import { entraConfig } from '../src/util/entraConfig';

const tenantId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const clientId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const config = {
  tenantId,
  clientId,
  clientSecret: 'test-only-secret',
  redirectUri: 'http://localhost:3000/auth/microsoft/callback',
};

function listen(server: Server): Promise<string> {
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
}

describe('Microsoft staff sign-in', () => {
  let frontend: Server;
  let backend: Server;
  let origin: string;
  let exchanges = 0;
  let backendStatus = 200;
  let backendPayload: Record<string, unknown> = {
    userId: 'staff-1',
    firstName: 'Alex',
    role: 'ADMIN',
    token: 'backend-token',
  };
  let basketRequests = 0;

  beforeAll(async () => {
    backend = createServer((req, res) => {
      if (req.url?.startsWith('/api/baskets/')) {
        basketRequests++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      if (req.url !== '/api/auth/entra') {
        res.writeHead(404).end();
        return;
      }
      exchanges++;
      res.writeHead(backendStatus, { 'content-type': 'application/json' });
      res.end(JSON.stringify(backendPayload));
    });
    frontend = createServer(
      createApp(await listen(backend), {
        jwtSecret: 'test-only-secret-at-least-32-bytes-long',
        staffEntra: config,
        rateLimit: false,
      }),
    );
    origin = await listen(frontend);
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((resolve) => frontend.close(() => resolve())),
      new Promise<void>((resolve) => backend.close(() => resolve())),
    ]);
  });

  async function start(returnTo = '/admin/orders') {
    const response = await fetch(
      `${origin}/auth/microsoft?returnTo=${encodeURIComponent(returnTo)}`,
      {
        redirect: 'manual',
      },
    );
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location') ?? '');
    const cookie = response.headers
      .getSetCookie()
      .find((entry) => entry.startsWith('ctrl_alt_elite_entra='));
    assert.ok(cookie);
    assert.match(cookie, /HttpOnly/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return {
      state: location.searchParams.get('state'),
      cookie: cookie.split(';')[0],
    };
  }

  it('requests a fresh Microsoft sign-in after website logout', async () => {
    const logout = await fetch(`${origin}/logout`, {
      method: 'POST',
      headers: { origin },
      redirect: 'manual',
    });
    assert.equal(logout.status, 303);
    await start();
    assert.equal(msal.requests.at(-1)?.prompt, 'login');
  });

  it('uses PKCE, state and nonce and creates a session only after a linked staff response', async () => {
    const page = await fetch(`${origin}/login`);
    assert.match(await page.text(), /Staff: sign in with Microsoft/);
    const returnPage = await fetch(
      `${origin}/login?returnTo=%2Fadmin%2Forders`,
    );
    assert.match(await returnPage.text(), /returnTo=%2Fadmin%2Forders/i);
    const { state, cookie } = await start();
    const input = msal.requests.at(-1);
    assert.equal(input?.codeChallengeMethod, 'S256');
    assert.ok(input?.nonce);
    const response = await fetch(
      `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
      {
        headers: { cookie: cookie ?? '' },
        redirect: 'manual',
      },
    );
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/admin/orders');
    assert.match(
      response.headers.getSetCookie().join('; '),
      /auth_token=backend-token/,
    );
    assert.ok(msal.exchanges.at(-1)?.nonce);
    assert.ok(msal.exchanges.at(-1)?.codeVerifier);
  });

  it('does not load customer basket navigation for Microsoft auth routes', async () => {
    const before = basketRequests;
    const { state, cookie } = await start();
    await fetch(
      `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
      {
        headers: {
          cookie: `${cookie}; basket_id=00000000-0000-4000-8000-000000000001`,
        },
        redirect: 'manual',
      },
    );
    assert.equal(basketRequests, before);
  });

  it('rejects successful backend responses for customer accounts', async () => {
    backendPayload = {
      userId: 'customer-1',
      firstName: 'Customer',
      role: 'CUSTOMER',
      token: 'customer-token',
    };
    try {
      const { state, cookie } = await start();
      const response = await fetch(
        `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
        {
          headers: { cookie: cookie ?? '' },
          redirect: 'manual',
        },
      );
      assert.equal(response.status, 502);
      const sessionCookies = response.headers.getSetCookie().join('; ');
      assert.doesNotMatch(sessionCookies, /auth_token=/);
      assert.doesNotMatch(sessionCookies, /ctrl_alt_elite_login=/);
    } finally {
      backendPayload = {
        userId: 'staff-1',
        firstName: 'Alex',
        role: 'ADMIN',
        token: 'backend-token',
      };
    }
  });

  it('rejects successful backend responses without a token', async () => {
    backendPayload = {
      userId: 'staff-1',
      firstName: 'Alex',
      role: 'ADMIN',
    };
    try {
      const { state, cookie } = await start();
      const response = await fetch(
        `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
        {
          headers: { cookie: cookie ?? '' },
          redirect: 'manual',
        },
      );
      assert.equal(response.status, 502);
      const sessionCookies = response.headers.getSetCookie().join('; ');
      assert.doesNotMatch(sessionCookies, /auth_token=/);
      assert.doesNotMatch(sessionCookies, /ctrl_alt_elite_login=/);
    } finally {
      backendPayload = {
        userId: 'staff-1',
        firstName: 'Alex',
        role: 'ADMIN',
        token: 'backend-token',
      };
    }
  });

  it('rejects a mismatched state before contacting Microsoft or the backend', async () => {
    const { cookie } = await start();
    const before = exchanges;
    const response = await fetch(
      `${origin}/auth/microsoft/callback?code=test-code&state=wrong`,
      {
        headers: { cookie: cookie ?? '' },
        redirect: 'manual',
      },
    );
    assert.equal(response.status, 401);
    assert.equal(exchanges, before);
    assert.doesNotMatch(
      response.headers.getSetCookie().join('; '),
      /auth_token=/,
    );
  });

  it('does not create a session when the backend refuses the identity', async () => {
    backendStatus = 401;
    try {
      const { state, cookie } = await start('//evil.example');
      const response = await fetch(
        `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
        {
          headers: { cookie: cookie ?? '' },
          redirect: 'manual',
        },
      );
      assert.equal(response.status, 401);
      assert.doesNotMatch(
        response.headers.getSetCookie().join('; '),
        /auth_token=/,
      );
    } finally {
      backendStatus = 200;
    }
  });

  it('does not create a session when Microsoft rejects the code or nonce', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    msal.rejectExchange = true;
    try {
      const { state, cookie } = await start();
      const before = exchanges;
      const response = await fetch(
        `${origin}/auth/microsoft/callback?code=test-code&state=${state}`,
        { headers: { cookie: cookie ?? '' }, redirect: 'manual' },
      );
      assert.equal(response.status, 502);
      assert.equal(exchanges, before);
      assert.doesNotMatch(
        response.headers.getSetCookie().join('; '),
        /auth_token=/,
      );
      const log = JSON.stringify(logger.mock.calls);
      assert.match(log, /AADSTS7000215/);
      assert.match(log, /invalid_client/);
      assert.doesNotMatch(log, /private-test-detail/);
    } finally {
      msal.rejectExchange = false;
      logger.mockRestore();
    }
  });

  it('marks the temporary login cookie secure for HTTPS callbacks', async () => {
    const app = createServer(
      createApp('http://127.0.0.1:1', {
        jwtSecret: 'test-only-secret-at-least-32-bytes-long',
        staffEntra: {
          ...config,
          redirectUri: 'https://test.example/auth/microsoft/callback',
        },
        rateLimit: false,
      }),
    );
    try {
      const base = await listen(app);
      const response = await fetch(`${base}/auth/microsoft`, {
        redirect: 'manual',
      });
      assert.match(response.headers.getSetCookie().join('; '), /;\s*Secure/i);
    } finally {
      await new Promise<void>((resolve) => app.close(() => resolve()));
    }
  });
});

it('requires valid opt-in configuration and a secure callback', () => {
  assert.equal(entraConfig({}), undefined);
  assert.throws(() => entraConfig({ ENTRA_STAFF_ENABLED: 'true' }));
  assert.throws(() =>
    entraConfig({
      ENTRA_STAFF_ENABLED: 'true',
      ENTRA_TENANT_ID: tenantId,
      ENTRA_CLIENT_ID: clientId,
      ENTRA_CLIENT_SECRET: 'test',
      ENTRA_REDIRECT_URI: 'http://example.org/auth/microsoft/callback',
    }),
  );
});
