import { describe, expect, it } from 'vitest';
import { rangeOf, step, viewFrom } from '../src/features/calendar/range.ts';

const IST = 'Asia/Kolkata';

describe('calendar range', () => {
  it('shows whole weeks around a month, from the first day the person chose', () => {
    const monday = rangeOf('month', '2026-12-25', 1, IST);
    expect([monday.days[0], monday.days.at(-1), monday.days.length]).toEqual(['2026-11-30', '2027-01-03', 35]);
    expect(monday.title).toBe('December 2026');
    const sunday = rangeOf('month', '2026-12-25', 0, IST);
    expect([sunday.days[0], sunday.days.at(-1)]).toEqual(['2026-11-29', '2027-01-02']);
  });
  it('fits a month of exactly four weeks and one of six', () => {
    expect(rangeOf('month', '2027-02-10', 1, IST).days).toHaveLength(28);
    expect(rangeOf('month', '2026-08-10', 1, IST).days).toHaveLength(42);
  });
  it('starts and ends at midnight in the chosen timezone', () => {
    const week = rangeOf('week', '2026-12-25', 1, IST);
    expect([week.from, week.to]).toEqual(['2026-12-20T18:30:00.000Z', '2026-12-27T18:30:00.000Z']);
    expect(week.title).toBe('21 – 27 Dec 2026');
  });
  it('counts days, not hours, when the clocks change', () => {
    expect(rangeOf('month', '2026-03-10', 0, 'America/New_York').days).toHaveLength(35);
    expect(new Set(rangeOf('month', '2026-11-10', 1, 'America/New_York').days).size).toBe(42);
  });
  it('steps through months without skipping a short one', () => {
    expect(step('month', '2027-01-31', 1, IST)).toBe('2027-02-01');
    expect(step('week', '2026-12-25', -1, IST)).toBe('2026-12-18');
  });
  it('opens old links', () => {
    expect([viewFrom('agenda'), viewFrom('day'), viewFrom('week'), viewFrom('x'), viewFrom(null)]).toEqual(['list', 'list', 'week', null, null]);
  });
});
