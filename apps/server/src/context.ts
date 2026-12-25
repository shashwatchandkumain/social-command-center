import type { Platform } from '@scc/shared';
import { connect, type Sql } from './db.ts';
import type { Config } from './config.ts';
import { Vault } from './lib/crypto.ts';
import { invalid } from './lib/errors.ts';
import { createLogger, type Logger } from './lib/logger.ts';
import { pushSender, type PushSender } from './lib/push.ts';
import { Speed } from './lib/speed.ts';
import { endpoints } from './platforms/endpoints.ts';
import { createInstagram, type InstagramClient } from './platforms/instagram.ts';
import type { PlatformClient } from './platforms/types.ts';
import { createYoutube, type YoutubeClient } from './platforms/youtube.ts';
import { createS3Storage } from './storage/s3.ts';
import type { Storage } from './storage/types.ts';

/** Everything a request handler or a job needs. Built once per process. */
export interface App {
  config: Config;
  sql: Sql;
  log: Logger;
  vault: Vault;
  storage: Storage | null;
  youtube: YoutubeClient | null;
  instagram: InstagramClient | null;
  /** Hands a notification to the service behind a browser. */
  push: PushSender;
  speed: Speed;
  /** Replaceable clock, so tests can move time. */
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

export function createApp(config: Config, overrides: Partial<App> = {}): App {
  const at = endpoints(config.SANDBOX_PLATFORM_URL);
  // The simulator accepts any credentials, so sandbox mode needs none.
  const youtubeReady = config.sandbox || config.youtubeMissing.length === 0;
  const instagramReady = config.sandbox || config.instagramMissing.length === 0;
  return {
    config,
    sql: overrides.sql ?? connect(config.DATABASE_URL, { ssl: config.DATABASE_SSL }),
    log: createLogger(config.LOG_LEVEL, config.NODE_ENV === 'development'),
    vault: new Vault(config.TOKEN_ENCRYPTION_KEY),
    storage: createS3Storage(config),
    youtube: youtubeReady
      ? createYoutube({ clientId: config.GOOGLE_CLIENT_ID ?? 'sandbox', clientSecret: config.GOOGLE_CLIENT_SECRET ?? 'sandbox', endpoints: at })
      : null,
    instagram: instagramReady
      ? createInstagram({
          appId: config.META_APP_ID ?? 'sandbox',
          appSecret: config.META_APP_SECRET ?? 'sandbox',
          configId: config.META_CONFIG_ID ?? 'sandbox',
          version: config.META_GRAPH_VERSION,
          endpoints: at,
        })
      : null,
    push: pushSender(config.APP_URL),
    speed: new Speed(),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...overrides,
  };
}

export const redirectUri = (config: Config, platform: Platform) => `${config.APP_URL}/oauth/${platform}/callback`;

export function platformClient(app: App, platform: Platform): PlatformClient {
  const client = app[platform];
  if (!client) {
    const name = platform === 'youtube' ? 'YouTube' : 'Instagram';
    const missing = platform === 'youtube' ? app.config.youtubeMissing : app.config.instagramMissing;
    throw invalid('platform_not_configured', `${name} API credentials are not set up yet. Add ${missing.join(', ')} to the server.`, { missing });
  }
  return client;
}

export function requireStorage(app: App): Storage {
  if (!app.storage)
    throw invalid('storage_not_configured', `File storage is not set up yet. Add ${app.config.storageMissing.join(', ')} to the server.`, {
      missing: app.config.storageMissing,
    });
  return app.storage;
}
