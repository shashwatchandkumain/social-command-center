import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, OverviewDto, Page, TargetDto } from '@scc/shared';
import type { FakeVideo } from '../sandbox/platforms.ts';
import { soundsLike } from '../src/services/imports.ts';
import { at, connect, createHarness, HOUR, igTarget, makePost, MIN, target, ytTarget, type Harness } from './harness.ts';

const DAY = 24 * HOUR;
let h: Harness;
let yt: AccountDto;
let ig: AccountDto;
beforeAll(async () => {
  h = await createHarness();
  // Planning works before anything is connected, and without file storage.
  (h.app as { storage: unknown }).storage = null;
  [yt, , ig] = (await h.alice.get<AccountDto[]>('/accounts')) as [AccountDto, AccountDto, AccountDto];
});
afterAll(() => h?.close());

const plan = async (account: AccountDto, title: string, when: string, extra: object = {}) => {
  const make = account.platform === 'youtube' ? ytTarget : igTarget;
  const post = await makePost(h.alice, { title, targets: [make(account.id, { title, caption: '', publishMethod: 'manual', scheduledAt: when, ...extra })] });
  return { postId: post.id, id: post.targets[0]!.id };
};
const sync = async (a: AccountDto) => {
  await h.alice.post(`/accounts/${a.id}/sync`);
  await h.drain();
};
let n = 0;
const video = (title: string, over: Partial<FakeVideo> = {}): FakeVideo => {
  n += 1;
  const v: FakeVideo = {
    id: `studio${String(n).padStart(5, '0')}`,
    channelId: h.fake.channels[0]!.id,
    title,
    description: '',
    privacyStatus: 'public',
    publishAt: null,
    uploadStatus: 'processed',
    bytes: 1,
    uploadedAt: h.clock.now,
    processedAt: h.clock.now,
    thumbnail: false,
    notifySubscribers: 'true',
    madeForKids: false,
    ...over,
  };
  h.fake.videos.set(v.id, v);
  return v;
};
const reel = (caption: string, timestamp = h.clock.now) => {
  n += 1;
  const p = { id: `17900${String(n).padStart(6, '0')}`, userId: h.fake.profiles[0]!.id, caption, type: 'REELS', timestamp, permalink: `https://www.instagram.com/reel/Code_${n}-x/` };
  h.fake.posts.push(p);
  return p;
};
const list = async (a: AccountDto, query = '') => (await h.alice.get<Page<TargetDto>>(`/targets?accountId=${a.id}&limit=500${query}`)).items;

describe('planning without connected accounts', () => {
  it('needs only a title, an account and a time', async () => {
    const { id, postId } = await plan(yt, 'Goa vlog', at(h, 2 * HOUR));
    expect(await target(h.alice, id)).toMatchObject({ title: 'Goa vlog', status: 'scheduled', publishMethod: 'manual', awaitingManualPost: false, plan: null });
    await h.alice.post(`/targets/${id}/reschedule`, { scheduledAt: at(h, 3 * HOUR) });
    await h.runFor(3 * HOUR + MIN);
    expect(await target(h.alice, id)).toMatchObject({ awaitingManualPost: true });
    expect((await h.alice.get<OverviewDto>('/overview')).due.map((t) => t.id)).toEqual([id]);

    // An overdue plan can be corrected, but not newly placed in the past.
    const t = await target(h.alice, id);
    const again = (over: object) => h.alice.put(`/posts/${postId}`, { action: 'schedule', title: 'Goa vlog, part 1', targets: [ytTarget(yt.id, { title: 'Goa vlog, part 1', publishMethod: 'manual', scheduledAt: t.scheduledAt, ...over })] });
    await again({});
    expect(await target(h.alice, id)).toMatchObject({ title: 'Goa vlog, part 1', awaitingManualPost: true });
    await expect(again({ scheduledAt: at(h, -5 * HOUR) })).rejects.toMatchObject({ code: 'time_in_past' });
  });

  it('is ticked off on the user’s word, and can be put back', async () => {
    const [due] = (await h.alice.get<OverviewDto>('/overview')).due;
    await h.alice.post(`/targets/${due!.id}/mark-posted`);
    // Without other evidence, it went out when it was planned.
    expect(await target(h.alice, due!.id)).toMatchObject({ status: 'published', publishedVia: 'manual', publishedAt: due!.scheduledAt, publishedUrl: null, platformPostId: null, plan: { title: 'Goa vlog, part 1' } });
    await expect(h.alice.post(`/targets/${due!.id}/mark-posted`)).rejects.toMatchObject({ code: 'already_published' });
    await h.alice.post(`/targets/${due!.id}/reopen`);
    expect(await target(h.alice, due!.id)).toMatchObject({ status: 'scheduled', awaitingManualPost: true, plan: null, scheduledAt: due!.scheduledAt });
    await expect(h.alice.post(`/targets/${due!.id}/reopen`)).rejects.toMatchObject({ code: 'not_ticked' });
    await h.alice.del(`/targets/${due!.id}`);
  });
});

describe('videos scheduled in YouTube Studio', () => {
  let clip: FakeVideo;
  const find = async () => (await list(yt)).find((t) => t.platformPostId === clip.id);

  it('appear on the calendar at their release time', async () => {
    clip = video('Studio special', { privacyStatus: 'private', publishAt: at(h, 5 * HOUR), embeddable: false, madeForKids: true });
    video('Private diary', { privacyStatus: 'private' });
    yt = await connect(h, h.alice, 'youtube', 1);
    await h.drain();
    expect(await find()).toMatchObject({ source: 'imported', status: 'scheduled', handedOff: true, awaitingManualPost: false, scheduledAt: clip.publishAt, publishedAt: null, metrics: null });
    expect((await list(yt)).some((t) => t.title === 'Private diary')).toBe(false);
  });

  it('can be moved from here without losing their other settings, but not removed', async () => {
    const { id } = (await find())!;
    const later = at(h, 7 * HOUR);
    await h.alice.post(`/targets/${id}/reschedule`, { scheduledAt: later });
    expect(clip).toMatchObject({ privacyStatus: 'private', embeddable: false, madeForKids: true });
    expect(Date.parse(clip.publishAt!)).toBe(Date.parse(later));
    expect((await target(h.alice, id)).scheduledAt).toBe(later);
    for (const [method, path] of [['POST', `/targets/${id}/cancel`], ['DELETE', `/targets/${id}`], ['POST', `/targets/${id}/mark-posted`]] as const)
      await expect(h.alice.call(method, path, method === 'POST' ? {} : undefined)).rejects.toMatchObject({ code: 'in_studio' });
    await expect(h.alice.post(`/targets/${id}/publish-now`)).rejects.toMatchObject({ status: 409 });
  });

  it('never start a publishing job here', async () => {
    const { reviveOrphans } = await import('../src/jobs/runner.ts');
    await h.app.sql`alter table scc.post_targets disable trigger touch_updated_at`;
    await h.app.sql`update scc.post_targets set updated_at = now() - interval '1 hour'`;
    await h.app.sql`alter table scc.post_targets enable trigger touch_updated_at`;
    await reviveOrphans(h.app);
    const { id } = (await find())!;
    expect(await h.app.sql`select 1 from scc.scheduled_jobs where target_id = ${id}`).toHaveLength(0);
  });

  it('turn into published posts soon after their release', async () => {
    h.clock.advance(7 * HOUR + 4 * MIN);
    h.fake.audience.posts[clip.id] = { views: 40, likes: 3, comments: 0 };
    // Nobody asked for this sync: it was set for just after the release.
    await h.drain();
    expect(await find()).toMatchObject({ status: 'published', handedOff: false, metrics: { views: 40 } });
    expect(Date.parse((await find())!.publishedAt!)).toBeLessThanOrEqual(h.clock.now - 4 * MIN + 1000);
    const { items } = await h.alice.get('/notifications');
    expect(items.some((i: { title: string }) => i.title.includes('Studio special'))).toBe(true);
  });

  it('never makes a video private that is already live', async () => {
    const stale = video('Went live early', { privacyStatus: 'private', publishAt: at(h, 5 * HOUR) });
    await sync(yt);
    const t = (await list(yt)).find((x) => x.platformPostId === stale.id)!;
    Object.assign(stale, { privacyStatus: 'public', publishAt: null });
    await expect(h.alice.post(`/targets/${t.id}/reschedule`, { scheduledAt: at(h, 8 * HOUR) })).rejects.toMatchObject({ code: 'already_live' });
    expect(stale.privacyStatus).toBe('public');
  });

  it('leave when they are deleted or their release is taken away, and a plan they had replaced returns', async () => {
    const mine = await plan(yt, 'Temple tour', at(h, 30 * HOUR), { caption: 'Drone shots first' });
    const [a, b] = [video('Temple tour of Hampi', { privacyStatus: 'private', publishAt: at(h, 31 * HOUR) }), video('Scrapped', { privacyStatus: 'private', publishAt: at(h, 90 * HOUR) })];
    await sync(yt);
    expect(await target(h.alice, mine.id)).toMatchObject({ status: 'scheduled', handedOff: true, title: 'Temple tour of Hampi', scheduledAt: a.publishAt, plan: { title: 'Temple tour', caption: 'Drone shots first' } });
    expect((await list(yt)).filter((t) => t.title.includes('Temple tour'))).toHaveLength(1);
    a.publishAt = null;
    h.fake.videos.delete(b.id);
    await sync(yt);
    expect(await target(h.alice, mine.id)).toMatchObject({ status: 'scheduled', handedOff: false, title: 'Temple tour', caption: 'Drone shots first', plan: null, platformPostId: null });
    expect((await list(yt)).some((t) => t.title === 'Scrapped')).toBe(false);
    await h.alice.del(`/targets/${mine.id}`);
  });
});

describe('plans meet the real posts', () => {
  beforeAll(async () => {
    ig = await connect(h, h.alice, 'instagram', 1);
    await h.drain();
  });

  it('ticks off a plan when the post is found, soon after its time', async () => {
    const { id } = await plan(ig, 'Reel 7', at(h, HOUR), { caption: 'Use the beach clip' });
    await h.runFor(HOUR + MIN);
    const real = reel('Sunset at Palolem 🌅\nMore soon');
    h.fake.audience.posts[real.id] = { views: 900, reach: 700, likes: 80, comments: 4 };
    h.clock.advance(25 * MIN);
    await h.drain();
    const t = await target(h.alice, id);
    expect(t).toMatchObject({ status: 'published', source: 'app', publishedVia: 'imported', title: 'Sunset at Palolem 🌅', publishedUrl: real.permalink, plan: { title: 'Reel 7', caption: 'Use the beach clip' }, metrics: { views: 900, reach: 700 } });
    expect((await list(ig)).filter((x) => x.platformPostId === real.id)).toHaveLength(1);
  });

  it('undoes a wrong match for good, and keeps the numbers with the real post', async () => {
    const [t] = (await list(ig)).filter((x) => x.title.startsWith('Sunset'));
    await h.alice.post(`/targets/${t!.id}/reopen`);
    expect(await target(h.alice, t!.id)).toMatchObject({ title: 'Reel 7', caption: 'Use the beach clip', status: 'scheduled', awaitingManualPost: true, metrics: null });
    await sync(ig);
    expect((await target(h.alice, t!.id)).status).toBe('scheduled');
    const own = (await list(ig)).filter((x) => x.title.startsWith('Sunset'));
    expect(own).toMatchObject([{ source: 'imported', metrics: { views: 900 } }]);
  });

  it('lets the user say which post it was', async () => {
    const [open] = (await list(ig)).filter((x) => x.title === 'Reel 7');
    const [real] = (await list(ig)).filter((x) => x.title.startsWith('Sunset'));
    await h.alice.post(`/targets/${open!.id}/mark-posted`, { matchId: real!.id });
    expect(await target(h.alice, open!.id)).toMatchObject({ title: 'Sunset at Palolem 🌅', publishedAt: real!.publishedAt, metrics: { views: 900 } });
    await expect(target(h.alice, real!.id)).rejects.toMatchObject({ status: 404 });
    const other = await plan(yt, 'Something else', at(h, 200 * HOUR));
    // A post on another account is not an answer.
    await expect(h.alice.post(`/targets/${other.id}/mark-posted`, { matchId: open!.id })).rejects.toMatchObject({ status: 404 });
    await h.alice.del(`/targets/${other.id}`);
  });

  it('recognises an Instagram link, before and after the post was found', async () => {
    const early = await plan(ig, 'Linked first', at(h, 100 * HOUR));
    const one = reel('Completely different words');
    await h.alice.post(`/targets/${early.id}/mark-posted`, { url: `${one.permalink}?igsh=abc` });
    await h.drain();
    expect(await target(h.alice, early.id)).toMatchObject({ platformPostId: one.id, title: 'Completely different words' });

    const two = reel('Already on the calendar', h.clock.now - 10 * DAY);
    await sync(ig);
    const late = await plan(ig, 'Linked later', at(h, 100 * HOUR));
    await h.alice.post(`/targets/${late.id}/mark-posted`, { url: two.permalink });
    expect(await target(h.alice, late.id)).toMatchObject({ platformPostId: two.id, title: 'Already on the calendar' });
    expect((await list(ig)).filter((x) => [one.id, two.id].includes(x.platformPostId!))).toHaveLength(2);
  });

  it('gives each post to the plan it fits best, and leaves far-off plans alone', async () => {
    const [noon, evening, nextWeek] = [await plan(ig, 'Noon', at(h, HOUR)), await plan(ig, 'Evening', at(h, 7 * HOUR)), await plan(ig, 'Next week', at(h, 7 * DAY))];
    const start = h.clock.now;
    const [first, second] = [reel('aaa', start + 1.5 * HOUR), reel('bbb', start + 8 * HOUR)];
    h.clock.advance(9 * HOUR);
    await sync(ig);
    expect((await target(h.alice, noon.id)).platformPostId).toBe(first.id);
    expect((await target(h.alice, evening.id)).platformPostId).toBe(second.id);
    // A third post fits no plan, so it stands by itself.
    reel('ccc');
    await sync(ig);
    expect(await target(h.alice, nextWeek.id)).toMatchObject({ status: 'scheduled', title: 'Next week' });
    expect((await list(ig)).find((t) => t.title === 'ccc')).toMatchObject({ source: 'imported', status: 'published' });
  });

  it('compares words, not just any overlap', () => {
    expect(soundsLike('Goa vlog', 'GOA VLOG | 3 days in paradise')).toBe(true);
    expect(soundsLike('गोवा ट्रिप vlog', 'हमारी गोवा ट्रिप')).toBe(true);
    expect(soundsLike('Reel', 'My new reel')).toBe(false);
    expect(soundsLike('Kerala food guide', 'Goa food')).toBe(false);
  });
});

describe('earlier posts', () => {
  it('reads all of them the first time, then only the newest until a week has passed', async () => {
    const carol = await connect(h, h.bob, 'instagram', 1, 1);
    const old = Array.from({ length: 130 }, (_, i) => ({ ...reel(`Old post ${i}`, h.clock.now - (200 - i) * DAY), userId: h.fake.profiles[1]!.id }));
    h.fake.posts.splice(-130, 130, ...old);
    for (const p of old) h.fake.audience.posts[p.id] = { views: 10, likes: 1, comments: 0 };
    await h.drain();
    const all = async () => (await h.bob.get<Page<TargetDto>>(`/targets?accountId=${carol.id}&limit=500`)).items;
    expect(await all()).toHaveLength(130);
    expect((await all()).every((t) => t.metrics?.views === 10)).toBe(true);

    for (const p of old) h.fake.audience.posts[p.id] = { views: 20, likes: 1, comments: 0 };
    const again = async () => {
      await h.bob.post(`/accounts/${carol.id}/sync`);
      await h.drain();
      return (await all()).filter((t) => t.metrics!.views === 20).length;
    };
    expect(await again()).toBe(50);
    h.clock.advance(8 * DAY);
    expect(await again()).toBe(130);
  });

  it('forgets waiting videos when the channel is disconnected', async () => {
    video('Coming up', { privacyStatus: 'private', publishAt: at(h, 50 * HOUR) });
    await sync(yt);
    expect((await list(yt, '&status=scheduled')).map((t) => t.title)).toContain('Coming up');
    await h.alice.post(`/accounts/${yt.id}/disconnect`);
    expect(await list(yt, '&status=scheduled')).toHaveLength(0);
    expect((await list(yt, '&status=published')).length).toBeGreaterThan(0);
  });
});
