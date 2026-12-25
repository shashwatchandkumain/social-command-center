import { createECDH, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, CoachDto, IdeaDto, NotificationDto } from '@scc/shared';
import { runSyncJob } from '../src/jobs/sync.ts';
import { claimJob } from '../src/jobs/queue.ts';
import { everyMinute } from '../src/jobs/runner.ts';
import { findingsOf, judge, reasonsFor, type Sample } from '../src/lib/patterns.ts';
import { notify } from '../src/services/activity.ts';
import { goalOf, sisterOf } from '../src/services/coach.ts';
import { announceGoodNews } from '../src/services/news.ts';
import { getAccount } from '../src/services/accounts.ts';
import { toMetrics } from '../src/services/metrics.ts';
import { pushKeys } from '../src/services/push.ts';
import { connect, createHarness, makePost, at, ytTarget, HOUR, type Client, type Harness } from './harness.ts';

const DAY = 86_400_000;

describe('Finding what works', () => {
  /** Two posts a day, at 9 in the morning and at 7 in the evening. Views vary in a fixed way that has nothing to do with the hour. */
  const sample = (n: number, views: (i: number, evening: boolean) => number, over: (i: number) => Partial<Sample> = () => ({})): Sample[] =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i), platform: 'youtube', title: 'A ghost in the attic', caption: '', kind: 'Video', seconds: 40, metrics: toMetrics({}),
      publishedAt: new Date(Date.UTC(2026, 8, 1 + (i >> 1), i % 2 ? 19 : 9)), views: Math.round(views(i, i % 2 === 1) * (1 + 0.35 * Math.sin(i * 2.4))), ...over(i),
    }));

  it('reports a clear difference and stays silent without one', () => {
    expect(findingsOf(judge(sample(40, () => 1000), 'UTC'))).toEqual([]);
    const found = findingsOf(judge(sample(40, (_, evening) => (evening ? 2000 : 1000)), 'UTC'));
    expect(found[0]).toMatchObject({ key: expect.stringMatching(/^time:/), posts: 20 });
    expect(found.find((f) => f.key === 'time:6') ?? found.find((f) => f.key === 'time:3')).toBeTruthy();
    expect(findingsOf(judge(sample(8, (_, evening) => (evening ? 9000 : 10)), 'UTC'))).toEqual([]);
  });

  it('measures each post against its neighbours, so growth alone is not a pattern', () => {
    const growing = judge(sample(60, (i) => 100 * 1.08 ** i), 'UTC');
    const middle = growing.slice(10, 50).map((p) => p.log);
    expect(Math.abs(middle.reduce((a, b) => a + b, 0) / middle.length)).toBeLessThan(0.3);
  });

  it('explains one post by its own numbers', () => {
    const posts = judge(sample(20, () => 1000, (i) => ({ metrics: toMetrics({ views: 1000, likes: i === 5 ? 5 : 50, avgViewPercent: i === 5 ? 31 : 70 }) })), 'UTC');
    expect(reasonsFor(posts.find((p) => p.id === '5')!, posts, [], false)).toEqual({
      reasons: ['People left early: they watched 31% of it. Usually it is 70%.', 'Only 6 likes per 1,000 views. Usually it is 49.'],
      tip: 'Start with the strongest moment, so the first seconds hold people.',
    });
  });

  it('knows sister accounts by name, and guesses nothing when it is unclear', () => {
    const a = (platform: 'youtube' | 'instagram', label: string, username: string | null = null) => ({ platform, label, username });
    const all = [a('youtube', 'shashxOP'), a('youtube', 'Nights with Pip', '@NightswithPip-x'), a('instagram', 'Instagram Account 1', 'nightswithpip'), a('instagram', 'shashxop_official')];
    expect(sisterOf(all[0]!, all)).toBe(all[3]);
    expect(sisterOf(all[2]!, all)).toBe(all[1]);
    expect(sisterOf(a('youtube', 'Cooking'), all)).toBeNull();
  });

  it('says when the next round number comes only while the account grows', () => {
    const days = (n: number, each: number) => Array.from({ length: n }, (_, i) => ({ date: String(i), n: each }));
    const now = new Date('2026-12-25T00:00:00Z');
    expect(goalOf(900, days(28, 10), now)).toEqual({ followers: 900, target: 1000, perDay: 10, date: '2027-01-04' });
    expect(goalOf(900, days(28, -1), now)?.date).toBeNull();
    expect(goalOf(900, days(10, 10), now)).toBeNull();
    expect(goalOf(null, days(28, 10), now)).toBeNull();
  });
});

describe('Ideas, advice and notifications', () => {
  let h: Harness;
  beforeAll(async () => void (h = await createHarness()));
  afterAll(() => h.close());

  const accountOf = async (c: Client, platform: string, slot = 1) => (await c.get<AccountDto[]>('/accounts')).find((a) => a.platform === platform && a.slot === slot)!;
  async function past(account: AccountDto, title: string, daysAgo: number, views: number, post?: string) {
    const { sql } = h.app;
    const [p] = post ? [{ id: post }] : await sql`insert into scc.posts (user_id, title, source) values (${h.alice.userId}, ${title}, 'imported') returning id`;
    const when = new Date(h.clock.now - daysAgo * DAY);
    const [t] = await sql`
      insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, status, published_via, published_at, platform_post_id, details)
      values (${p!.id}, ${h.alice.userId}, ${account.id}, ${account.platform}, ${account.platform === 'youtube' ? title : ''}, ${title}, 'published', 'imported', ${when}, ${randomBytes(5).toString('hex')}, '{"seconds": 40}') returning id`;
    await sql`insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics) values (${h.alice.userId}, ${account.id}, ${t!.id}, ${new Date(h.clock.now).toISOString().slice(0, 10)}, ${sql.json({ views })})`;
    return { post: p!.id as string, target: t!.id as string };
  }
  const browser = (host = 'fcm.googleapis.com', path = randomBytes(8).toString('hex')) => {
    const pair = createECDH('prime256v1');
    pair.generateKeys();
    return { endpoint: `https://${host}/fcm/send/${path}`, keys: { p256dh: pair.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } };
  };
  const news = async (c: Client) => (await c.get<{ items: NotificationDto[] }>('/notifications')).items;

  it('keeps ideas for their owner alone', async () => {
    const idea = await h.alice.post<IdeaDto>('/ideas', { title: '  Haunted lift  ' });
    expect(idea).toMatchObject({ title: 'Haunted lift', stage: 'idea', notes: '' });
    expect(await h.alice.patch(`/ideas/${idea.id}`, { stage: 'making' })).toMatchObject({ title: 'Haunted lift', stage: 'making' });
    expect(await h.alice.patch(`/ideas/${idea.id}`, { notes: 'Shoot at night' })).toMatchObject({ stage: 'making', notes: 'Shoot at night' });
    await expect(h.alice.post('/ideas', { title: '   ' })).rejects.toMatchObject({ status: 422 });
    await expect(h.alice.patch(`/ideas/${idea.id}`, { stage: 'done' })).rejects.toMatchObject({ status: 422 });
    expect(await h.bob.get('/ideas')).toEqual([]);
    await expect(h.bob.patch(`/ideas/${idea.id}`, { title: 'Mine' })).rejects.toMatchObject({ status: 404 });
    await expect(h.bob.del(`/ideas/${idea.id}`)).rejects.toMatchObject({ status: 404 });
    await h.alice.del(`/ideas/${idea.id}`);
    expect(await h.alice.get('/ideas')).toEqual([]);
  });

  it('reads advice from the user’s own posts and finds hits that are missing elsewhere', async () => {
    const { sql } = h.app;
    const [yt, ig] = [await accountOf(h.alice, 'youtube'), await accountOf(h.alice, 'instagram')];
    await sql`update scc.social_accounts set label = 'Nights with Pip', status = 'connected', followers_count = 940 where id = ${yt.id}`;
    await sql`update scc.social_accounts set label = 'nightswithpip', status = 'connected' where id = ${ig.id}`;
    for (let i = 0; i < 16; i++) await past(yt, `Plain story number ${i}`, 30 + i * 2.1, 1000 + i);
    await past(yt, 'The haunted lift of Pune', 12, 9000);
    await past(yt, 'My grandmother never blinks', 9, 7000);
    await past(yt, 'Quiet corridor walk', 6, 100);
    // The second hit is on Instagram too, in slightly other words.
    await past(ig, 'my grandmother never blinks #horror', 3, 50);
    await past(yt, 'Too new to say', 1, 90_000);
    for (let i = 1; i <= 20; i++) await sql`insert into scc.analytics_snapshots (user_id, account_id, metric_date, metrics) values (${h.alice.userId}, ${yt.id}, ${new Date(h.clock.now - i * DAY).toISOString().slice(0, 10)}, ${sql.json({ followers: 6 })})`;

    const coach = await h.alice.get<CoachDto>('/coach');
    const mine = coach.accounts.find((a) => a.accountId === yt.id)!;
    expect(mine.judged).toBe(19);
    expect(mine.hits.map((p) => p.title)).toEqual(['The haunted lift of Pune', 'My grandmother never blinks']);
    expect(mine.flops.map((p) => p.title)).toEqual(['Quiet corridor walk']);
    expect(mine.goal).toMatchObject({ followers: 940, target: 1000, perDay: 6 });
    expect(Object.values(mine.rhythm.days).reduce((a, b) => a + b, 0)).toBe(20);
    expect(coach.carry.map((p) => [p.title, p.toAccountId])).toEqual([['The haunted lift of Pune', ig.id]]);
    // Once it is planned for the other account, there is nothing left to suggest.
    await makePost(h.alice, { title: 'Haunted lift Pune', targets: [ytTarget(ig.id, { platform: 'instagram', title: '', caption: 'The haunted lift of Pune', publishMethod: 'manual', scheduledAt: at(h, DAY) })] });
    expect((await h.alice.get<CoachDto>('/coach')).carry).toEqual([]);
    expect(await h.bob.get<CoachDto>('/coach')).toMatchObject({ carry: [], accounts: [{ judged: 0, hits: [], timing: null }, {}, {}, {}] });
  });

  it('accepts only real push services', async () => {
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'nonsense'])
      await expect(h.alice.post('/push/devices', { ...browser(), endpoint })).rejects.toMatchObject({ status: 422 });
    await expect(h.alice.post('/push/devices', { ...browser(), keys: { p256dh: 'x', auth: 'y' } })).rejects.toMatchObject({ status: 422 });
    for (const host of ['updates.push.services.mozilla.com', 'wns2-pn1p.notify.windows.com', 'web.push.apple.com']) {
      const b = browser(host);
      expect(await h.alice.post('/push/devices', b)).toEqual({ sent: true });
      await h.alice.del('/push/devices', { endpoint: b.endpoint });
    }
    expect(await h.app.sql`select 1 from scc.push_devices`).toHaveLength(0);
  });

  it('makes one key pair, never shows the private half and stores it encrypted', async () => {
    const shown = await h.alice.get<{ publicKey: string }>('/push');
    expect(Object.keys(shown)).toEqual(['publicKey']);
    const keys = await pushKeys(h.app);
    expect(keys.publicKey).toBe(shown.publicKey);
    const [row] = await h.app.sql`select value_enc from scc.server_keys`;
    expect(row!.valueEnc).not.toContain(keys.privateKey);
  });

  it('sends each notification once, to its owner only, and forgets browsers that left', async () => {
    const [phone, old, bobs] = [browser(), browser('fcm.googleapis.com', 'gone'), browser()];
    await h.alice.post('/push/devices', phone);
    await h.bob.post('/push/devices', bobs);
    expect(await h.alice.post('/push/devices', old)).toEqual({ sent: false });
    expect(await h.app.sql`select endpoint from scc.push_devices where user_id = ${h.alice.userId}`).toEqual([{ endpoint: phone.endpoint }]);

    await everyMinute(h.app, 'w');
    h.pushes.length = 0;
    const say = () => notify(h.app.sql, { userId: h.alice.userId, type: 'manual_reminder', title: 'Time to post', dedupeKey: 'x1' });
    await say();
    await everyMinute(h.app, 'w');
    await say();
    await everyMinute(h.app, 'w');
    expect(h.pushes.map((p) => [p.endpoint, p.title, p.url])).toEqual([[phone.endpoint, 'Time to post', '/']]);

    // Turned off by the user, or an hour old because the server was away.
    await h.alice.patch('/settings', { notificationPrefs: { job_delayed: false } });
    await notify(h.app.sql, { userId: h.alice.userId, type: 'job_delayed', title: 'Off', dedupeKey: 'x2' });
    await notify(h.app.sql, { userId: h.alice.userId, type: 'post_failed', title: 'Old', dedupeKey: 'x3' });
    await h.app.sql`update scc.notifications set created_at = now() - interval '1 hour' where dedupe_key = 'x3'`;
    await everyMinute(h.app, 'w');
    expect(h.pushes).toHaveLength(1);
    await expect(h.bob.del('/push/devices', { endpoint: phone.endpoint })).resolves.toEqual({ ok: true });
    expect(await h.app.sql`select 1 from scc.push_devices where endpoint = ${phone.endpoint}`).toHaveLength(1);
  });

  it('tells good news once, and keeps it for the day', async () => {
    const yt = await accountOf(h.alice, 'youtube');
    await h.alice.patch('/settings', { timezone: 'Asia/Kolkata' });
    // 2 at night in India.
    h.clock.now = Date.parse('2027-02-02T20:30:00Z');
    const { target } = await past(yt, 'It moved again', 2, 5000);
    h.pushes.length = 0;
    for (let i = 0; i < 2; i++) await announceGoodNews(h.app, await getAccount(h.app.sql, h.alice.userId, yt.id), 1010);
    const items = (await news(h.alice)).filter((n) => ['post_hit', 'milestone'].includes(n.type));
    expect(items.map((n) => n.title).sort()).toEqual(['Nights with Pip has 1,000 subscribers', '“It moved again” is taking off']);
    expect(items.find((n) => n.type === 'post_hit')!.targetId).toBe(target);
    await everyMinute(h.app, 'w');
    expect(h.pushes).toEqual([]);
    h.clock.now = Date.parse('2027-02-03T04:00:00Z');
    await everyMinute(h.app, 'w');
    expect(h.pushes.map((p) => p.url).sort()).toEqual([`/?post=${target}`, `/channels/${yt.id}`]);
  });

  it('sums up the week once, on Monday morning', async () => {
    const recaps = async () => (await news(h.alice)).filter((n) => n.type === 'weekly_recap');
    h.clock.now = Date.parse('2027-02-07T20:00:00Z'); // Monday, 1:30 am in India.
    await everyMinute(h.app, 'w');
    expect(await recaps()).toHaveLength(0);
    const yt = await accountOf(h.alice, 'youtube');
    await past(yt, 'Lift, the sequel', 3, 4200);
    h.clock.now += 8 * HOUR;
    await everyMinute(h.app, 'w');
    h.clock.now += HOUR;
    await everyMinute(h.app, 'w');
    const [first, ...more] = await recaps();
    expect(more).toEqual([]);
    expect(first!.body).toContain('You posted 2 times. Best: “It moved again” with 5K views.');
    expect((await news(h.bob)).filter((n) => n.type === 'weekly_recap')).toEqual([]);
  });

  it('notices a round number while reading an account', async () => {
    const yt = await connect(h, h.bob, 'youtube', 1);
    await h.drain();
    const total = (await accountOf(h.bob, 'youtube')).followersCount!;
    await h.app.sql`update scc.social_accounts set followers_count = 1 where id = ${yt.id}`;
    await h.bob.post(`/accounts/${yt.id}/sync`);
    await runSyncJob(h.app, (await claimJob(h.app.sql, 't', h.app.now()))!);
    const found = (await news(h.bob)).filter((n) => n.type === 'milestone');
    expect(total).toBeGreaterThanOrEqual(50);
    expect(found).toHaveLength(1);
  });
});
