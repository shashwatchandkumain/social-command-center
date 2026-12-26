import type { AccountDto, IdeaDto, PostDto, TargetDto, UserSettings } from '@scc/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPast, planFrom, timeOn, toPost, type PlanForm } from '../src/features/plan/state.ts';

const ZONE = 'Asia/Kolkata';
const settings = { timezone: ZONE, defaultTime: '18:00' } as UserSettings;
const accounts = [{ id: 'yt', platform: 'youtube' }, { id: 'ig', platform: 'instagram' }] as AccountDto[];
const form = (over: Partial<PlanForm> = {}): PlanForm => ({ title: ' Goa vlog ', notes: 'Beach first ', videoId: null, accounts: ['yt', 'ig'], when: { date: '2026-12-26', time: '18:00' }, own: null, ...over });
const t = (accountId: string, over: Partial<TargetDto> = {}) =>
  ({ id: accountId, accountId, title: 'Goa vlog', caption: 'Beach first', metadata: { tags: ['goa'] }, coverAssetId: null, publishMethod: 'manual', status: 'scheduled', scheduledAt: '2026-12-26T12:30:00.000Z', platformPostId: null, ...over }) as TargetDto;
const post = (...targets: TargetDto[]) => ({ id: 'p', media: null, targets }) as unknown as PostDto;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime('2026-12-24T06:00:00Z'); // 11:30 am in India
});
afterEach(() => void vi.useRealTimers());

describe('planning a post', () => {
  it('sends one plan per account, in UTC, to be posted by hand', () => {
    const body = toPost(form(), accounts, null, ZONE);
    expect(body).toMatchObject({ action: 'schedule', title: 'Goa vlog', mediaAssetId: null });
    expect(body.targets).toHaveLength(2);
    expect(body.targets[1]).toMatchObject({ accountId: 'ig', title: 'Goa vlog', caption: 'Beach first', publishMethod: 'manual', scheduledAt: '2026-12-26T12:30:00Z' });
  });

  it('can give each account its own time', () => {
    const own = { yt: { date: '2026-12-26', time: '18:00' }, ig: { date: '2026-12-27', time: '09:15' } };
    expect(toPost(form({ own }), accounts, null, ZONE).targets.map((x) => x.scheduledAt)).toEqual(['2026-12-26T12:30:00Z', '2026-12-27T03:45:00Z']);
  });

  it('opens a saved plan again without losing anything', () => {
    const saved = post(t('yt'), t('ig', { scheduledAt: '2026-12-27T03:45:00.000Z' }));
    const again = planFrom(saved, ZONE)!;
    expect(again).toMatchObject({ title: 'Goa vlog', notes: 'Beach first', accounts: ['yt', 'ig'], own: { ig: { date: '2026-12-27', time: '09:15' } } });
    expect(toPost(again, accounts, saved, ZONE).targets[0]).toMatchObject({ metadata: { tags: ['goa'] }, scheduledAt: '2026-12-26T12:30:00Z' });
    expect(planFrom(post(t('yt'), t('ig')), ZONE)!.own).toBeNull();
  });

  it('leaves posts it cannot show to the larger form', () => {
    expect(planFrom(post(t('yt', { publishMethod: 'auto' })), ZONE)).toBeNull();
    expect(planFrom(post(t('yt'), t('ig', { caption: 'Other words' })), ZONE)).toBeNull();
    expect(planFrom({ ...post(t('yt')), media: { id: 'm' } } as PostDto, ZONE)).toBeNull();
    // What is already out, or waiting on YouTube, is not part of the form.
    expect(planFrom(post(t('yt', { status: 'published' }), t('ig')), ZONE)!.accounts).toEqual(['ig']);
    expect(planFrom(post(t('yt', { platformPostId: 'v' }), t('ig')), ZONE)!.accounts).toEqual(['ig']);
  });

  it('gives each platform the texts of the video, and keeps them if the list is not there', () => {
    const video = { id: 'v', title: 'Bus Driver', notes: 'n', details: { youtubeTitle: 'I lost his bus', description: 'About the bus', caption: 'Would you ride?' } } as unknown as IdeaDto;
    const body = toPost(form({ videoId: 'v' }), accounts, null, ZONE, video);
    expect(body).toMatchObject({ title: 'I lost his bus', videoId: 'v', targets: [{ caption: 'About the bus' }, { title: 'I lost his bus', caption: 'Would you ride?' }] });
    const saved = { ...post(t('yt', { caption: 'About the bus' }), t('ig', { caption: 'Would you ride?' })), videoId: 'v' } as PostDto;
    const again = planFrom(saved, ZONE)!;
    expect(again.videoId).toBe('v');
    expect(toPost(again, accounts, saved, ZONE).targets.map((x) => x.caption)).toEqual(['About the bus', 'Would you ride?']);
  });

  it('refuses the past, except for the time an overdue plan already has', () => {
    const late = form({ when: { date: '2026-12-23', time: '18:00' } });
    expect(isPast(late, 'yt', ZONE, null)).toBe(true);
    expect(isPast(late, 'yt', ZONE, post(t('yt', { scheduledAt: '2026-12-23T12:30:00.000Z' })))).toBe(false);
    expect(isPast(form(), 'yt', ZONE, null)).toBe(false);
  });

  it('suggests a time that is still ahead on the chosen day', () => {
    expect(timeOn('2026-12-24', settings)).toBe('18:00');
    vi.setSystemTime('2026-12-24T14:10:00Z'); // 7:40 pm
    expect(timeOn('2026-12-24', settings)).toBe('21:00');
  });
});
