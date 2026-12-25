import { describe, expect, it } from 'vitest';
import { goodTimes, type TimingDto } from '../src/index.ts';

const flat = [0, 0, 0, 0, 0, 0, 0];
const hour = (h: number, effect: number, posts = 8) => ({ hour: h, minute: 30, posts, effect });
const zone = 'Asia/Kolkata';
const now = new Date('2026-12-25T07:30:00Z'); // Friday, 1:00 pm in India.

describe('times to suggest', () => {
  const evening: TimingDto = { hours: [hour(9, 0), hour(19, 0.5)], weekdays: [0, 0, 0, 0, 0, 0.3, 0] };
  it('offers the hour that does better, on its best day first', () => {
    expect(goodTimes([evening], { now, zone })).toEqual([
      { at: '2026-12-26T14:00:00.000Z', lift: Math.exp(0.8) },
      { at: '2026-12-25T14:00:00.000Z', lift: Math.exp(0.5) },
      { at: '2026-12-27T14:00:00.000Z', lift: Math.exp(0.5) },
    ]);
  });
  it('skips what is over or already has a post', () => {
    const late = new Date('2026-12-25T13:50:00Z');
    expect(goodTimes([evening], { now: late, zone, taken: ['2026-12-26T13:00:00Z'], count: 1 })).toEqual([{ at: '2026-12-27T14:00:00.000Z', lift: Math.exp(0.5) }]);
  });
  it('falls back to the usual hour without claiming anything about it', () => {
    expect(goodTimes([{ hours: [hour(9, 0, 3), hour(19, 0.05, 12)], weekdays: flat }], { now, zone, count: 2 })).toEqual([
      { at: '2026-12-25T14:00:00.000Z', lift: null },
      { at: '2026-12-26T14:00:00.000Z', lift: null },
    ]);
  });
  it('has to suit every chosen account', () => {
    expect(goodTimes([evening, null], { now, zone })).toEqual([]);
    expect(goodTimes([evening, { hours: [hour(9, 0)], weekdays: flat }], { now, zone, count: 1 })[0]).toMatchObject({ at: '2026-12-26T04:00:00.000Z', lift: Math.exp(0.15) });
    expect(goodTimes([], { now, zone })).toEqual([]);
  });
});
