import { AsyncLocalStorage } from 'node:async_hooks';

export const CORRELATION_HEADER = 'x-correlation-id';

const SAFE_ID = /^[\w-]{1,64}$/;
const storage = new AsyncLocalStorage<string>();

export function isSafeCorrelationId(value: string | undefined): boolean {
  return value !== undefined && SAFE_ID.test(value);
}

export function runWithCorrelationId<T>(id: string, callback: () => T): T {
  return storage.run(id, callback);
}

export function currentCorrelationId(): string | undefined {
  return storage.getStore();
}

function requestUrl(input: Parameters<typeof fetch>[0]): URL | undefined {
  try {
    if (input instanceof URL) return input;
    if (typeof input === 'string') return new URL(input);
    return new URL(input.url);
  } catch {
    return undefined;
  }
}

/**
 * Wraps fetch so calls to the backend carry the current request's correlation
 * id. Other hosts (e.g. the postcode API) never receive it.
 */
export function createCorrelatedFetch(
  baseFetch: typeof fetch,
  backendOrigin: string,
): typeof fetch {
  const origin = new URL(backendOrigin).origin;

  return (input, init) => {
    const id = currentCorrelationId();
    if (!id || requestUrl(input)?.origin !== origin) {
      return baseFetch(input, init);
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set(CORRELATION_HEADER, id);
    return baseFetch(input, { ...init, headers, redirect: 'error' });
  };
}
