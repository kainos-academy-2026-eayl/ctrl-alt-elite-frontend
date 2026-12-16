import { createHash, randomBytes } from 'node:crypto';
import { ConfidentialClientApplication } from '@azure/msal-node';
import type { CookieOptions, Request, Response } from 'express';
import { EncryptJWT, jwtDecrypt } from 'jose';
import type { EntraConfig } from '../util/entraConfig';
import { safeReturnPath } from '../util/returnPath';
import type { LoginController } from './login';

const cookieName = 'ctrl_alt_elite_entra';

function logSignInError(message: string, error: unknown): void {
  const name = error instanceof Error ? error.name : 'Unknown error';
  const microsoftCode =
    error instanceof Error
      ? /\bAADSTS\d{5,8}\b/.exec(error.message)?.[0]
      : undefined;
  const code =
    typeof error === 'object' &&
    error !== null &&
    'errorCode' in error &&
    typeof error.errorCode === 'string' &&
    /^[a-z0-9_]{1,60}$/.test(error.errorCode)
      ? error.errorCode
      : undefined;
  console.error(message, {
    name,
    ...(code ? { code } : {}),
    ...(microsoftCode ? { microsoftCode } : {}),
  });
}
export class EntraLoginController {
  private readonly key: Uint8Array;
  private readonly cookieOptions: CookieOptions;

  constructor(
    private readonly config: EntraConfig,
    secret: string,
    private readonly backendOrigin: string,
    private readonly login: LoginController,
  ) {
    if (Buffer.byteLength(secret, 'utf8') < 32)
      throw new Error('JWT_SECRET must contain at least 32 bytes.');
    this.key = createHash('sha256')
      .update('entra-login-state:')
      .update(secret)
      .digest();
    this.cookieOptions = {
      httpOnly: true,
      sameSite: 'lax',
      secure:
        process.env.NODE_ENV === 'production' ||
        new URL(config.redirectUri).protocol === 'https:',
      path: '/auth/microsoft',
    };
  }

  private createClient(): ConfidentialClientApplication {
    // Keep MSAL's token cache request-scoped; the site never uses refresh tokens.
    return new ConfidentialClientApplication({
      auth: {
        clientId: this.config.clientId,
        authority: `https://login.microsoftonline.com/${this.config.tenantId}`,
        clientSecret: this.config.clientSecret,
      },
    });
  }

  start = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256')
      .update(verifier)
      .digest('base64url');
    const returnTo = safeReturnPath(req.query.returnTo) ?? '';
    try {
      const cookie = await new EncryptJWT({ state, nonce, verifier, returnTo })
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .encrypt(this.key);
      const url = await this.createClient().getAuthCodeUrl({
        scopes: ['openid', 'profile'],
        redirectUri: this.config.redirectUri,
        state,
        nonce,
        codeChallenge,
        codeChallengeMethod: 'S256',
        prompt: 'login',
        responseMode: 'query',
      });
      res.cookie(cookieName, cookie, {
        ...this.cookieOptions,
        maxAge: 5 * 60_000,
      });
      res.redirect(302, url);
    } catch (error) {
      logSignInError('Unable to start Microsoft sign-in:', error);
      this.login.microsoftError(res, 502);
    }
  };

  callback = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.clearCookie(cookieName, this.cookieOptions);
    const cookies = (req.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.startsWith(`${cookieName}=`));
    if (
      cookies.length !== 1 ||
      typeof req.query.code !== 'string' ||
      typeof req.query.state !== 'string'
    ) {
      this.login.microsoftError(res, 401);
      return;
    }
    try {
      const rawCookie = cookies[0]?.slice(cookieName.length + 1);
      if (!rawCookie || rawCookie.length > 3800) {
        this.login.microsoftError(res, 401);
        return;
      }
      const { payload } = await jwtDecrypt(rawCookie, this.key, {
        keyManagementAlgorithms: ['dir'],
        contentEncryptionAlgorithms: ['A256GCM'],
        requiredClaims: ['iat', 'exp'],
      });
      if (
        typeof payload.state !== 'string' ||
        payload.state !== req.query.state ||
        typeof payload.nonce !== 'string' ||
        typeof payload.verifier !== 'string' ||
        typeof payload.returnTo !== 'string'
      ) {
        this.login.microsoftError(res, 401);
        return;
      }
      const result = await this.createClient().acquireTokenByCode({
        code: req.query.code,
        redirectUri: this.config.redirectUri,
        scopes: ['openid', 'profile'],
        codeVerifier: payload.verifier,
        nonce: payload.nonce,
      });
      if (!result?.idToken) {
        this.login.microsoftError(res, 401);
        return;
      }
      const response = await fetch(
        new URL('/api/auth/entra', this.backendOrigin),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: result.idToken }),
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        this.login.microsoftError(res, response.status === 401 ? 401 : 502);
        return;
      }
      const account: unknown = await response.json();
      await this.login.completeStaffLogin(
        res,
        account,
        safeReturnPath(payload.returnTo) ?? '',
      );
    } catch (error) {
      logSignInError('Microsoft sign-in failed:', error);
      this.login.microsoftError(res, 502);
    }
  };
}
