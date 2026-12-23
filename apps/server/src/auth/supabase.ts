import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import type { Config } from '../config.ts';
import { AppError } from '../lib/errors.ts';
import { NetworkError, request } from '../lib/http.ts';

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}
export interface Identity {
  id: string;
  email: string;
}

const down = () => new AppError(503, 'auth_unavailable', 'The sign-in service is not responding. Try again in a moment.');

/** Talks to Supabase Auth from the server, so session tokens never reach browser JavaScript. */
export function createAuth(config: Config) {
  const base = `${config.SUPABASE_URL}/auth/v1`;
  const headers = { apikey: config.SUPABASE_PUBLISHABLE_KEY, 'content-type': 'application/json' };
  const jwks = createRemoteJWKSet(new URL(`${base}/.well-known/jwks.json`));
  const secret = config.SUPABASE_JWT_SECRET ? new TextEncoder().encode(config.SUPABASE_JWT_SECRET) : null;

  async function call(path: string, body: unknown, options: { method?: string; token?: string } = {}) {
    try {
      return await request(`${base}${path}`, {
        method: options.method ?? 'POST',
        headers: { ...headers, ...(options.token ? { authorization: `Bearer ${options.token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        timeoutMs: 15_000,
      });
    } catch (err) {
      if (err instanceof NetworkError) throw down();
      throw err;
    }
  }

  function toSession(body: unknown): Session | null {
    const s = body as { access_token?: string; refresh_token?: string; expires_in?: number } | null;
    return s?.access_token && s.refresh_token
      ? { accessToken: s.access_token, refreshToken: s.refresh_token, expiresIn: s.expires_in ?? 3600 }
      : null;
  }

  function fail(res: { status: number; body: unknown }, fallback: string): never {
    const b = res.body as { error_code?: string; code?: string; msg?: string; message?: string } | null;
    const code = String(b?.error_code ?? b?.code ?? '');
    if (res.status >= 500) throw down();
    if (res.status === 429) throw new AppError(429, 'too_many_attempts', 'Too many attempts. Wait a few minutes and try again.');
    const text: Record<string, string> = {
      invalid_credentials: 'That email and password do not match.',
      email_not_confirmed: 'Confirm your email first. Check your inbox for the link.',
      user_already_exists: 'You already have an account. Sign in instead.',
      weak_password: 'Choose a stronger password.',
      same_password: 'Choose a password you have not used before.',
      signup_disabled: 'Sign-ups are turned off in Supabase.',
    };
    throw new AppError(400, code || 'auth_failed', text[code] ?? b?.msg ?? b?.message ?? fallback);
  }

  function identityFrom(claims: JWTPayload): Identity | null {
    return typeof claims.sub === 'string' && typeof claims.email === 'string' && claims.role === 'authenticated' && claims.is_anonymous !== true
      ? { id: claims.sub, email: claims.email.toLowerCase() }
      : null;
  }

  return {
    async signIn(email: string, password: string): Promise<Session> {
      const res = await call('/token?grant_type=password', { email, password });
      return toSession(res.body) ?? fail(res, 'Could not sign in.');
    },
    /** Null when Supabase wants the email address confirmed first. */
    async signUp(email: string, password: string): Promise<Session | null> {
      const redirect = encodeURIComponent(`${config.APP_URL}/auth/callback`);
      const res = await call(`/signup?redirect_to=${redirect}`, { email, password });
      if (res.status >= 400) fail(res, 'Could not create the account.');
      return toSession(res.body);
    },
    async recover(email: string): Promise<void> {
      const redirect = encodeURIComponent(`${config.APP_URL}/auth/callback?next=reset`);
      const res = await call(`/recover?redirect_to=${redirect}`, { email });
      if (res.status >= 400) fail(res, 'Could not send the email.');
    },
    async updatePassword(token: string, password: string): Promise<void> {
      const res = await call('/user', { password }, { method: 'PUT', token });
      if (res.status >= 400) fail(res, 'Could not change the password.');
    },
    /** Null when the session is over. */
    async refresh(refreshToken: string): Promise<Session | null> {
      const res = await call('/token?grant_type=refresh_token', { refresh_token: refreshToken });
      if (res.status >= 500 || res.status === 429) throw down();
      return toSession(res.body);
    },
    async signOut(token: string): Promise<void> {
      await call('/logout?scope=local', undefined, { token }).catch(() => undefined);
    },
    /** Checks the signature locally. Supports current projects (public keys) and older ones (shared secret). */
    async verify(token: string): Promise<Identity | null> {
      let alg: string | undefined;
      try {
        alg = decodeProtectedHeader(token).alg;
      } catch {
        return null;
      }
      if (alg === 'HS256' && !secret) {
        // An older project without its secret configured: ask Supabase itself.
        const res = await call('/user', undefined, { method: 'GET', token });
        if (res.status >= 500) throw down();
        const u = res.body as { id?: string; email?: string } | null;
        return res.status === 200 && u?.id && u.email ? { id: u.id, email: u.email.toLowerCase() } : null;
      }
      try {
        const options = { audience: 'authenticated', clockTolerance: 5 };
        const { payload } =
          alg === 'HS256' ? await jwtVerify(token, secret!, { ...options, algorithms: ['HS256'] }) : await jwtVerify(token, jwks, { ...options, algorithms: ['ES256', 'RS256', 'EdDSA'] });
        return identityFrom(payload);
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_JWKS_TIMEOUT' || err instanceof TypeError) throw down();
        return null;
      }
    },
  };
}
export type Auth = ReturnType<typeof createAuth>;
