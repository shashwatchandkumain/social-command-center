import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, MediaDto, Page, PostDto, TargetDto } from '@scc/shared';
import { ApiError, at, connect, createHarness, HOUR, igTarget, jpeg, makePost, MIN, target, uploadFile, uploadVideo, ytTarget, type Harness } from './harness.ts';

let h: Harness;
let yt: AccountDto, ig: AccountDto;
let video: MediaDto;
beforeAll(async () => {
  h = await createHarness();
  yt = await connect(h, h.alice, 'youtube', 1);
  ig = await connect(h, h.alice, 'instagram', 1);
  video = await uploadVideo(h, h.alice, 2 * 1024 * 1024);
  await h.drain();
});
afterAll(() => h?.close());
const jobs = (id: string) => h.app.sql`select status, run_at from scc.scheduled_jobs where target_id = ${id} and status in ('pending', 'running')`;

describe('writing posts', () => {
  it('saves a draft with nothing filled in, then completes it later', async () => {
    const draft = await h.alice.post<PostDto>('/posts', { action: 'draft', title: 'Idea', targets: [] });
    expect((await h.alice.get<PostDto[]>('/posts/drafts')).map((p) => p.id)).toContain(draft.id);
    const done = await h.alice.put<PostDto>(`/posts/${draft.id}`, {
      action: 'schedule',
      mediaAssetId: video.id,
      targets: [ytTarget(yt.id, { title: 'For YouTube', caption: 'Long description', scheduledAt: at(h, 24 * HOUR) }), igTarget(ig.id, { caption: 'Short caption', scheduledAt: at(h, 26 * HOUR) })],
    });
    expect(done.targets.map((t) => [t.platform, t.caption, t.status])).toEqual([
      ['youtube', 'Long description', 'scheduled'],
      ['instagram', 'Short caption', 'scheduled'],
    ]);
    expect((await h.alice.get<PostDto[]>('/posts/drafts')).map((p) => p.id)).not.toContain(draft.id);
    // Each account has its own time and exactly one live job.
    for (const t of done.targets) expect(await jobs(t.id)).toHaveLength(1);
  });

  it('lists drafts complete with their file, cover and accounts, the latest first, and only to their owner', async () => {
    const cover = await uploadFile(h, h.alice, jpeg(), { fileName: 'cover.jpg', mimeType: 'image/jpeg' });
    const older = await h.alice.post<PostDto>('/posts', { action: 'draft', title: 'Older', mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Older', coverAssetId: cover.id })] });
    const newer = await h.alice.post<PostDto>('/posts', { action: 'draft', title: 'Newer', targets: [] });
    const [first, second] = await h.alice.get<PostDto[]>('/posts/drafts');
    expect(first).toEqual(await h.alice.get(`/posts/${newer.id}`));
    expect(second).toMatchObject({ id: older.id, media: { id: video.id }, targets: [{ accountId: yt.id, cover: { id: cover.id } }] });
    await h.bob.get('/me');
    expect(await h.bob.get('/posts/drafts')).toEqual([]);
    for (const d of [older, newer]) await h.alice.del(`/posts/${d.id}`);
  });

  it('creates one post for a repeated or simultaneous submit', async () => {
    const body = { action: 'schedule', clientToken: crypto.randomUUID(), mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Double click', scheduledAt: at(h, 30 * HOUR) })] };
    const made = await Promise.all([1, 2, 3, 4].map(() => h.alice.post<PostDto>('/posts', body)));
    expect(new Set(made.map((p) => p.id)).size).toBe(1);
    expect((await h.alice.get<Page<TargetDto>>('/targets?search=Double click')).total).toBe(1);
  });

  it('checks platform rules on the server and names the account and field', async () => {
    const err = await makePost(h.alice, {
      mediaAssetId: video.id,
      targets: [ytTarget(yt.id, { title: 'x'.repeat(101), scheduledAt: at(h, HOUR) }), igTarget(ig.id, { metadata: { hashtags: Array.from({ length: 31 }, (_, i) => `t${i}`) }, scheduledAt: at(h, HOUR) })],
    }).catch((e: ApiError) => e);
    expect(err).toMatchObject({ status: 422, code: 'content_invalid' });
    const { targets } = (err as ApiError).details as { targets: Array<{ accountId: string; issues: Array<{ field: string }> }> };
    expect(targets.map((t) => [t.accountId, t.issues[0]!.field])).toEqual([
      [yt.id, 'title'],
      [ig.id, 'hashtags'],
    ]);
    expect((await h.alice.get<Page<TargetDto>>(`/targets?search=${'x'.repeat(50)}`)).total).toBe(0);
  });

  it('rejects the past, repeated accounts, missing times and unready accounts', async () => {
    const t = (over: object) => makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'T', ...over })] });
    await expect(t({ scheduledAt: at(h, -HOUR) })).rejects.toMatchObject({ code: 'time_in_past' });
    await expect(t({ scheduledAt: null })).rejects.toMatchObject({ code: 'time_missing' });
    await expect(makePost(h.alice, { mediaAssetId: video.id, targets: [] })).rejects.toMatchObject({ code: 'no_accounts' });
    const twice = ytTarget(yt.id, { title: 'T', scheduledAt: at(h, HOUR) });
    await expect(makePost(h.alice, { mediaAssetId: video.id, targets: [twice, twice] })).rejects.toMatchObject({ code: 'duplicate_account' });
  });

  it('keeps published accounts untouched when the rest of a post is edited', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Half', scheduledAt: at(h, 10 * MIN) }), igTarget(ig.id, { caption: 'Half', scheduledAt: at(h, 10 * HOUR) })] });
    await h.runFor(HOUR);
    const [a, b] = (await h.alice.get<PostDto>(`/posts/${post.id}`)).targets;
    expect([a!.status, b!.status]).toEqual(['published', 'scheduled']);
    const edited = await h.alice.put<PostDto>(`/posts/${post.id}`, { action: 'schedule', mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Changed', scheduledAt: at(h, 5 * HOUR) }), igTarget(ig.id, { caption: 'New words', scheduledAt: at(h, 8 * HOUR) })] });
    expect(edited.targets.map((t) => [t.status, t.caption])).toEqual([
      ['published', 'Description'],
      ['scheduled', 'New words'],
    ]);
    expect(edited.targets[0]!.title).toBe('Half');
    const other = await uploadVideo(h, h.alice, 1024 * 1024);
    await expect(h.alice.put(`/posts/${post.id}`, { action: 'schedule', mediaAssetId: other.id, targets: [igTarget(ig.id, { scheduledAt: at(h, 8 * HOUR) })] })).rejects.toMatchObject({ code: 'media_locked' });
    await expect(h.alice.del(`/posts/${post.id}`)).rejects.toMatchObject({ code: 'already_published' });
    await expect(h.alice.del(`/targets/${a!.id}`)).rejects.toMatchObject({ code: 'already_published' });
    await h.alice.del(`/targets/${b!.id}`);
    expect((await h.alice.get<PostDto>(`/posts/${post.id}`)).targets).toHaveLength(1);
  });

  it('duplicates content without its schedule or results', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Original', scheduledAt: at(h, 50 * HOUR), metadata: { tags: ['one'] } })] });
    const copy = await h.alice.post<PostDto>(`/posts/${post.id}/duplicate`);
    expect(copy.id).not.toBe(post.id);
    expect(copy.targets).toMatchObject([{ title: 'Original', status: 'draft', scheduledAt: null, metadata: { tags: ['one'] } }]);
    expect(copy.media?.id).toBe(video.id);
  });
});

describe('managing the schedule', () => {
  it('reschedules, cancels and restores', async () => {
    const post = await makePost(h.alice, { mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: 'Movable', scheduledAt: at(h, 40 * HOUR) })] });
    const id = post.targets[0]!.id;
    const later = at(h, 60 * HOUR);
    const moved = await h.alice.post<TargetDto>(`/targets/${id}/reschedule`, { scheduledAt: later });
    expect(Date.parse(moved.scheduledAt!)).toBe(Date.parse(later));
    const [job] = await jobs(id);
    expect(job!.runAt.getTime()).toBe(Date.parse(later) - HOUR); // One hour of lead time for YouTube.
    await expect(h.alice.post(`/targets/${id}/reschedule`, { scheduledAt: at(h, -HOUR) })).rejects.toMatchObject({ code: 'time_in_past' });

    await h.alice.post(`/targets/${id}/cancel`);
    expect((await target(h.alice, id)).status).toBe('cancelled');
    expect(await jobs(id)).toHaveLength(0);
    await expect(h.alice.post(`/targets/${id}/cancel`)).rejects.toMatchObject({ code: 'not_scheduled' });
    await h.alice.post(`/targets/${id}/reschedule`, { scheduledAt: later });
    expect(await target(h.alice, id)).toMatchObject({ status: 'scheduled' });
    expect(await jobs(id)).toHaveLength(1);
    await h.alice.del(`/posts/${post.id}`);
    await expect(target(h.alice, id)).rejects.toMatchObject({ status: 404 });
  });

  it('reorders one account’s queue by swapping its time slots', async () => {
    const ids: string[] = [];
    const times = [100, 101, 102].map((n) => at(h, n * HOUR));
    for (const [i, scheduledAt] of times.entries()) ids.push((await makePost(h.alice, { mediaAssetId: video.id, targets: [igTarget(ig.id, { caption: `Q${i}`, scheduledAt })] })).targets[0]!.id);
    await h.alice.post('/targets/reorder', { accountId: ig.id, orderedIds: [ids[2], ids[0], ids[1]] });
    const now = await Promise.all(ids.map((id) => target(h.alice, id)));
    expect(now.map((t) => Date.parse(t.scheduledAt!))).toEqual([times[1], times[2], times[0]].map((t) => Date.parse(t!)));
    await expect(h.alice.post('/targets/reorder', { accountId: ig.id, orderedIds: [ids[0], crypto.randomUUID()] })).rejects.toMatchObject({ code: 'queue_changed' });
  });

  it('schedules in bulk, all or nothing', async () => {
    const item = (n: number, over = {}) => ({ title: `Bulk ${n}`, mediaAssetId: video.id, targets: [ytTarget(yt.id, { title: `Bulk ${n}`, scheduledAt: at(h, (200 + n) * HOUR), ...over })] });
    const bad = h.alice.post('/posts/bulk', { clientToken: crypto.randomUUID(), items: [item(1), item(2, { title: '<bad>' }), item(3)] });
    await expect(bad).rejects.toMatchObject({ code: 'content_invalid', message: expect.stringContaining('Item 2 (Bulk 2)') });
    expect((await h.alice.get<Page<TargetDto>>('/targets?search=Bulk')).total).toBe(0);
    const body = { clientToken: crypto.randomUUID(), items: [item(1), item(2), item(3)] };
    expect(await h.alice.post('/posts/bulk', body)).toEqual({ created: 3 });
    expect(await h.alice.post('/posts/bulk', body)).toEqual({ created: 3 });
    expect((await h.alice.get<Page<TargetDto>>('/targets?search=Bulk')).total).toBe(3);
  });

  it('filters and searches the list', async () => {
    const q = (s: string) => h.alice.get<Page<TargetDto>>(`/targets?${s}`);
    expect((await q('platform=instagram')).items.every((t) => t.platform === 'instagram')).toBe(true);
    expect((await q('status=scheduled,cancelled')).items.every((t) => ['scheduled', 'cancelled'].includes(t.status))).toBe(true);
    const range = await q(`from=${encodeURIComponent(at(h, 99 * HOUR))}&to=${encodeURIComponent(at(h, 103 * HOUR))}&sort=scheduled_asc`);
    expect(range.items.map((t) => t.caption)).toEqual(['Q2', 'Q0', 'Q1']);
    expect((await q('search=100%25')).total).toBe(0); // Wildcards are treated as text.
    expect((await q('limit=1')).items).toHaveLength(1);
    // Page after page gives every post exactly once, also when many have the same time.
    const all = (await q('limit=1000')).items.map((t) => t.id);
    const pages = [];
    for (let offset = 0; offset < all.length; offset += 3) pages.push(...(await q(`limit=3&offset=${offset}`)).items.map((t) => t.id));
    expect(pages).toEqual(all);
    await expect(q('status=nonsense')).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('media library', () => {
  it('uploads in parts, resumes, and refuses to finish early', async () => {
    const bytes = Buffer.concat([(await import('./harness.ts')).MP4_HEAD, Buffer.alloc(40 * 1024 * 1024 - 24)]);
    const s = await h.alice.post('/media/uploads', { fileName: '../../weird name?.mp4', mimeType: 'video/mp4', sizeBytes: bytes.length });
    expect(s.partCount).toBe(3);
    const urls = await h.alice.post(`/media/${s.asset.id}/parts`, { partNumbers: [1, 2, 3] });
    const part = (n: number) => bytes.subarray((n - 1) * s.partSize, n * s.partSize);
    h.storage.putPart(urls[1], part(1));
    h.storage.putPart(urls[3], part(3));
    await expect(h.alice.post(`/media/${s.asset.id}/complete`)).rejects.toMatchObject({ code: 'upload_incomplete' });
    const status = await h.alice.get(`/media/${s.asset.id}/parts`);
    expect(status.uploadedParts).toEqual([1, 3]);
    h.storage.putPart(urls[2], part(2));
    const done = await h.alice.post<MediaDto>(`/media/${s.asset.id}/complete`);
    expect(done).toMatchObject({ status: 'ready', sizeBytes: bytes.length });
    const key = [...h.storage.objects.keys()].at(-1)!;
    expect(key).toMatch(new RegExp(`^${h.alice.userId}/[0-9a-f-]{36}/[\\w.-]+$`));
    expect(key).not.toContain('..');
  });

  it('checks the real content, type and size', async () => {
    const fake = uploadFile(h, h.alice, Buffer.from('<script>alert(1)</script>'.repeat(20)), { fileName: 'x.mp4', mimeType: 'video/mp4' });
    await expect(fake).rejects.toMatchObject({ code: 'content_mismatch' });
    await expect(uploadFile(h, h.alice, jpeg(), { fileName: 'x.mp4', mimeType: 'video/mp4' })).rejects.toMatchObject({ code: 'content_mismatch' });
    await expect(h.alice.post('/media/uploads', { fileName: 'a.exe', mimeType: 'application/x-msdownload', sizeBytes: 5 })).rejects.toMatchObject({ code: 'unsupported_type' });
    await expect(h.alice.post('/media/uploads', { fileName: 'a.mp4', mimeType: 'video/mp4', sizeBytes: 6 * 1024 ** 3 })).rejects.toMatchObject({ code: 'too_large' });
  });

  it('shows usage and warns before deleting a file a scheduled post needs', async () => {
    const file = await uploadVideo(h, h.alice, 1024 * 1024);
    expect((await h.alice.get<MediaDto>(`/media/${file.id}`)).usedCount).toBe(0);
    const post = await makePost(h.alice, { mediaAssetId: file.id, targets: [ytTarget(yt.id, { title: 'Needs it', scheduledAt: at(h, 90 * HOUR) })] });
    expect(await h.alice.get<MediaDto>(`/media/${file.id}`)).toMatchObject({ usedCount: 1, activeCount: 1 });
    await expect(h.alice.del(`/media/${file.id}`)).rejects.toMatchObject({ code: 'media_in_use', details: { scheduled: 1 } });
    await h.alice.del(`/media/${file.id}?force=true`);
    // The post is kept as a draft, not lost and not left to fail.
    expect(await target(h.alice, post.targets[0]!.id)).toMatchObject({ status: 'draft', mediaAssetId: null });
    expect([...h.storage.objects.keys()].some((k) => k.includes(file.id))).toBe(false);
  });
});

describe('settings, templates and notifications', () => {
  it('uses Asia/Kolkata by default and saves changes', async () => {
    const me = await h.alice.get('/me');
    expect(me.settings.timezone).toBe('Asia/Kolkata');
    await h.alice.patch('/settings', { timezone: 'Europe/London', notificationPrefs: { post_processing: false } });
    expect((await h.alice.get('/me')).settings).toMatchObject({ timezone: 'Europe/London', notificationPrefs: { post_processing: false } });
    await expect(h.alice.patch('/settings', { timezone: 'Mars/Base' })).rejects.toMatchObject({ code: 'invalid_input' });
    await h.alice.patch('/me', { displayName: 'Alice' });
    expect((await h.alice.get('/me')).user.displayName).toBe('Alice');
  });

  it('stores templates and offers recent captions', async () => {
    const t = await h.alice.post('/templates', { name: 'Weekly', kind: 'hashtags', tags: ['a', 'b'] });
    expect((await h.alice.get('/templates')).map((x: { id: string }) => x.id)).toEqual([t.id]);
    expect(await h.bob.get('/templates')).toEqual([]);
    await expect(h.bob.del(`/templates/${t.id}`)).rejects.toMatchObject({ status: 404 });
    await h.alice.del(`/templates/${t.id}`);
    expect((await h.alice.get('/captions/recent')).length).toBeGreaterThan(0);
  });

  it('marks notifications as read', async () => {
    const before = await h.alice.get('/notifications');
    expect(before.unread).toBeGreaterThan(0);
    await h.alice.post('/notifications/read', { ids: [before.items[0].id] });
    await h.alice.post('/notifications/read', {});
    expect((await h.alice.get('/notifications')).unread).toBe(0);
  });
});
