import { recoverSchema, sessionHandoffSchema, signInSchema, signUpSchema, updatePasswordSchema } from '@scc/shared';
import { parseCookie } from 'cookie';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Auth, Session } from '../auth/supabase.ts';
import type { App } from '../context.ts';
import { sha256 } from '../lib/crypto.ts';
import { AppError } from '../lib/errors.ts';
import { ensureUser } from '../services/users.ts';
import { parse } from './http.ts';

const ACCESS = 'scc_access';
const REFRESH = 'scc_refresh';
const MONTH = 30 * 24 * 60 * 60 * 1000;

export function authRoutes(app: App, auth: Auth) {
  const { config } = app;
  const cookie = { httpOnly: true, secure: config.isProd, sameSite: 'lax' as const, path: '/api' };

  const setSession = (res: Response, s: Session) => {
    res.cookie(ACCESS, s.accessToken, { ...cookie, maxAge: s.expiresIn * 1000 });
    res.cookie(REFRESH, s.refreshToken, { ...cookie, maxAge: MONTH });
  };
  const clearSession = (res: Response) => {
    res.clearCookie(ACCESS, cookie);
    res.clearCookie(REFRESH, cookie);
  };

  const allowed = (email: string) => config.ALLOWED_EMAILS.includes(email.trim().toLowerCase());
  const assertAllowed = (email: string) => {
    if (!allowed(email)) throw new AppError(403, 'not_allowed', 'This is a private app, and this email is not on its list (ALLOWED_EMAILS).');
  };

  /** Accepts a session only for a listed email, and prepares that person's workspace. */
  async function admit(res: Response, session: Session): Promise<void> {
    const who = await auth.verify(session.accessToken);
    if (!who) throw new AppError(401, 'invalid_session', 'That sign-in could not be verified. Try again.');
    assertAllowed(who.email);
    await ensureUser(app, who);
    setSession(res, session);
  }

  // A page loads several things at once. If the session needs renewing, they all share one renewal.
  const renewing = new Map<string, Promise<Session | null>>();
  function renew(refreshToken: string): Promise<Session | null> {
    const key = sha256(refreshToken);
    let task = renewing.get(key);
    if (!task) {
      task = auth.refresh(refreshToken).finally(() => setTimeout(() => renewing.delete(key), 10_000).unref());
      renewing.set(key, task);
    }
    return task;
  }

  async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
    const cookies = parseCookie(req.headers.cookie ?? '');
    let token = cookies[ACCESS];
    let who = token ? await auth.verify(token) : null;
    if (!who && cookies[REFRESH]) {
      const session = await renew(cookies[REFRESH]);
      if (session) {
        token = session.accessToken;
        who = await auth.verify(token);
        if (who) setSession(res, session);
      }
    }
    if (!who || !token) {
      clearSession(res);
      throw new AppError(401, 'signed_out', 'Your session has ended. Sign in again.');
    }
    assertAllowed(who.email);
    req.user = who;
    req.accessToken = token;
    next();
  }

  const strict = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.NODE_ENV === 'test' ? 1000 : 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'too_many_attempts', 'Too many attempts. Wait 15 minutes and try again.')),
  });

  const router = Router();
  router.post('/sign-in', strict, async (req, res) => {
    const { email, password } = parse(signInSchema, req.body);
    assertAllowed(email);
    await admit(res, await auth.signIn(email, password));
    res.json({ ok: true });
  });
  router.post('/sign-up', strict, async (req, res) => {
    const { email, password } = parse(signUpSchema, req.body);
    assertAllowed(email);
    const session = await auth.signUp(email, password);
    if (session) await admit(res, session);
    res.json({ confirmEmail: session === null });
  });
  router.post('/recover', strict, async (req, res) => {
    const { email } = parse(recoverSchema, req.body);
    if (allowed(email)) await auth.recover(email);
    res.json({ ok: true });
  });
  // Links in Supabase emails return with a session in the page address. The page hands it over here.
  router.post('/session', strict, async (req, res) => {
    const { accessToken, refreshToken } = parse(sessionHandoffSchema, req.body);
    await admit(res, { accessToken, refreshToken, expiresIn: 3600 });
    res.json({ ok: true });
  });
  router.post('/password', strict, requireUser, async (req, res) => {
    await auth.updatePassword(req.accessToken!, parse(updatePasswordSchema, req.body).password);
    res.json({ ok: true });
  });
  router.post('/sign-out', async (req, res) => {
    const token = parseCookie(req.headers.cookie ?? '')[ACCESS];
    if (token) await auth.signOut(token);
    clearSession(res);
    res.json({ ok: true });
  });

  return { router, requireUser };
}
