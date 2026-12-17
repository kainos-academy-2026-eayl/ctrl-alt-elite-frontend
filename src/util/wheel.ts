import { ServiceUnavailableError, throwForSharedStatus } from './apiErrors';
import { submitJson } from './apiResponse';

const WHEEL_PATH = '/api/wheel';
const TIMEOUT_MS = 10_000;

// Clockwise from the pointer. The template and the spin animation use the same angles.
export const WHEEL_SECTORS = [25, 30, null, 10, 15, 20].map(
  (percent, index, sectors) => ({
    prize: percent === null ? 'FREE_DELIVERY' : `PERCENT_${percent}`,
    percent,
    angle: (index * 360) / sectors.length,
  }),
);

export interface ActiveReward {
  status: 'ACTIVE';
  sector: (typeof WHEEL_SECTORS)[number];
  code: string;
  expiresAt: number;
  fromSpin: boolean;
}

export type WheelStatus =
  | ActiveReward
  | { status: 'READY' | 'RESERVED' | 'REDEEMED' };

export function isWheelCode(code: unknown): code is string {
  return typeof code === 'string' && /^SPIN-[A-F0-9]{32}$/.test(code);
}

function readReward(body: unknown, fromSpin: boolean): ActiveReward {
  if (
    typeof body === 'object' &&
    body !== null &&
    'status' in body &&
    body.status === 'ACTIVE' &&
    'prize' in body &&
    'code' in body &&
    isWheelCode(body.code) &&
    'expiresAt' in body &&
    typeof body.expiresAt === 'string'
  ) {
    const sector = WHEEL_SECTORS.find((entry) => entry.prize === body.prize);
    const expiresAt = Date.parse(body.expiresAt);
    if (sector && Number.isFinite(expiresAt)) {
      return { status: 'ACTIVE', sector, code: body.code, expiresAt, fromSpin };
    }
  }
  throw new ServiceUnavailableError('Invalid wheel reward.');
}

export async function getWheelStatus(fetchImpl = fetch): Promise<WheelStatus> {
  const response = await fetchImpl(WHEEL_PATH, {
    cache: 'no-store',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  throwForSharedStatus(response.status);
  if (!response.ok) throw new ServiceUnavailableError();
  const body: unknown = await response.json();
  if (
    typeof body === 'object' &&
    body !== null &&
    'status' in body &&
    (body.status === 'READY' ||
      body.status === 'RESERVED' ||
      body.status === 'REDEEMED')
  ) {
    return { status: body.status };
  }
  return readReward(body, false);
}

export async function spinWheel(fetchImpl = fetch): Promise<WheelStatus> {
  const result = await submitJson(
    `${WHEEL_PATH}/spins`,
    'POST',
    {},
    fetchImpl,
    TIMEOUT_MS,
  );
  if (!result) throw new ServiceUnavailableError();
  // Another tab may have reserved or redeemed the reward since the dialog opened.
  if (result.status === 409) return getWheelStatus(fetchImpl);
  throwForSharedStatus(result.status);
  if (!result.ok) throw new ServiceUnavailableError();
  return readReward(result.body, true);
}

export function timeLeft(expiresAt: number, now = Date.now()): string | null {
  const seconds = Math.ceil((expiresAt - now) / 1000);
  if (seconds <= 0) return null;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
