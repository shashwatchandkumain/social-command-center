import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { AppError } from '../lib/errors.ts';

declare module 'express-serve-static-core' {
  interface Request {
    user?: { id: string; email: string };
    accessToken?: string;
  }
}

export const userId = (req: Request): string => {
  if (!req.user) throw new AppError(401, 'signed_out', 'Your session has ended. Sign in again.');
  return req.user.id;
};

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new AppError(422, 'invalid_input', issue.message, result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
}

/**
 * Sessions are cookies, so a request that changes something must come from our own pages.
 * Browsers always send Origin on such requests, and other sites cannot forge it.
 */
export function sameOrigin(allowed: string) {
  const origin = new URL(allowed).origin;
  return (req: Request, _res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.headers.origin === origin) return next();
    next(new AppError(403, 'bad_origin', 'This request did not come from the app. Check that APP_URL matches the address you are using.'));
  };
}
