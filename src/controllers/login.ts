import type { Request, Response } from 'express';
import { t } from '../i18n/runtime';
import { renderErrorPage } from '../middleware/errorHandler';
import { clearAuthCookie, setAuthCookie } from '../util/authCookie';
import type { LoginSession } from '../util/loginSession';

import { isAdminPath, safeReturnPath } from '../util/returnPath';
import {
  findStaffRole,
  landingPathForRole,
  normaliseRole,
  Role,
} from '../util/staffRoles';

function extractRole(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const user = 'user' in payload ? payload.user : undefined;
  for (const source of [payload, user]) {
    if (
      typeof source === 'object' &&
      source !== null &&
      'role' in source &&
      typeof source.role === 'string'
    ) {
      return normaliseRole(source.role);
    }
  }
  return undefined;
}

function extractToken(payload: unknown): string | undefined {
  return typeof payload === 'object' &&
    payload !== null &&
    'token' in payload &&
    typeof payload.token === 'string' &&
    payload.token.length > 0
    ? payload.token
    : undefined;
}

function extractAccount(payload: unknown): { userId: string; name: string } {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Backend login did not return an account.');
  }
  const account =
    'user' in payload &&
    typeof payload.user === 'object' &&
    payload.user !== null
      ? payload.user
      : payload;
  const id =
    'id' in account
      ? account.id
      : 'userId' in account
        ? account.userId
        : undefined;
  const userId =
    typeof id === 'string'
      ? id
      : typeof id === 'number' && Number.isSafeInteger(id)
        ? String(id)
        : undefined;
  if (!userId?.trim() || userId.length > 128) {
    throw new Error('Backend login did not identify an authenticated user.');
  }
  const firstName =
    'firstName' in account && typeof account.firstName === 'string'
      ? account.firstName.trim()
      : '';
  const lastName =
    'lastName' in account && typeof account.lastName === 'string'
      ? account.lastName.trim()
      : '';
  const email =
    'email' in account && typeof account.email === 'string'
      ? account.email.trim()
      : '';
  return {
    userId,
    name: [firstName, lastName].filter(Boolean).join(' ') || email || 'Account',
  };
}

function isLegacyCustomer(payload: unknown): boolean {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    'role' in payload ||
    'token' in payload ||
    !('user' in payload) ||
    typeof payload.user !== 'object' ||
    payload.user === null
  ) {
    return false;
  }
  const account = payload.user;
  return (
    !('role' in account) &&
    'id' in account &&
    typeof account.id === 'string' &&
    'email' in account &&
    typeof account.email === 'string' &&
    account.email.trim().length > 0
  );
}

export class LoginController {
  constructor(
    private readonly backendOrigin: string,
    private readonly loginSession: LoginSession,
    private readonly microsoftEnabled = false,
  ) {}

  private render(
    res: Response,
    status = 200,
    email = '',
    errorMessage = '',
    returnTo = '',
  ): void {
    res.setHeader('Cache-Control', 'no-store');
    res.render(
      'login',
      {
        email,
        errorMessage,
        returnTo: safeReturnPath(returnTo) ?? '',
        currentYear: new Date().getFullYear(),
        microsoftEnabled: this.microsoftEnabled,
      },
      (error: Error | null, html: string) => {
        if (error) {
          console.error('Unable to load the login page:', error);
          res.redirect('/unavailable');
          return;
        }
        res.status(status).type('html').send(html);
      },
    );
  }

  show = (req: Request, res: Response): void => {
    this.render(res, 200, '', '', safeReturnPath(req.query.returnTo) ?? '');
  };

  microsoftError(res: Response, status: number): void {
    this.render(res, status, '', t('login.error.failed'));
  }

  completeStaffLogin(
    res: Response,
    payload: unknown,
    returnTo: string,
  ): Promise<void> {
    return this.finishLogin(res, payload, returnTo, '', true);
  }

  private async finishLogin(
    res: Response,
    payload: unknown,
    returnTo: string,
    email = '',
    requireStaff = false,
  ): Promise<void> {
    const role =
      extractRole(payload) ??
      (!requireStaff && isLegacyCustomer(payload) ? 'CUSTOMER' : undefined);
    const token = extractToken(payload);
    const destination = landingPathForRole(role);
    if (!destination) {
      console.error('Backend login returned an unknown role:', role);
      this.render(res, 403, email, t('login.error.role'), returnTo);
      return;
    }
    if (requireStaff && (!token || !findStaffRole(role))) {
      console.error('Microsoft sign-in returned an invalid staff login.');
      this.render(res, 502, email, t('login.error.confirm'), returnTo);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const account = extractAccount(payload);
      await this.loginSession.save(res, account.userId, account.name, role);
    } catch (error) {
      console.error(
        'Unable to validate the login session:',
        error instanceof Error ? error.name : 'Unknown error',
      );
      this.render(res, 502, email, t('login.error.confirm'), returnTo);
      return;
    }
    if (token) {
      setAuthCookie(res, token);
    } else {
      clearAuthCookie(res);
    }
    res.redirect(
      303,
      returnTo && isAdminPath(returnTo) === (role !== Role.CUSTOMER)
        ? returnTo
        : destination,
    );
  }

  submit = async (req: Request, res: Response): Promise<void> => {
    if (!req.is('application/x-www-form-urlencoded')) {
      this.render(res, 415, '', t('login.error.form'));
      return;
    }

    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null) {
      this.render(res, 400, '', t('login.error.missing'));
      return;
    }
    const email =
      'email' in body && typeof body.email === 'string'
        ? body.email.trim()
        : '';
    const password =
      'password' in body && typeof body.password === 'string'
        ? body.password
        : '';
    const returnTo =
      'returnTo' in body ? (safeReturnPath(body.returnTo) ?? '') : '';

    if (!email || email.length > 254 || !password || password.length > 128) {
      this.render(res, 400, email, t('login.error.missing'), returnTo);
      return;
    }

    let response: globalThis.Response;
    let payload: unknown;
    try {
      response = await fetch(new URL('/api/auth/login', this.backendOrigin), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(await this.loginSession.loginClientHeaders(req)),
        },
        body: JSON.stringify({ email, password }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 200) {
        payload = await response.json().catch(() => null);
      } else {
        await response.body?.cancel();
      }
    } catch (error) {
      console.error('Unable to reach the backend login API:', error);
      this.render(res, 502, email, t('login.error.unreachable'), returnTo);
      return;
    }

    if (response.status === 200) {
      await this.finishLogin(res, payload, returnTo, email);
    } else if (response.status === 401) {
      this.render(res, 401, email, t('login.error.incorrect'), returnTo);
    } else if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) res.setHeader('Retry-After', retryAfter);
      renderErrorPage(res, 429);
    } else {
      console.error('Backend login failed with status:', response.status);
      this.render(res, 502, email, t('login.error.failed'), returnTo);
    }
  };
}
