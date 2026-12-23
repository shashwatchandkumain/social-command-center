import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, AnalyticsDto, OverviewDto, Page, TargetDto } from '@scc/shared';
import { connect, createHarness, HOUR, igTarget, makePost, at, target, uploadVideo, ytTarget, type Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => void (h = await createHarness()));
afterAll(() => h?.close());
const accounts = () => h.alice.get<AccountDto[]>('/accounts');
const slot = async (platform: string, n: number) => (await accounts()).find((a) => a.platform === platform && a.slot === n)!;

describe('connecting accounts', () => {
  it('starts with two YouTube and two Instagram slots', async () => {
    expect((await accounts()).map((a) => `${a.platform} ${a.slot} ${a.status}`)).toEqual([
      'youtube 1 disconnected',
      'youtube 2 disconnected',
      'instagram 1 disconnected',
      'instagram 2 disconnected',
    ]);
  });

  it('asks only for the official consent screens, with a state and PKCE', async () => {
    const yt = await slot('youtube', 1);
    const url = new URL((await h.alice.post(`/accounts/${yt.id}/connect`)).url);
    expect(url.searchParams.get('redirect_uri')).toBe('http://app.test/oauth/youtube/callback');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')!.length).toBeGreaterThan(30);
    const ig = await slot('instagram', 1);
    const igUrl = new URL((await h.alice.post(`/accounts/${ig.id}/connect`)).url);
    expect(igUrl.searchParams.get('scope')).toContain('instagram_business_content_publish');
  });

  it('connects two channels and two profiles independently', async () => {
    const [y1, y2, i1, i2] = [
      await connect(h, h.alice, 'youtube', 1),
      await connect(h, h.alice, 'youtube', 2),
      await connect(h, h.alice, 'instagram', 1),
      await connect(h, h.alice, 'instagram', 2),
    ];
    expect([y1, y2, i1, i2].map((a) => [a.status, a.name])).toEqual([
      ['connected', 'Sandbox Channel One'],
      ['connected', 'Sandbox Channel Two'],
      ['connected', 'Sandbox Profile One'],
      ['connected', 'Sandbox Profile Two'],
    ]);
    expect(i1.tokenExpiresAt).not.toBeNull();
    expect(y1.tokenExpiresAt).toBeNull();
  });

  it('refuses the same channel in both slots', async () => {
    await expect(connect(h, h.alice, 'youtube', 2, 0)).rejects.toMatchObject({ code: 'already_connected' });
    expect((await slot('youtube', 2)).name).toBe('Sandbox Channel Two');
  });

  it('accepts a state once, and only from the person who started', async () => {
    const yt = await slot('youtube', 1);
    const state = new URL((await h.alice.post(`/accounts/${yt.id}/connect`)).url).searchParams.get('state');
    await expect(h.bob.post('/oauth/youtube/complete', { code: '0.x', state })).rejects.toMatchObject({ code: 'invalid_state' });
    await expect(h.alice.post('/oauth/instagram/complete', { code: '0.x', state })).rejects.toMatchObject({ code: 'invalid_state' });
    await h.alice.post('/oauth/youtube/complete', { code: '0.x', state });
    await expect(h.alice.post('/oauth/youtube/complete', { code: '0.x', state })).rejects.toMatchObject({ code: 'invalid_state' });
    await expect(h.alice.post('/oauth/youtube/complete', { code: '0.x', state: 'made-up-state-value-123' })).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('says so when a permission was left out', async () => {
    h.fake.scopes = 'instagram_business_basic';
    const account = await connect(h, h.alice, 'instagram', 2);
    expect(account).toMatchObject({ status: 'publishing_unavailable' });
    expect(account.statusReason).toContain('tick every permission');
    h.fake.scopes = null;
    expect((await connect(h, h.alice, 'instagram', 2)).status).toBe('connected');
  });

  it('stores tokens encrypted', async () => {
    const dump = JSON.stringify(await h.app.sql`select * from scc.oauth_tokens`);
    expect(dump).not.toMatch(/tok_|refresh_[A-Za-z0-9_-]{20}/);
    expect(await h.app.sql`select count(*)::int as n from scc.oauth_tokens`).toMatchObject([{ n: 4 }]);
  });

  it('disconnects, keeps the posts, and continues after reconnecting', async () => {
    const video = await uploadVideo(h, h.alice, 1024 * 1024);
    const yt = await slot('youtube', 1);
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Survives', scheduledAt: at(h, 5 * HOUR) })] });
    expect(await h.alice.post(`/accounts/${yt.id}/disconnect`)).toEqual({ affected: 1 });
    expect(await h.app.sql`select 1 from scc.oauth_tokens where account_id = ${yt.id}`).toHaveLength(0);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('scheduled');
    await expect(makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { scheduledAt: at(h, HOUR) })] })).rejects.toMatchObject({ code: 'account_not_connected' });

    // The slot has posts for this channel, so another channel cannot take it over.
    h.fake.channels.push({ id: 'UC_third', name: 'Third', handle: '@third' });
    await expect(connect(h, h.alice, 'youtube', 1, 2)).rejects.toMatchObject({ code: 'different_account' });
    await connect(h, h.alice, 'youtube', 1, 0);
    await h.runFor(6 * HOUR);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('published');
  });

  it('renames, adds and removes slots', async () => {
    const yt = await slot('youtube', 1);
    await h.alice.patch(`/accounts/${yt.id}`, { label: 'Main channel' });
    expect((await slot('youtube', 1)).label).toBe('Main channel');
    await h.alice.post('/accounts', { platform: 'youtube' });
    const third = await slot('youtube', 3);
    expect(third.label).toBe('YouTube Channel 3');
    await h.alice.del(`/accounts/${third.id}`);
    await expect(h.alice.del(`/accounts/${yt.id}`)).rejects.toMatchObject({ code: 'still_connected' });
  });
});

describe('history and numbers', () => {
  it('imports posts made outside the app and never counts ours twice', async () => {
    const ig = await slot('instagram', 1);
    h.fake.posts.push({ id: '1790000001', userId: h.fake.profiles[0]!.id, caption: 'Posted from my phone', type: 'REELS', timestamp: h.clock.now - HOUR, permalink: 'https://www.instagram.com/reel/PhonePost01/' });
    const video = await uploadVideo(h, h.alice, 1024 * 1024);
    await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [igTarget(ig.id, { caption: 'Posted from the app' })] });
    await h.runFor(10 * 60_000);
    await h.alice.post(`/accounts/${ig.id}/sync`);
    await h.drain();
    await h.alice.post(`/accounts/${ig.id}/sync`);
    await h.drain();
    const { items } = await h.alice.get<Page<TargetDto>>(`/targets?accountId=${ig.id}&status=published&limit=100`);
    expect(items.filter((t) => t.caption.startsWith('Posted from my phone'))).toMatchObject([{ source: 'imported', publishedVia: 'imported', publishedUrl: 'https://www.instagram.com/reel/PhonePost01/' }]);
    expect(items.filter((t) => t.caption.startsWith('Posted from the app'))).toHaveLength(1);
  });

  it('reports missing metrics as unavailable, not zero', async () => {
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const a = await h.alice.get<AnalyticsDto>(`/analytics?from=${day(h.clock.now - 28 * 24 * HOUR)}&to=${day(h.clock.now + 24 * HOUR)}`);
    expect(a.accounts).toHaveLength(4);
    for (const account of a.accounts) expect(account.totals.views).toBeNull();
  });

  it('counts from real rows on the overview', async () => {
    const o = await h.alice.get<OverviewDto>('/overview');
    const [row] = await h.app.sql`select count(*)::int as n from scc.post_targets where user_id = ${h.alice.userId} and status = 'published'`;
    expect(o.byAccount.reduce((n, a) => n + a.published, 0)).toBe(row!.n);
    expect(o.publishedByWeek).toHaveLength(12);
    expect(o.publishedByMonth.reduce((n, m) => n + m.count, 0)).toBe(row!.n);
    expect((await h.bob.get<OverviewDto>('/overview')).counts).toMatchObject({ scheduled: 0, publishedThisMonth: 0, drafts: 0, failed: 0, connectedAccounts: 0 });
  });
});
