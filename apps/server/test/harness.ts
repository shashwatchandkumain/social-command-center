import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AccountDto, MediaDto, PostInput, TargetDto, TargetInput } from '@scc/shared';
import postgres from 'postgres';
import { loadConfig } from '../src/config.ts';
import { createApp, type App } from '../src/context.ts';
import { claimJob } from '../src/jobs/queue.ts';
import { drain, runJob } from '../src/jobs/runner.ts';
import type { PushKeys, PushMessage } from '../src/lib/push.ts';
import { migrate } from '../src/migrations.ts';
import { MIGRATIONS_DIR } from '../src/paths.ts';
import { createServer } from '../src/server.ts';
import type { Auth } from '../src/auth/supabase.ts';
import type { Storage } from '../src/storage/types.ts';
import { createFakePlatforms, createFakeState, type FakeState } from '../sandbox/platforms.ts';

const ADMIN = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
export const APP_URL = 'http://app.test';

/** An in-memory bucket with the same rules as S3 multipart uploads. */
export function memoryStorage(): Storage & { objects: Map<string, Buffer>; putPart: (url: string, body: Buffer) => void; reads: number } {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, Map<number, Buffer>>();
  return {
    objects,
    reads: 0,
    isPublic: true,
    check: async () => undefined,
    async createMultipart() {
      const id = randomUUID();
      uploads.set(id, new Map());
      return id;
    },
    presignPart: async (_key, id, n) => `mem://${id}/${n}`,
    putPart(url, body) {
      const [, id, n] = /^mem:\/\/([^/]+)\/(\d+)$/.exec(url)!;
      uploads.get(id!)!.set(Number(n), body);
    },
    listParts: async (_key, id) => [...uploads.get(id)!].map(([partNumber, b]) => ({ partNumber, etag: `"${partNumber}"`, size: b.length })),
    async completeMultipart(key, id, parts) {
      const up = uploads.get(id)!;
      objects.set(key, Buffer.concat([...parts].sort((a, b) => a.partNumber - b.partNumber).map((p) => up.get(p.partNumber)!)));
      uploads.delete(id);
    },
    async abortMultipart(_key, id) {
      uploads.delete(id);
    },
    presignPut: async (key) => `mem-put://${key}`,
    presignGet: async (key) => `https://bucket.test/${key}?X-Amz-Signature=secret`,
    head: async (key) => (objects.has(key) ? { sizeBytes: objects.get(key)!.length } : null),
    async getRange(key, start, end) {
      this.reads += 1;
      return objects.get(key)!.subarray(start, end + 1);
    },
    async delete(keys) {
      for (const k of keys) objects.delete(k);
    },
  };
}

export const MP4_HEAD = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);

export interface Harness {
  app: App;
  fake: FakeState;
  storage: ReturnType<typeof memoryStorage>;
  /** Everything that would have gone to a browser. */
  pushes: Array<PushMessage & { endpoint: string; keys: PushKeys }>;
  baseUrl: string;
  clock: { now: number; advance: (ms: number) => void };
  alice: Client;
  bob: Client;
  drain: () => Promise<number>;
  /** Advances to each due job in turn until nothing is left to do before `ms` have passed. */
  runFor: (ms: number) => Promise<void>;
  close: () => Promise<void>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class Client {
  readonly userId = randomUUID();
  readonly email: string;
  private readonly base: string;
  constructor(base: string, email: string) {
    this.base = base;
    this.email = email;
  }
  async call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(`${this.base}/api${path}`, {
      method,
      headers: { cookie: `scc_access=${this.userId}|${this.email}`, origin: APP_URL, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as any;
    if (!res.ok) throw new ApiError(res.status, json.error.code, json.error.message, json.error.details);
    return json as T;
  }
  get = <T = any>(path: string) => this.call<T>('GET', path);
  post = <T = any>(path: string, body: unknown = {}) => this.call<T>('POST', path, body);
  put = <T = any>(path: string, body: unknown) => this.call<T>('PUT', path, body);
  patch = <T = any>(path: string, body: unknown) => this.call<T>('PATCH', path, body);
  del = <T = any>(path: string, body?: unknown) => this.call<T>('DELETE', path, body);
}

export async function createHarness(): Promise<Harness> {
  const name = `scc_test_${randomBytes(5).toString('hex')}`;
  const admin = postgres(ADMIN, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.unsafe(`do $$ begin
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  exception when duplicate_object or unique_violation then null; end $$`);
  const url = new URL(ADMIN);
  url.pathname = `/${name}`;

  // The parts of a Supabase database the schema depends on.
  const boot = postgres(url.toString(), { max: 1, onnotice: () => {} });
  await boot.unsafe(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;`);
  await boot.end();

  const clock = { now: Date.now(), advance: (ms: number) => void (clock.now += ms) };
  const fake = createFakeState({ now: () => clock.now });
  const fakeServer = createFakePlatforms(fake).listen(0);
  await new Promise((r) => fakeServer.once('listening', r));
  const fakePort = (fakeServer.address() as AddressInfo).port;

  const loaded = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: process.env.TEST_LOG ?? 'silent',
    APP_URL,
    ALLOWED_EMAILS: 'alice@example.com,bob@example.com',
    DATABASE_URL: url.toString(),
    DATABASE_SSL: 'false',
    SUPABASE_URL: 'http://auth.test',
    SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SANDBOX_PLATFORM_URL: `http://127.0.0.1:${fakePort}`,
  });
  if ('problems' in loaded) throw new Error(JSON.stringify(loaded.problems));

  const storage = memoryStorage();
  const pushes: Harness['pushes'] = [];
  const app = createApp(loaded.config, {
    storage,
    now: () => new Date(clock.now),
    sleep: async (ms) => clock.advance(ms),
    push: async (device, message, keys) => {
      pushes.push({ endpoint: device.endpoint, keys, ...message });
      return device.endpoint.endsWith('gone') ? 'gone' : 'sent';
    },
  });
  await migrate(app.sql, MIGRATIONS_DIR);

  const auth = {
    verify: async (token: string) => {
      const [id, email] = decodeURIComponent(token).split('|');
      return id && email ? { id, email } : null;
    },
  } as unknown as Auth;
  const server: Server = createServer(app, undefined, auth).listen(0);
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const alice = new Client(baseUrl, 'alice@example.com');
  const bob = new Client(baseUrl, 'bob@example.com');
  await app.sql`insert into auth.users (id, email) values (${alice.userId}, ${alice.email}), (${bob.userId}, ${bob.email})`;
  await alice.get('/me');
  await bob.get('/me');

  const h: Harness = {
    app,
    fake,
    storage,
    pushes,
    baseUrl,
    clock,
    alice,
    bob,
    drain: () => drain(app),
    async runFor(ms) {
      const end = clock.now + ms;
      for (let i = 0; i < 500; i++) {
        const job = await claimJob(app.sql, 'test', app.now());
        if (job) {
          await runJob(app, job);
          continue;
        }
        const [next] = await app.sql`select min(run_at) as at from scc.scheduled_jobs where status = 'pending' and kind = 'publish'`;
        if (!next?.at || next.at.getTime() > end) break;
        clock.now = Math.max(clock.now, next.at.getTime());
      }
      clock.now = Math.max(clock.now, end);
    },
    async close() {
      server.closeAllConnections();
      fakeServer.closeAllConnections();
      await Promise.all([new Promise((r) => server.close(r)), new Promise((r) => fakeServer.close(r))]);
      await app.sql.end({ timeout: 2 });
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
  return h;
}

/** Connects a slot through the real OAuth code path. */
export async function connect(_h: Harness, c: Client, platform: 'youtube' | 'instagram', slot: 1 | 2, identity: number | 'all' = slot - 1): Promise<AccountDto> {
  const account = (await c.get<AccountDto[]>('/accounts')).find((a) => a.platform === platform && a.slot === slot)!;
  const { url } = await c.post<{ url: string }>(`/accounts/${account.id}/connect`);
  const state = new URL(url).searchParams.get('state')!;
  await c.post(`/oauth/${platform}/complete`, { code: `${identity}.code`, state });
  return (await c.get<AccountDto[]>('/accounts')).find((a) => a.id === account.id)!;
}

export async function uploadVideo(h: Harness, c: Client, size = 20 * 1024 * 1024, extra: object = {}): Promise<MediaDto> {
  return uploadFile(h, c, Buffer.concat([MP4_HEAD, randomBytes(size - MP4_HEAD.length)]), {
    fileName: 'clip.mp4',
    mimeType: 'video/mp4',
    durationSeconds: 40,
    width: 1080,
    height: 1920,
    ...extra,
  });
}
export async function uploadFile(h: Harness, c: Client, bytes: Buffer, meta: object): Promise<MediaDto> {
  const s = await c.post('/media/uploads', { sizeBytes: bytes.length, ...meta });
  for (let n = 1; n <= s.partCount; n++) {
    const urls = await c.post(`/media/${s.asset.id}/parts`, { partNumbers: [n] });
    h.storage.putPart(urls[n], bytes.subarray((n - 1) * s.partSize, n * s.partSize));
  }
  return c.post<MediaDto>(`/media/${s.asset.id}/complete`);
}
export const jpeg = (size = 5000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(size)]);

export const ytTarget = (accountId: string, over: object = {}): TargetInput =>
  ({ platform: 'youtube', accountId, title: 'A video', caption: 'Description', metadata: {}, coverAssetId: null, publishMethod: 'auto', scheduledAt: null, ...over }) as unknown as TargetInput;
export const igTarget = (accountId: string, over: object = {}): TargetInput =>
  ({ platform: 'instagram', accountId, title: '', caption: 'Caption', metadata: { hashtags: ['reels'] }, coverAssetId: null, publishMethod: 'auto', scheduledAt: null, ...over }) as unknown as TargetInput;

export async function makePost(c: Client, input: Partial<PostInput>): Promise<{ id: string; targets: TargetDto[] }> {
  return c.post('/posts', { action: 'schedule', ...input });
}
export const target = (c: Client, id: string) => c.get<TargetDto>(`/targets/${id}`);
export const HOUR = 3_600_000;
export const MIN = 60_000;
export const at = (h: Harness, ms: number) => new Date(h.clock.now + ms).toISOString();
