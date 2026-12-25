import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, MediaDto, SystemStatusDto } from '@scc/shared';
import { databaseProblem } from '../src/boot.ts';
import { loadConfig } from '../src/config.ts';
import { Speed } from '../src/lib/speed.ts';
import { createSetupServer } from '../src/server.ts';
import { APP_URL, at, Client, connect, createHarness, HOUR, igTarget, jpeg, makePost, uploadFile, uploadVideo, ytTarget, type Harness } from './harness.ts';
import type { AddressInfo } from 'node:net';

let h: Harness;
let aliceYt: AccountDto, bobYt: AccountDto;
let aliceVideo: MediaDto, bobVideo: MediaDto;
let postId: string, targetId: string;
beforeAll(async () => {
  h = await createHarness();
  aliceYt = await connect(h, h.alice, 'youtube', 1);
  bobYt = await connect(h, h.bob, 'youtube', 1, 1);
  aliceVideo = await uploadVideo(h, h.alice, 1024 * 1024);
  bobVideo = await uploadVideo(h, h.bob, 1024 * 1024);
  const post = await makePost(h.alice, { mediaAssetId: aliceVideo.id, targets: [ytTarget(aliceYt.id, { scheduledAt: at(h, 9 * HOUR) })] });
  postId = post.id;
  targetId = post.targets[0]!.id;
});
afterAll(() => h?.close());

describe('one person cannot reach another’s data', () => {
  it('answers 404 for every id that belongs to someone else', async () => {
    const attempts: Array<[string, string, unknown?]> = [
      ['GET', `/posts/${postId}`],
      ['PUT', `/posts/${postId}`, { action: 'draft', targets: [] }],
      ['DELETE', `/posts/${postId}`],
      ['POST', `/posts/${postId}/duplicate`, {}],
      ['GET', `/targets/${targetId}`],
      ['GET', `/targets/${targetId}/logs`],
      ['DELETE', `/targets/${targetId}`],
      ['POST', `/targets/${targetId}/reschedule`, { scheduledAt: at(h, 12 * HOUR) }],
      ['POST', `/targets/${targetId}/cancel`, {}],
      ['POST', `/targets/${targetId}/retry`, {}],
      ['POST', `/targets/${targetId}/publish-now`, {}],
      ['POST', `/targets/${targetId}/mark-posted`, { url: 'https://youtu.be/aaaaaaaaaaa' }],
      ['POST', `/targets/${targetId}/reopen`, {}],
      ['GET', `/media/${aliceVideo.id}`],
      ['GET', `/media/${aliceVideo.id}/download`],
      ['DELETE', `/media/${aliceVideo.id}?force=true`],
      ['PATCH', `/accounts/${aliceYt.id}`, { label: 'Mine now' }],
      ['POST', `/accounts/${aliceYt.id}/connect`, {}],
      ['POST', `/accounts/${aliceYt.id}/disconnect`, {}],
      ['POST', `/accounts/${aliceYt.id}/check`, {}],
      ['POST', `/accounts/${aliceYt.id}/sync`, {}],
      ['DELETE', `/accounts/${aliceYt.id}`],
    ];
    for (const [method, path, body] of attempts)
      await expect(h.bob.call(method, path, body), `${method} ${path}`).rejects.toMatchObject({ status: 404 });
  });

  it('does not accept someone else’s account, video or cover inside a post', async () => {
    const mine = { scheduledAt: at(h, 9 * HOUR) };
    await expect(makePost(h.bob, { mediaAssetId: bobVideo.id, targets: [ytTarget(aliceYt.id, mine)] })).rejects.toMatchObject({ status: 404 });
    await expect(makePost(h.bob, { mediaAssetId: aliceVideo.id, targets: [ytTarget(bobYt.id, mine)] })).rejects.toMatchObject({ status: 404 });
    const cover = await uploadFile(h, h.alice, jpeg(), { fileName: 'c.jpg', mimeType: 'image/jpeg', kind: 'thumbnail' });
    await expect(makePost(h.bob, { mediaAssetId: bobVideo.id, targets: [ytTarget(bobYt.id, { ...mine, coverAssetId: cover.id })] })).rejects.toMatchObject({ status: 404 });
    // An account of the wrong platform is refused as well.
    await expect(makePost(h.bob, { mediaAssetId: bobVideo.id, targets: [igTarget(bobYt.id, mine)] })).rejects.toMatchObject({ status: 404 });
  });

  it('gives Supabase browser roles no access to the tables at all', async () => {
    for (const role of ['anon', 'authenticated'])
      for (const table of ['posts', 'oauth_tokens'])
        await expect(
          h.app.sql.begin(async (sql) => {
            await sql.unsafe(`set local role ${role}`);
            return sql.unsafe(`select * from scc.${table}`);
          }),
        ).rejects.toThrow(/permission denied/);
  });

  it('would still show people only their own rows if access were ever granted', async () => {
    const as = (user: string, query: string) =>
      h.app.sql.begin(async (sql) => {
        await sql`grant usage on schema scc to authenticated`;
        await sql`grant all on all tables in schema scc to authenticated`;
        await sql`select set_config('request.jwt.claim.sub', ${user}, true)`;
        await sql`set local role authenticated`;
        const rows = await sql.unsafe(query);
        await sql`reset role`;
        await sql`revoke all on all tables in schema scc from authenticated`;
        await sql`revoke usage on schema scc from authenticated`;
        return rows;
      });
    expect(await as(h.alice.userId, 'select id from scc.posts')).toHaveLength(1);
    expect(await as(h.bob.userId, 'select id from scc.posts')).toHaveLength(0);
    expect(await as(h.alice.userId, 'select * from scc.oauth_tokens')).toHaveLength(0);
    expect(await as(h.alice.userId, `update scc.posts set title = 'x' returning id`)).toHaveLength(0);
  });
});

describe('requests', () => {
  const raw = (path: string, init: RequestInit = {}) => fetch(`${h.baseUrl}${path}`, init);
  it('needs a session', async () => {
    for (const path of ['/api/me', '/api/targets', '/api/accounts', '/api/media']) expect((await raw(path)).status, path).toBe(401);
  });
  it('refuses emails that are not on the list', async () => {
    await expect(new Client(h.baseUrl, 'stranger@example.com').get('/me')).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    const res = await raw('/api/auth/sign-up', { method: 'POST', headers: { origin: APP_URL, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'stranger@example.com', password: 'long enough' }) });
    expect(res.status).toBe(403);
  });
  it('refuses changes that come from another website', async () => {
    const cookie = `scc_access=${h.alice.userId}|${h.alice.email}`;
    for (const origin of [undefined, 'https://evil.example', 'null'])
      expect((await raw('/api/posts', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: '{}' })).status).toBe(403);
  });
  it('sends security headers and no caching for data', async () => {
    const res = await raw('/api/me', { headers: { cookie: `scc_access=${h.alice.userId}|${h.alice.email}` } });
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('gives every answer its own number for the log, and measures how fast 95 of 100 are', async () => {
    const ids = [];
    for (let i = 0; i < 25; i++) ids.push((await fetch(`${h.baseUrl}/api/public`)).headers.get('x-request-id'));
    expect(new Set(ids).size).toBe(25);
    const { speed } = await h.alice.get<SystemStatusDto>('/system');
    expect(speed!.answers).toBeGreaterThanOrEqual(25);

    const s = new Speed();
    for (let ms = 1; ms <= 19; ms++) s.add(ms);
    expect(s.p95()).toBeNull();
    for (let ms = 20; ms <= 100; ms++) s.add(ms);
    expect(s.p95()).toEqual({ p95Ms: 95, answers: 100 });
    for (let i = 0; i < 1000; i++) s.add(7);
    expect(s.p95()).toEqual({ p95Ms: 7, answers: 1000 });
  });

  it('answers bad input clearly and hides internal errors', async () => {
    const headers = { cookie: `scc_access=${h.alice.userId}|${h.alice.email}`, origin: APP_URL, 'content-type': 'application/json' };
    expect((await raw('/api/posts', { method: 'POST', headers, body: '{oops' })).status).toBe(400);
    expect((await raw('/api/posts/not-a-uuid', { headers })).status).toBe(422);
    expect((await raw('/api/nothing-here', { headers })).status).toBe(404);
  });
});

describe('starting without settings', () => {
  const valid = {
    APP_URL: 'https://app.example.com',
    ALLOWED_EMAILS: 'a@example.com',
    DATABASE_URL: 'postgres://localhost/x',
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  it('lists every missing setting and never echoes values', async () => {
    const loaded = loadConfig({ NODE_ENV: 'production', APP_URL: 'https://app.example.com', TOKEN_ENCRYPTION_KEY: 'too-short-secret-value' });
    if (!('problems' in loaded)) throw new Error('expected problems');
    const names = loaded.problems.map((p) => p.name);
    for (const n of ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'TOKEN_ENCRYPTION_KEY', 'ALLOWED_EMAILS']) expect(names).toContain(n);
    expect(JSON.stringify(loaded.problems)).not.toContain('too-short-secret-value');
    const server = createSetupServer(loaded.problems).listen(0);
    await new Promise((r) => server.once('listening', r));
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/me`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('setup_required');
    server.closeAllConnections();
    server.close();
  });
  it('uses the address its host gives it, unless one is set', () => {
    const { APP_URL: _, ...rest } = valid;
    const address = (env: NodeJS.ProcessEnv) => {
      const loaded = loadConfig(env);
      return 'config' in loaded ? loaded.config.APP_URL : loaded.problems;
    };
    expect(address({ ...rest, APP_URL: '', RENDER_EXTERNAL_URL: 'https://x.onrender.com' })).toBe('https://x.onrender.com');
    expect(address({ ...valid, RENDER_EXTERNAL_URL: 'https://x.onrender.com' })).toBe('https://app.example.com');
    expect(address(rest)).toEqual([{ name: 'APP_URL', problem: 'Not set' }]);
  });
  it('explains the usual mix-ups when values are pasted', () => {
    const problem = (env: NodeJS.ProcessEnv) => {
      const loaded = loadConfig({ ...valid, ...env });
      return 'problems' in loaded ? loaded.problems.map((p) => `${p.name}: ${p.problem}`).join() : loaded.config;
    };
    expect(problem({ DATABASE_URL: 'postgresql://postgres.x:[YOUR-PASSWORD]@h:5432/postgres' })).toMatch(/^DATABASE_URL: Replace \[YOUR-PASSWORD\]/);
    expect(problem({ DATABASE_URL: 'https://x.supabase.co' })).toMatch(/^DATABASE_URL: .*Session pooler/);
    const legacy = `x.${Buffer.from('{"role":"service_role"}').toString('base64url')}.y`;
    for (const key of ['sb_secret_abcdefgh', legacy]) {
      expect(problem({ SUPABASE_PUBLISHABLE_KEY: key })).toMatch(/^SUPABASE_PUBLISHABLE_KEY: This is the secret key/);
      expect(problem({ SUPABASE_PUBLISHABLE_KEY: key })).not.toContain(key);
    }
    expect(problem({ SUPABASE_PUBLISHABLE_KEY: ' sb_publishable_abc\n', SUPABASE_URL: 'https://x.supabase.co/rest/v1/' })).toMatchObject({
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
      SUPABASE_URL: 'https://x.supabase.co',
    });
    expect(databaseProblem({ code: '3F000' })).toMatch(/not the database of a Supabase project/);
  });
  it('refuses the sandbox in production', () => {
    const loaded = loadConfig({ ...valid, NODE_ENV: 'production', SANDBOX_PLATFORM_URL: 'http://localhost:4999' });
    expect('problems' in loaded && loaded.problems.map((p) => p.name)).toEqual(['SANDBOX_PLATFORM_URL']);
    expect('config' in loadConfig({ ...valid, NODE_ENV: 'production' })).toBe(true);
  });
});
