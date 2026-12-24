import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, AnalyticsDto, OverviewDto, Page, PostResultsDto, ResultsDto, TargetDto } from '@scc/shared';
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
    expect(igUrl.searchParams.get('config_id')).toBe('sandbox');
    expect(igUrl.searchParams.get('state')!.length).toBeGreaterThan(30);
    expect(igUrl.search).not.toContain('secret');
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
    expect(i1.tokenExpiresAt).toBeNull();
    expect(y1.tokenExpiresAt).toBeNull();
  });

  it('goes by the real name until someone chooses another', async () => {
    const [y1, y2, i1] = [await slot('youtube', 1), await slot('youtube', 2), await slot('instagram', 1)];
    expect([y1.label, y2.label, i1.label]).toEqual(['Sandbox Channel One', 'Sandbox Channel Two', i1.username]);
    await h.alice.patch(`/accounts/${y2.id}`, { label: 'Scary stories' });
    await h.app.sql`update scc.social_accounts set name = 'Old name', label = 'Old name' where id = ${y1.id}`;
    await h.alice.post(`/accounts/${y1.id}/check`);
    await h.alice.post(`/accounts/${y2.id}/check`);
    expect([(await slot('youtube', 1)).label, (await slot('youtube', 2)).label]).toEqual(['Sandbox Channel One', 'Scary stories']);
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
    h.fake.scopes = 'instagram_basic';
    const account = await connect(h, h.alice, 'instagram', 2);
    expect(account).toMatchObject({ status: 'publishing_unavailable' });
    expect(account.statusReason).toContain('tick every permission');
    h.fake.scopes = null;
    expect((await connect(h, h.alice, 'instagram', 2)).status).toBe('connected');
  });

  it('gives each slot its own account when one Meta sign-in shares both', async () => {
    // Reconnecting keeps the account a slot already has.
    expect((await connect(h, h.alice, 'instagram', 2, 'all')).name).toBe('Sandbox Profile Two');
    expect((await connect(h, h.alice, 'instagram', 1, 'all')).name).toBe('Sandbox Profile One');
    // New slots take what is still free, also when Meta leaves its list of accounts empty.
    h.fake.hideAssigned = true;
    expect((await connect(h, h.bob, 'instagram', 1, 'all')).name).toBe('Sandbox Profile One');
    expect((await connect(h, h.bob, 'instagram', 2, 'all')).name).toBe('Sandbox Profile Two');
    h.fake.hideAssigned = false;
    await expect(connect(h, h.alice, 'instagram', 2, 0)).rejects.toMatchObject({ code: 'already_connected', message: expect.stringContaining('tick the other account') });
    const bobs = (await h.bob.get<AccountDto[]>('/accounts')).filter((a) => a.platform === 'instagram');
    for (const a of bobs) await h.bob.post(`/accounts/${a.id}/disconnect`);
  });

  it('asks to reconnect when Meta stops sharing an account', async () => {
    const ig = await slot('instagram', 2);
    const [mine] = [...h.fake.tokens.values()].filter((t) => t.subject.includes(h.fake.profiles[1]!.id));
    const before = [...h.fake.tokens.values()].map((t) => [t, t.subject] as const);
    expect(mine).toBeDefined();
    for (const [t] of before) if (t.subject.includes(',')) t.subject = h.fake.profiles[0]!.id;
    await h.alice.post(`/accounts/${ig.id}/check`);
    expect(await slot('instagram', 2)).toMatchObject({ status: 'reauth_required', statusReason: expect.stringContaining('no longer shares') });
    for (const [t, subject] of before) t.subject = subject;
    expect((await connect(h, h.alice, 'instagram', 2, 'all')).status).toBe('connected');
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

describe('results', () => {
  const DAY = 24 * HOUR;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const pacific = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(ms);
  const sync = async (id: string) => {
    await h.alice.post(`/accounts/${id}/sync`);
    await h.drain();
  };
  const reachFile = (at: number, rows: Array<[string, number]>, made = at + 2 * DAY) => ({
    startTime: `${pacific(at)}T08:00:00Z`,
    createTime: new Date(made).toISOString(),
    csv: ['date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr', ...rows.map(([v, n]) => `${pacific(at).replaceAll('-', '')},UC,${v},${n},0.05`)].join('\n'),
  });

  it('gives a YouTube video its subscribers, watch time and impressions', async () => {
    const yt = await slot('youtube', 1);
    const media = await uploadVideo(h, h.alice, 1024 * 1024);
    const post = await makePost(h.alice, { mediaAssetId: media.id, action: 'publish_now', targets: [ytTarget(yt.id, { title: 'Measured' })] });
    await h.runFor(10 * 60_000);
    const id = post.targets[0]!.id;
    const live = await target(h.alice, id);
    const videoId = live.platformPostId!;
    const start = Date.parse(live.publishedAt!);
    h.fake.audience.posts[videoId] = { views: 5400, likes: 320, comments: 41 };
    await sync(yt.id);
    // YouTube Analytics runs days behind. Until then those numbers are missing, not zero.
    expect((await target(h.alice, id)).metrics).toMatchObject({ views: 5400, likes: 320, comments: 41, followers: null, watchMinutes: null, impressions: null });

    h.clock.advance(4 * DAY);
    h.fake.audience.posts[videoId] = { views: 9000, likes: 500, comments: 60, shares: 12, estimatedMinutesWatched: 4500, averageViewDuration: 31, averageViewPercentage: 62.5, subscribersGained: 48, subscribersLost: 3 };
    h.fake.audience.reach = [reachFile(start, [[videoId, 1000], ['other_video', 5]]), reachFile(start + DAY, [[videoId, 2500]])];
    await sync(yt.id);
    expect((await target(h.alice, id)).metrics).toMatchObject({ views: 9000, followers: 45, shares: 12, watchMinutes: 4500, avgViewSeconds: 31, avgViewPercent: 62.5, impressions: 3500, reach: null });
    expect(h.fake.audience.reachJobs).toHaveLength(1);

    // A corrected file replaces its day, and only one job is ever created.
    h.fake.audience.reach.push(reachFile(start + DAY, [[videoId, 2600]], start + 4 * DAY));
    await sync(yt.id);
    expect((await target(h.alice, id)).metrics!.impressions).toBe(3600);
    expect(h.fake.audience.reachJobs).toHaveLength(1);

    expect((await h.app.sql`select details from scc.post_targets where id = ${id}`)[0]!.details).toEqual({ kind: 'Video', seconds: 65, tags: ['sample'] });
    const { history } = await h.alice.get<PostResultsDto>(`/targets/${id}/results`);
    expect(history.map((d) => d.metrics.views)).toEqual([5400, 9000]);
    await expect(h.bob.get(`/targets/${id}/results`)).rejects.toMatchObject({ status: 404 });
  });

  it('leaves impressions out while a day is missing', async () => {
    const yt = await slot('youtube', 1);
    const [t] = (await h.alice.get<Page<TargetDto>>(`/targets?accountId=${yt.id}&status=published&search=Measured`)).items;
    await h.app.sql`delete from scc.reach_reports where account_id = ${yt.id} and metric_date = (select min(metric_date) from scc.reach_reports where account_id = ${yt.id})`;
    h.clock.advance(DAY);
    await sync(yt.id);
    expect((await target(h.alice, t!.id)).metrics).toMatchObject({ views: 9000, impressions: null });
  });

  it('still reads the basic numbers when YouTube refuses the rest', async () => {
    const yt = await slot('youtube', 1);
    const disabled = { status: 403, body: { error: { code: 403, message: 'API has not been used in project', errors: [{ reason: 'accessNotConfigured' }] } } };
    h.clock.advance(DAY);
    await h.drain(); // The other accounts are due as well.
    h.clock.advance(DAY);
    await h.app.sql`update scc.scheduled_jobs set run_at = ${new Date(h.clock.now + DAY)} where status = 'pending' and account_id <> ${yt.id}`;
    h.fake.faults.push({ match: /youtubereporting/, action: disabled }, { match: /youtubeanalytics.*dimensions=video/, action: disabled });
    await sync(yt.id);
    expect(h.fake.faults).toHaveLength(0);
    const [t] = (await h.alice.get<Page<TargetDto>>(`/targets?accountId=${yt.id}&status=published&search=Measured`)).items;
    expect(t!.metrics).toMatchObject({ views: 9000, followers: null });

    expect(await slot('youtube', 1)).toMatchObject({ status: 'connected', analyticsNote: expect.stringContaining('Reporting API') });

    // A refused combination of numbers is asked again with fewer.
    h.clock.advance(DAY);
    h.fake.faults.push({ match: /youtubeanalytics.*dimensions=video/, action: { status: 400, body: { error: { code: 400, message: 'The query is not supported.', errors: [{ reason: 'badRequest' }] } } } });
    await sync(yt.id);
    expect(h.fake.faults).toHaveLength(0);
    expect((await target(h.alice, t!.id)).metrics).toMatchObject({ views: 9000, followers: 48, watchMinutes: 4500, shares: null });
  });

  it('gives a Reel its reach, and the account change where Instagram has no followers per Reel', async () => {
    const ig = await slot('instagram', 1);
    await sync(ig.id);
    h.clock.advance(DAY);
    const add = (id: string, type: string) => h.fake.posts.push({ id, userId: h.fake.profiles[0]!.id, caption: `Numbers ${id}`, type, timestamp: h.clock.now, permalink: `https://www.instagram.com/p/${id}/` });
    add('1790000101', 'REELS');
    add('1790000102', 'IMAGE');
    h.fake.audience.posts['1790000101'] = { views: 12000, reach: 8800, likes: 940, comments: 33, saved: 210, shares: 75, ig_reels_avg_watch_time: 11500 };
    h.fake.audience.posts['1790000102'] = { views: 900, reach: 700, likes: 80, follows: 6, profile_visits: 19 };
    h.fake.audience.followers += 90;
    await sync(ig.id);
    const { items } = await h.alice.get<Page<TargetDto>>(`/targets?accountId=${ig.id}&status=published&search=Numbers&sort=views_desc`);
    expect(items.map((t) => t.metrics)).toMatchObject([
      { views: 12000, reach: 8800, likes: 940, saves: 210, shares: 75, avgViewSeconds: 11.5, followers: null },
      { views: 900, reach: 700, followers: 6, profileVisits: 19, avgViewSeconds: null },
    ]);
    expect((await h.alice.get<PostResultsDto>(`/targets/${items[0]!.id}/results`)).accountFollowers).toEqual({ change: 90, complete: false });
    expect((await h.alice.get<PostResultsDto>(`/targets/${items[1]!.id}/results`)).accountFollowers).toBeNull();
    h.clock.advance(DAY);
    h.fake.audience.followers += 25;
    await sync(ig.id);
    h.clock.advance(DAY);
    expect((await h.alice.get<PostResultsDto>(`/targets/${items[0]!.id}/results`)).accountFollowers).toEqual({ change: 115, complete: true });
  });

  it('compares whole periods only, and knows what is usual', async () => {
    const yt = await slot('youtube', 2);
    const row = (ago: number, views: number, gained: number, lost: number) => [day(h.clock.now - ago * DAY), views, 10, 2, 1, 50, gained, lost];
    // YouTube is three days behind here, so the last full week ends three days ago.
    h.fake.audience.youtubeDays = Array.from({ length: 14 }, (_, i) => (i < 7 ? row(16 - i, 100, 5, 0) : row(16 - i, 200, 9, 2)));
    await sync(yt.id);
    const mine = async (days: number) => (await h.alice.get<ResultsDto>(`/results?days=${days}`)).accounts.find((a) => a.accountId === yt.id)!;
    expect(await mine(7)).toMatchObject({ from: day(h.clock.now - 9 * DAY), to: day(h.clock.now - 3 * DAY), now: { views: 1400, followers: 49, reach: null }, before: { views: 700, followers: 35 }, usualViews: null });
    // There are not two full 28-day periods yet, so nothing is compared.
    expect(await mine(28)).toMatchObject({ now: { views: 2100 }, before: null });

    for (let i = 1; i <= 5; i++) {
      const [post] = await h.app.sql`insert into scc.posts (user_id, title, source) values (${h.alice.userId}, 'Old', 'imported') returning id`;
      const [t] = await h.app.sql`
        insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, status, published_via, published_at, platform_post_id)
        values (${post!.id}, ${h.alice.userId}, ${yt.id}, 'youtube', 'Old', '', 'published', 'imported', ${new Date(h.clock.now - (i + 5) * DAY)}, ${`old${i}`}) returning id`;
      await h.app.sql`insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics) values (${h.alice.userId}, ${yt.id}, ${t!.id}, ${day(h.clock.now)}, ${`{"views": ${i * 100}}`}::text::jsonb)`;
    }
    expect((await mine(7)).usualViews).toBe(300);
    expect((await h.bob.get<ResultsDto>('/results')).accounts.every((a) => a.now.views === null)).toBe(true);
  });
});
