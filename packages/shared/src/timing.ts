import { DateTime } from 'luxon';
import type { TimingDto } from './dto.ts';

export interface GoodTime {
  at: string;
  /** How many times the views posts at other times get, on the careful side. Null when it is only the user's habit. */
  lift: number | null;
}

/**
 * Moments of the coming week for these accounts together, one per day at most, best first. While their own
 * posts show no time that does better, it is simply the hour they are usually posted at.
 */
export function goodTimes(timings: Array<TimingDto | null>, options: { now: Date; zone: string; taken?: string[]; count?: number }): GoodTime[] {
  const known = timings.filter((t) => t !== null);
  if (!known.length || known.length < timings.length) return [];
  const { now, zone, taken = [], count = 3 } = options;
  const start = DateTime.fromJSDate(now, { zone }).startOf('day');
  const soonest = now.getTime() + 20 * 60_000;
  const busy = taken.map((t) => Date.parse(t));
  const hours = known[0]!.hours.flatMap((h) => {
    const same = known.map((t) => t.hours.find((x) => x.hour === h.hour));
    return same.every((x) => x !== undefined) ? [{ ...h, same }] : [];
  });
  const free = (day: DateTime, h: (typeof hours)[number]) => {
    const at = day.set({ hour: h.hour, minute: h.minute }).toMillis();
    return at >= soonest && !busy.some((b) => Math.abs(b - at) < 2 * 3_600_000) ? new Date(at).toISOString() : null;
  };
  const days = Array.from({ length: 7 }, (_, d) => start.plus({ days: d }));

  const better: Array<{ at: string; lift: number }> = [];
  for (const day of days) {
    const options = hours.flatMap((h) => {
      const at = free(day, h);
      const lift = Math.exp(h.same.reduce((sum, x, i) => sum + x!.effect + known[i]!.weekdays[day.weekday - 1]!, 0) / known.length);
      return at && lift >= 1.15 ? [{ at, lift }] : [];
    });
    const best = options.sort((a, b) => b.lift - a.lift)[0];
    if (best) better.push(best);
  }
  if (better.length) return better.sort((a, b) => b.lift - a.lift).slice(0, count);

  const habit = hours.toSorted((a, b) => Math.min(...b.same.map((x) => x!.posts)) - Math.min(...a.same.map((x) => x!.posts)))[0];
  return habit ? days.flatMap((day) => free(day, habit) ?? []).slice(0, count).map((at) => ({ at, lift: null })) : [];
}
