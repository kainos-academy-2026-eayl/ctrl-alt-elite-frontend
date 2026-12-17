import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { ServiceUnavailableError } from '../src/util/apiErrors';
import { getWheelStatus, spinWheel, timeLeft } from '../src/util/wheel';

const reward = {
  status: 'ACTIVE',
  prize: 'PERCENT_30',
  code: `SPIN-${'A1'.repeat(16)}`,
  expiresAt: '2026-12-17T12:10:00.000Z',
};

describe('homepage wheel', () => {
  it('requests a server-selected spin and restores it without replaying the win', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json(reward));
    const win = await spinWheel(request);
    assert.equal(win.status, 'ACTIVE');
    assert.equal(win.fromSpin, true);
    assert.equal(win.sector.percent, 30);
    assert.equal(win.code, reward.code);
    assert.equal(win.expiresAt, Date.parse(reward.expiresAt));
    const restored = await getWheelStatus(request);
    assert.deepEqual(restored, { ...win, fromSpin: false });
    assert.deepEqual(
      request.mock.calls.map(([path, init]) => [
        path,
        init?.method ?? 'GET',
        init?.body,
      ]),
      [
        ['/api/wheel/spins', 'POST', '{}'],
        ['/api/wheel', 'GET', undefined],
      ],
    );
  });

  it('checks eligibility instead of repeating a conflicting spin', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ status: 'RESERVED' }));
    assert.deepEqual(await spinWheel(request), { status: 'RESERVED' });
    assert.equal(request.mock.calls[1]?.[0], '/api/wheel');
  });

  it.each([{ prize: 'PERCENT_99' }, { code: '' }, { expiresAt: 'not a date' }])(
    'rejects a malformed active reward: %o',
    async (invalid) => {
      await assert.rejects(
        getWheelStatus(async () => Response.json({ ...reward, ...invalid })),
        ServiceUnavailableError,
      );
    },
  );

  it('counts down to the original expiry even after time away from the page', () => {
    const expiry = Date.parse(reward.expiresAt);
    assert.equal(timeLeft(expiry, expiry - 600_000), '10:00');
    assert.equal(timeLeft(expiry, expiry - 122_500), '02:03');
    assert.equal(timeLeft(expiry, expiry - 1), '00:01');
    assert.equal(timeLeft(expiry, expiry), null);
    assert.equal(timeLeft(expiry, expiry + 60_000), null);
  });
});
