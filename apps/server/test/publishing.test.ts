import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccountDto, LogDto, MediaDto, NotificationDto } from '@scc/shared';
import { claimJob } from '../src/jobs/queue.ts';
import { runJob } from '../src/jobs/runner.ts';
import { storageProblem } from '../src/storage/problem.ts';
import { at, connect, createHarness, HOUR, igTarget, jpeg, makePost, MIN, target, uploadFile, uploadVideo, ytTarget, type Harness } from './harness.ts';

let h: Harness;
let yt1: AccountDto, yt2: AccountDto, ig1: AccountDto, ig2: AccountDto;
let video: MediaDto;

beforeAll(async () => {
  h = await createHarness();
  yt1 = await connect(h, h.alice, 'youtube', 1);
  yt2 = await connect(h, h.alice, 'youtube', 2);
  ig1 = await connect(h, h.alice, 'instagram', 1);
  ig2 = await connect(h, h.alice, 'instagram', 2);
  video = await uploadVideo(h, h.alice);
  await h.drain(); // Initial account syncs.
});
afterAll(() => h?.close());
beforeEach(() => {
  h.fake.faults = [];
  h.fake.calls = [];
  h.fake.processingMs = 0;
  h.fake.containerMs = 0;
  h.fake.lockPrivate = false;
});
const videosFor = (title: string) => [...h.fake.videos.values()].filter((v) => v.title === title);
const postsFor = (caption: string) => h.fake.posts.filter((p) => p.caption.startsWith(caption));
const logs = (id: string) => h.alice.get<LogDto[]>(`/targets/${id}/logs`);
const notes = async () => (await h.alice.get<{ items: NotificationDto[] }>('/notifications')).items;

describe('YouTube', () => {
  it('uploads early as private, lets YouTube release it, and only then reports it published', async () => {
    h.fake.processingMs = 5 * MIN;
    const when = at(h, 5 * HOUR);
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt1.id, { title: 'Scheduled one', scheduledAt: when })] });
    const id = post.targets[0]!.id;

    await h.runFor(3 * HOUR);
    expect(videosFor('Scheduled one')).toHaveLength(0);
    expect((await target(h.alice, id)).status).toBe('scheduled');

    await h.runFor(90 * MIN); // Past the one-hour lead time, before the release.
    const [held] = videosFor('Scheduled one');
    expect(held).toMatchObject({ privacyStatus: 'private', bytes: video.sizeBytes, notifySubscribers: 'true' });
    expect(Date.parse(held!.publishAt!)).toBe(Date.parse(when));
    const waiting = await target(h.alice, id);
    expect(waiting).toMatchObject({ status: 'processing', handedOff: true, publishedUrl: null });

    await h.runFor(HOUR);
    const done = await target(h.alice, id);
    expect(done).toMatchObject({ status: 'published', publishedVia: 'api', publishedUrl: `https://www.youtube.com/watch?v=${held!.id}` });
    expect(Date.parse(done.publishedAt!)).toBe(Date.parse(when));
    expect(videosFor('Scheduled one')).toHaveLength(1);
    expect((await notes()).some((n) => n.type === 'post_published' && n.targetId === id)).toBe(true);
  });

  it('never goes live early, even when scheduled only seconds ahead', async () => {
    for (const [title, seconds] of [['Any moment now', 20], ['In a minute', 60]] as const) {
      const when = at(h, seconds * 1000);
      const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt1.id, { title, scheduledAt: when })] });
      await h.runFor(seconds * 1000 - 5000);
      expect(videosFor(title).filter((v) => v.privacyStatus === 'public')).toHaveLength(0);
      expect((await target(h.alice, post.targets[0]!.id)).status).not.toBe('published');
      await h.runFor(2 * MIN);
      const done = await target(h.alice, post.targets[0]!.id);
      expect(done.status).toBe('published');
      expect(Date.parse(done.publishedAt!)).toBeGreaterThanOrEqual(Date.parse(when));
      expect(videosFor(title)).toHaveLength(1);
    }
  });

  it('resumes after a crash mid-upload without creating a second video', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Crash' })] });
    // Two chunks get through, then the worker process dies.
    const job = (await claimJob(h.app.sql, 'doomed', h.app.now()))!;
    const getRange = h.storage.getRange;
    let reads = 0;
    h.storage.getRange = async function (...args) {
      if (++reads === 3) await new Promise(() => {});
      return getRange.apply(this, args);
    };
    void runJob(h.app, job).catch(() => undefined);
    await expect.poll(() => reads, { timeout: 5000 }).toBe(3);
    h.storage.getRange = getRange;
    expect(videosFor('Crash')).toHaveLength(0);

    // Nobody can take the job while its lease holds. Afterwards another worker continues it.
    expect(await claimJob(h.app.sql, 'other', h.app.now())).toBeNull();
    h.clock.advance(3 * MIN);
    await h.drain();
    expect(await target(h.alice, post.targets[0]!.id)).toMatchObject({ status: 'published' });
    expect(videosFor('Crash')).toHaveLength(1);
    expect(videosFor('Crash')[0]!.bytes).toBe(video.sizeBytes);
    expect((await logs(post.targets[0]!.id)).map((l) => l.event)).toContain('upload_resumed');
    expect(h.fake.calls.filter((c) => c.startsWith('POST /upload/youtube/v3/videos')).length).toBe(1);
  });

  it('does not upload twice when the final answer is lost', async () => {
    h.fake.faults = [{ match: /PUT \/upload-session/, action: 'drop', after: 2 }]; // The third and last chunk.
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Lost answer' })] });
    await h.drain();
    const id = post.targets[0]!.id;
    expect(await target(h.alice, id)).toMatchObject({ status: 'uploading', errorMessage: 'Video upload interrupted. Retrying…', attempts: 1 });
    await h.runFor(10 * MIN);
    expect(await target(h.alice, id)).toMatchObject({ status: 'published', errorMessage: null });
    expect(videosFor('Lost answer')).toHaveLength(1);
  });

  it('retries server errors with a growing delay, then fails with a clear message and can be retried', async () => {
    h.fake.faults = Array.from({ length: 6 }, () => ({ match: /POST \/upload\/youtube\/v3\/videos/, action: { status: 503, body: {} } }));
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Flaky' })] });
    const id = post.targets[0]!.id;
    await h.runFor(6 * HOUR);
    expect(await target(h.alice, id)).toMatchObject({ status: 'failed', errorCode: 'platform_unavailable', retryable: true, errorMessage: 'YouTube is having trouble right now.' });
    expect((await logs(id)).filter((l) => l.event === 'platform_unavailable')).toHaveLength(6);
    expect((await notes()).some((n) => n.type === 'post_failed' && n.targetId === id)).toBe(true);

    await h.alice.post(`/targets/${id}/retry`);
    await h.drain();
    expect((await target(h.alice, id)).status).toBe('published');
    expect(videosFor('Flaky')).toHaveLength(1);
  });

  it('waits for the daily allowance to reset without using up attempts', async () => {
    h.fake.faults = [{ match: /POST \/upload\/youtube\/v3\/videos/, action: { status: 403, body: { error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } } } }];
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Quota' })] });
    const id = post.targets[0]!.id;
    await h.drain();
    const t = await target(h.alice, id);
    expect(t).toMatchObject({ status: 'scheduled', errorCode: 'quota_exceeded', attempts: 0 });
    const reset = new Date(t.nextAttemptAt!);
    expect(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(reset)).toBe('00');
    await h.runFor(25 * HOUR);
    expect((await target(h.alice, id)).status).toBe('published');
  });

  it('never reports a video as published while YouTube keeps it private', async () => {
    h.fake.lockPrivate = true;
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Locked' })] });
    await h.runFor(HOUR);
    const id = post.targets[0]!.id;
    const t = await target(h.alice, id);
    expect(t).toMatchObject({ status: 'failed', errorCode: 'visibility_mismatch' });
    expect(t.errorMessage).toContain('private instead of public');

    // Fixed by hand in YouTube Studio: a retry checks again and does not upload again.
    h.fake.lockPrivate = false;
    videosFor('Locked')[0]!.privacyStatus = 'public';
    await h.alice.post(`/targets/${id}/retry`);
    await h.drain();
    expect((await target(h.alice, id)).status).toBe('published');
    expect(videosFor('Locked')).toHaveLength(1);
  });

  it('moves and withdraws a video YouTube already holds', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt1.id, { title: 'Held', scheduledAt: at(h, 30 * MIN) })] });
    const id = post.targets[0]!.id;
    await h.drain();
    expect(await target(h.alice, id)).toMatchObject({ status: 'processing', handedOff: true });

    const later = at(h, 3 * HOUR);
    await h.alice.post(`/targets/${id}/reschedule`, { scheduledAt: later });
    expect(Date.parse(videosFor('Held')[0]!.publishAt!)).toBe(Date.parse(later));
    await h.runFor(HOUR);
    expect(await target(h.alice, id)).toMatchObject({ status: 'processing', handedOff: true });

    const { note } = await h.alice.post(`/targets/${id}/cancel`);
    expect(note).toContain('Private');
    expect(videosFor('Held')[0]).toMatchObject({ publishAt: null, privacyStatus: 'private' });
    await h.runFor(5 * HOUR);
    expect((await target(h.alice, id)).status).toBe('cancelled');
    expect(videosFor('Held')).toHaveLength(1);
  });

  it('applies a custom thumbnail, and a thumbnail problem does not fail the video', async () => {
    const cover = await uploadFile(h, h.alice, jpeg(), { fileName: 'cover.jpg', mimeType: 'image/jpeg', kind: 'thumbnail' });
    const good = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Cover ok', coverAssetId: cover.id })] });
    await h.drain();
    expect((await target(h.alice, good.targets[0]!.id)).status).toBe('published');
    expect(videosFor('Cover ok')[0]!.thumbnail).toBe(true);

    h.fake.faults = [{ match: /thumbnails\/set/, action: { status: 403, body: { error: { code: 403, errors: [{ reason: 'forbidden' }] } } } }];
    const bad = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Cover refused', coverAssetId: cover.id })] });
    await h.drain();
    const t = await target(h.alice, bad.targets[0]!.id);
    expect(t.status).toBe('published');
    expect(t.warnings[0]).toContain('phone-verified');
  });

  it('refreshes an expired access token by itself, and asks to reconnect when that is refused', async () => {
    for (const t of h.fake.tokens.values()) if (t.subject === h.fake.channels[1]!.id) t.expiresAt = 0; // Revoked early.
    const ok = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt2.id, { title: 'Refresh' })] });
    await h.drain();
    expect((await target(h.alice, ok.targets[0]!.id)).status).toBe('published');

    for (const t of h.fake.tokens.values()) if (t.subject === h.fake.channels[1]!.id) t.expiresAt = 0;
    const saved = new Map(h.fake.refreshTokens);
    for (const [token, subject] of saved) if (subject === h.fake.channels[1]!.id) h.fake.refreshTokens.delete(token);
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt2.id, { title: 'Expired' }), ytTarget(yt1.id, { title: 'Expired, other channel' })] });
    await h.drain();
    const mine = post.targets.find((t) => t.accountId === yt2.id)!;
    expect(await target(h.alice, mine.id)).toMatchObject({ status: 'failed', errorMessage: 'YouTube connection expired. Reconnect your account.' });
    const account = (await h.alice.get<AccountDto[]>('/accounts')).find((a) => a.id === yt2.id)!;
    expect(account.status).toBe('reauth_required');
    expect((await notes()).some((n) => n.type === 'account_reauth' && n.accountId === yt2.id)).toBe(true);
    // The other channel is not affected.
    expect((await target(h.alice, post.targets.find((t) => t.accountId === yt1.id)!.id)).status).toBe('published');

    h.fake.refreshTokens = saved;
    await connect(h, h.alice, 'youtube', 2);
    await h.alice.post(`/targets/${mine.id}/retry`);
    await h.drain();
    expect((await target(h.alice, mine.id)).status).toBe('published');
  });
});

describe('Instagram', () => {
  it('prepares the Reel early and publishes it on time', async () => {
    h.fake.containerMs = 3 * MIN;
    const when = at(h, 2 * HOUR);
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [igTarget(ig1.id, { caption: 'On time', scheduledAt: when })] });
    const id = post.targets[0]!.id;
    await h.runFor(HOUR + 58 * MIN);
    expect(postsFor('On time')).toHaveLength(0);
    expect(await target(h.alice, id)).toMatchObject({ status: 'processing', handedOff: true });
    await h.runFor(5 * MIN);
    const [live] = postsFor('On time');
    expect(live!.caption).toBe('On time\n\n#reels');
    expect(Math.abs(live!.timestamp - Date.parse(when))).toBeLessThan(5_000);
    expect(await target(h.alice, id)).toMatchObject({ status: 'published', publishedUrl: live!.permalink, platformPostId: live!.id });
  });

  it('does not post twice when the answer to publishing is lost', async () => {
    h.fake.faults = [{ match: /media_publish/, action: 'drop' }];
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [igTarget(ig1.id, { caption: 'Once only' })] });
    await h.runFor(30 * MIN);
    const live = postsFor('Once only');
    expect(live).toHaveLength(1);
    expect(await target(h.alice, post.targets[0]!.id)).toMatchObject({ status: 'published', platformPostId: live[0]!.id });
    expect((await logs(post.targets[0]!.id)).map((l) => l.event)).toContain('publish_recovered');
  });

  it('explains a rejected format and does not retry it', async () => {
    h.fake.containerError = '2207026';
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [igTarget(ig1.id, { caption: 'Bad format' })] });
    await h.runFor(HOUR);
    const t = await target(h.alice, post.targets[0]!.id);
    expect(t).toMatchObject({ status: 'failed', errorCode: 'media_format' });
    expect(t.errorMessage).toContain('Instagram rejected this media format');
    expect(postsFor('Bad format')).toHaveLength(0);
  });

  it('retries when Instagram cannot reach the file, using a new container', async () => {
    h.fake.containerError = '2207052';
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [igTarget(ig1.id, { caption: 'Unreachable' })] });
    await h.runFor(20 * MIN);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('published');
    expect(postsFor('Unreachable')).toHaveLength(1);
  });

  it('waits when the 24-hour limit is used up', async () => {
    h.fake.igQuotaUsed = 100;
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [igTarget(ig2.id, { caption: 'Limit' })] });
    await h.drain();
    expect(await target(h.alice, post.targets[0]!.id)).toMatchObject({ status: 'scheduled', errorCode: 'daily_limit', attempts: 0 });
    h.fake.igQuotaUsed = 0;
    await h.runFor(2 * HOUR);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('published');
  });
});

describe('one video, several accounts', () => {
  it('keeps text, status and errors separate for every account', async () => {
    h.fake.containerError = '2207026';
    const post = await makePost(h.alice, {
      mediaAssetId: video.id,
      action: 'publish_now',
      targets: [ytTarget(yt1.id, { title: 'Four ways A' }), ytTarget(yt2.id, { title: 'Four ways B' }), igTarget(ig1.id, { caption: 'Four ways C' }), igTarget(ig2.id, { caption: 'Four ways D' })],
    });
    await h.runFor(20 * MIN);
    const byAccount = Object.fromEntries((await h.alice.get(`/posts/${post.id}`)).targets.map((t: { accountId: string; status: string }) => [t.accountId, t.status]));
    expect(byAccount[yt1.id]).toBe('published');
    expect(byAccount[yt2.id]).toBe('published');
    expect([byAccount[ig1.id], byAccount[ig2.id]].sort()).toEqual(['failed', 'published']);
    expect(videosFor('Four ways A')[0]!.channelId).toBe(h.fake.channels[0]!.id);
    expect(videosFor('Four ways B')[0]!.channelId).toBe(h.fake.channels[1]!.id);
  });
});

describe('the scheduler', () => {
  it('lets several workers race without running a job twice', async () => {
    const titles = Array.from({ length: 8 }, (_, i) => `Race ${i}`);
    for (const title of titles) await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title })] });
    const worker = async () => {
      for (;;) {
        const job = await claimJob(h.app.sql, crypto.randomUUID(), h.app.now());
        if (!job) return;
        await runJob(h.app, job);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    for (const title of titles) expect(videosFor(title), title).toHaveLength(1);
  });

  it('publishes late after a short outage and says so', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [igTarget(ig1.id, { caption: 'Short outage', scheduledAt: at(h, HOUR) })] });
    h.clock.advance(3 * HOUR);
    await h.runFor(5 * MIN);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('published');
    expect((await notes()).some((n) => n.type === 'job_delayed' && n.targetId === post.targets[0]!.id)).toBe(true);
  });

  it('waits out a storage outage and says what is wrong meanwhile', async () => {
    const original = h.storage.getRange;
    h.storage.getRange = () => Promise.reject(storageProblem({ name: 'NoSuchBucket', $metadata: { httpStatusCode: 404 } }, 'media'));
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Bucket gone' })] });
    const id = post.targets[0]!.id;
    await h.drain();
    expect(await target(h.alice, id)).toMatchObject({ errorCode: 'storage_problem', errorMessage: expect.stringContaining('“media” does not exist') });
    expect((await target(h.alice, id)).status).not.toBe('failed');
    h.storage.getRange = original;
    await h.runFor(HOUR);
    expect((await target(h.alice, id)).status).toBe('published');
    expect(videosFor('Bucket gone')).toHaveLength(1);
  });

  it('asks before publishing something far too late, and never drops it', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [igTarget(ig1.id, { caption: 'Long outage', scheduledAt: at(h, HOUR) })] });
    const id = post.targets[0]!.id;
    h.clock.advance(12 * HOUR);
    await h.drain();
    expect(await target(h.alice, id)).toMatchObject({ status: 'failed', errorCode: 'missed_window', retryable: true });
    expect(postsFor('Long outage')).toHaveLength(0);
    await h.alice.post(`/targets/${id}/retry`);
    await h.runFor(5 * MIN);
    expect((await target(h.alice, id)).status).toBe('published');
  });

  it('does nothing for a post cancelled while its job is running', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, action: 'publish_now', targets: [ytTarget(yt1.id, { title: 'Edited away' })] });
    const job = (await claimJob(h.app.sql, 'w', h.app.now()))!;
    // An edit replaces the job after a worker claimed it but before it sent anything.
    await h.alice.put(`/posts/${post.id}`, { action: 'draft', mediaAssetId: video.id, targets: [ytTarget(yt1.id, { title: 'Edited away' })] });
    await runJob(h.app, job);
    expect(videosFor('Edited away')).toHaveLength(0);
    expect((await target(h.alice, post.targets[0]!.id)).status).toBe('draft');
  });

  it('reminds instead of publishing for manual posts, and accepts the link afterwards', async () => {
    const post = await makePost(h.alice, { targets: [igTarget(ig1.id, { caption: 'By hand', publishMethod: 'manual', scheduledAt: at(h, HOUR) })] });
    const id = post.targets[0]!.id;
    await h.runFor(2 * HOUR);
    expect(await target(h.alice, id)).toMatchObject({ status: 'scheduled', awaitingManualPost: true });
    expect((await notes()).some((n) => n.type === 'manual_reminder' && n.targetId === id)).toBe(true);
    await expect(h.alice.post(`/targets/${id}/mark-posted`, { url: 'https://evil.example/reel/abc' })).rejects.toMatchObject({ code: 'bad_url' });
    await h.alice.post(`/targets/${id}/mark-posted`, { url: 'https://www.instagram.com/reel/C0ffee12345/?igsh=x' });
    expect(await target(h.alice, id)).toMatchObject({ status: 'published', publishedVia: 'manual', publishedUrl: 'https://www.instagram.com/reel/C0ffee12345/' });
  });

  it('stores no credentials or signed links in the publishing log', async () => {
    const dump = JSON.stringify(await h.app.sql`select * from scc.publishing_logs`);
    expect(dump).not.toMatch(/tok_|refresh_[A-Za-z0-9]|X-Amz-Signature|upload-session/);
    const targets = JSON.stringify(await h.app.sql`select publish_state from scc.post_targets`);
    expect(targets).not.toContain('upload-session');
  });
});
