import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ApiErrorBody } from '@scc/shared';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createAuth, type Auth } from './auth/supabase.ts';
import type { SetupProblem } from './config.ts';
import type { App } from './context.ts';
import { AppError } from './lib/errors.ts';
import type { Logger } from './lib/logger.ts';
import { apiRoutes } from './routes/api.ts';
import { authRoutes } from './routes/auth.ts';
import { sameOrigin } from './routes/http.ts';

const SLOW_MS = 1500;

const errorHandler =
  (log: Logger): ErrorRequestHandler =>
  (err, req, res, _next) => {
    let known: AppError;
    if (err instanceof AppError) known = err;
    else if (err?.type === 'entity.parse.failed') known = new AppError(400, 'bad_json', 'The request could not be read.');
    else if (err?.type === 'entity.too.large') known = new AppError(413, 'too_large', 'The request is too large.');
    else {
      log.error({ err, requestId: res.getHeader('x-request-id'), method: req.method, path: req.path }, 'Request failed');
      known = new AppError(500, 'internal', 'Something went wrong on the server. Try again.');
    }
    const body: ApiErrorBody = { error: { code: known.code, message: known.message, details: known.details } };
    res.status(known.status).json(body);
  };

export function createServer(app: App, webDir?: string, auth: Auth = createAuth(app.config)): Express {
  const { config } = app;
  const server = express();
  server.disable('x-powered-by');
  // One proxy in front (Render, Railway or the Vercel rewrite), so client addresses are read from it.
  server.set('trust proxy', 1);
  const storageOrigin = config.S3_ENDPOINT ? new URL(config.S3_ENDPOINT).origin : '';
  server.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:', ...(storageOrigin ? [storageOrigin] : [])],
          mediaSrc: ["'self'", 'blob:', ...(storageOrigin ? [storageOrigin] : [])],
          connectSrc: ["'self'", ...(storageOrigin ? [storageOrigin] : [])],
          upgradeInsecureRequests: config.isProd ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      strictTransportSecurity: config.isProd,
    }),
  );

  server.get(['/health', '/api/health'], async (_req, res) => {
    await app.sql`select 1`;
    res.json({ ok: true });
  });

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('cache-control', 'no-store');
    const [requestId, start] = [randomUUID(), performance.now()];
    res.set('x-request-id', requestId);
    res.on('finish', () => {
      const ms = Math.round(performance.now() - start);
      app.speed.add(ms);
      // The route, not the address, which could hold ids or search words.
      const about = { requestId, method: req.method, route: `${req.baseUrl}${req.route?.path ?? ''}`, status: res.statusCode, ms };
      if (ms >= SLOW_MS) app.log.warn(about, 'Slow answer');
      else app.log.debug(about, 'Answered');
    });
    next();
  });
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.NODE_ENV === 'test' ? 100_000 : 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError(429, 'too_many_requests', 'Too many requests. Wait a minute.')),
    }),
  );
  api.use(sameOrigin(config.APP_URL));
  api.use(express.json({ limit: '2mb' }));
  const { router, requireUser } = authRoutes(app, auth);
  api.use('/auth', router);
  api.use(requireUser, apiRoutes(app));
  api.use((_req, _res, next) => next(new AppError(404, 'not_found', 'There is nothing at this address.')));
  server.use('/api', api);

  if (webDir) serveWeb(server, webDir);
  server.use(errorHandler(app.log));
  return server;
}

function serveWeb(server: Express, dir: string): void {
  if (!existsSync(path.join(dir, 'index.html'))) return;
  server.use('/assets', express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y' }));
  server.use(express.static(dir, { index: false }));
  server.get('/{*path}', (_req, res) => res.sendFile(path.join(dir, 'index.html'), { headers: { 'cache-control': 'no-cache' } }));
}

/** Runs instead of the real server when required settings are missing, and tells the website which ones. */
export function createSetupServer(problems: SetupProblem[], webDir?: string): Express {
  const server = express();
  server.disable('x-powered-by');
  server.use(helmet());
  // Still a 200: a host that sees a failing check would take the setup page offline.
  server.get(['/health', '/api/health'], (_req, res) => void res.json({ ok: false, setup: problems.map((p) => p.name) }));
  server.use('/api', (_req, res) => {
    const body: ApiErrorBody = { error: { code: 'setup_required', message: 'The server is missing some settings.', details: problems } };
    res.status(503).json(body);
  });
  if (webDir) serveWeb(server, webDir);
  return server;
}
