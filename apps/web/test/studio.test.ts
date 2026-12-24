import type { AccountDto, MediaDto, PostDto, TargetDto, UserSettings } from '@scc/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft, fingerprint, issuesFor, newStudio, studioFrom, timeFor, toTargets } from '../src/features/compose/state.ts';
import { defaultWhen } from '../src/features/plan/state.ts';

const settings = {
  timezone: 'Asia/Kolkata',
  defaultTime: '18:00',
  youtubeDefaults: { categoryId: '22', privacyStatus: 'public', madeForKids: false, notifySubscribers: true, containsSyntheticMedia: false },
} as UserSettings;
const account = (id: string, platform: 'youtube' | 'instagram', over: Partial<AccountDto> = {}) => ({ id, platform, slot: 1, label: id, status: 'connected', statusReason: null, ...over }) as AccountDto;
const accounts = [account('yt1', 'youtube'), account('yt2', 'youtube'), account('ig1', 'instagram')];
const video = { id: 'm1', kind: 'video', mimeType: 'video/mp4', sizeBytes: 5_000_000, durationSeconds: 30, width: 1080, height: 1920, status: 'ready' } as MediaDto;
const studio = (query = 'accounts=yt1,ig1') => newStudio(settings, accounts, new URLSearchParams(query), video);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime('2026-12-24T06:00:00Z'); // 11:30 am in India
});
afterEach(() => void vi.useRealTimers());

describe('choosing a time', () => {
  it('suggests the usual time today, or tomorrow once it is over', () => {
    expect(defaultWhen(settings)).toEqual({ date: '2026-12-24', time: '18:00' });
    vi.setSystemTime('2026-12-24T12:20:00Z'); // 5:50 pm: too late to upload first
    expect(defaultWhen(settings)).toEqual({ date: '2026-12-25', time: '18:00' });
  });
  it('keeps the day that was clicked in the calendar', () => {
    expect(studio('date=2027-01-02').when).toEqual({ date: '2027-01-02', time: '18:00' });
    expect(studio('date=2027-01-02&time=09:30').when.time).toBe('09:30');
    vi.setSystemTime('2026-12-24T14:10:00Z'); // 7:40 pm: today's usual time is over
    expect(studio('date=2026-12-24').when).toEqual({ date: '2026-12-24', time: '21:00' });
  });
  it('turns local time into UTC, with a different time for one account when asked', () => {
    const s = studio('accounts=yt1,ig1&date=2026-12-25&time=18:00');
    s.drafts.ig1 = { ...s.drafts.ig1!, ownTime: { date: '2026-12-25', time: '21:30' } };
    expect(timeFor(s, 'yt1', 'Asia/Kolkata')).toBe('2026-12-25T12:30:00Z');
    expect(timeFor(s, 'ig1', 'Asia/Kolkata')).toBe('2026-12-25T16:00:00Z');
  });
});

describe('what gets sent', () => {
  it('keeps text separate for every account and leaves out accounts that are not chosen', () => {
    const s = studio();
    s.drafts.yt1 = { ...s.drafts.yt1!, title: ' My video ', caption: 'Description', tags: ['mumbai'] };
    s.drafts.ig1 = { ...s.drafts.ig1!, caption: 'Caption', hashtags: ['reels'] };
    s.drafts.yt2 = { ...s.drafts.yt2!, title: 'Never sent' };
    const [yt, ig] = toTargets(s, accounts, 'Asia/Kolkata');
    expect(toTargets(s, accounts, 'Asia/Kolkata')).toHaveLength(2);
    expect(yt).toMatchObject({ accountId: 'yt1', title: 'My video', caption: 'Description', metadata: { tags: ['mumbai'], privacyStatus: 'public' } });
    expect(ig).toMatchObject({ accountId: 'ig1', caption: 'Caption', metadata: { mediaType: 'REELS', hashtags: ['reels'] } });
    expect(ig!.metadata).not.toHaveProperty('tags');
  });
  it('sends no time when publishing now, and no cover for a Story', () => {
    const s = { ...studio(), action: 'publish_now' as const };
    s.drafts.ig1 = { ...s.drafts.ig1!, mediaType: 'STORIES', cover: { ...video, id: 'c1', kind: 'image' } as MediaDto };
    expect(toTargets(s, accounts, 'Asia/Kolkata').map((t) => [t.scheduledAt, t.coverAssetId])).toEqual([[null, null], [null, null]]);
  });
});

describe('problems shown before scheduling', () => {
  const messages = (s: ReturnType<typeof studio>, a: AccountDto) => issuesFor(s, a, 'Asia/Kolkata').filter((i) => i.severity === 'error').map((i) => i.field);
  it('asks for a YouTube title and refuses a time that has passed', () => {
    expect(messages(studio('accounts=yt1&date=2026-12-23&time=10:00'), accounts[0]!)).toEqual(expect.arrayContaining(['time', 'title']));
    const s = studio('accounts=yt1');
    s.drafts.yt1 = { ...s.drafts.yt1!, title: 'Fine' };
    expect(messages(s, accounts[0]!)).toEqual([]);
  });
  it('blocks automatic publishing to a disconnected account, but allows a reminder', () => {
    const off = account('ig1', 'instagram', { status: 'disconnected' });
    const s = studio('accounts=ig1');
    expect(messages(s, off)).toContain('account');
    expect(emptyDraft(settings, off, video).publishMethod).toBe('manual');
    s.drafts.ig1 = { ...s.drafts.ig1!, publishMethod: 'manual' };
    expect(messages(s, off)).toEqual([]);
  });
});

describe('editing', () => {
  const target = (id: string, accountId: string, over: Partial<TargetDto>) =>
    ({ id, accountId, platform: 'youtube', status: 'scheduled', title: id, caption: '', metadata: { tags: [] }, cover: null, publishMethod: 'auto', platformPostId: null, scheduledAt: '2026-12-26T12:30:00.000Z', ...over }) as TargetDto;
  it('loads every account back as it was, without the ones that are already live', () => {
    const post = { id: 'p', media: video, targets: [target('a', 'yt1', {}), target('b', 'ig1', { platform: 'instagram', caption: 'Hi', scheduledAt: '2026-12-26T15:00:00.000Z' }), target('c', 'yt2', { status: 'published' })] } as PostDto;
    const s = studioFrom(post, settings, accounts);
    expect(s.selected).toEqual(['yt1', 'ig1']);
    expect(s.when).toEqual({ date: '2026-12-26', time: '18:00' });
    expect(s.drafts.yt1).toMatchObject({ title: 'a', ownTime: null });
    expect(s.drafts.ig1).toMatchObject({ caption: 'Hi', ownTime: { date: '2026-12-26', time: '20:30' } });
  });
  it('notices edits, but not a refreshed file link', () => {
    const s = studio();
    const before = fingerprint(s);
    expect(fingerprint({ ...s, media: { ...video, url: 'https://signed.example/again' } as MediaDto })).toBe(before);
    s.drafts.yt1 = { ...s.drafts.yt1!, title: 'Changed' };
    expect(fingerprint(s)).not.toBe(before);
  });
});
