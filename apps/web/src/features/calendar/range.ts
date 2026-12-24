import { DateTime } from 'luxon';

export const VIEWS = ['month', 'week', 'list'] as const;
export type View = (typeof VIEWS)[number];

/** Older links and bookmarks still name views that have been replaced. */
export const viewFrom = (v: string | null): View | null => (v === 'day' || v === 'agenda' ? 'list' : (VIEWS.find((x) => x === v) ?? null));

const LIST_DAYS = 14;
const day = (key: string, zone: string) => DateTime.fromISO(key, { zone }).setLocale('en-IN');
const weekStart = (d: DateTime, startsOn: number) => d.minus({ days: startsOn === 1 ? d.weekday - 1 : d.weekday % 7 });

export interface Range {
  /** Calendar days shown, as `yyyy-MM-dd` in the person's own timezone. */
  days: string[];
  from: string;
  /** The moment the last day ends. */
  to: string;
  title: string;
}

export function rangeOf(view: View, date: string, startsOn: number, zone: string): Range {
  const at = day(date, zone);
  let first: DateTime = at;
  let count = LIST_DAYS;
  if (view === 'week') {
    first = weekStart(at, startsOn);
    count = 7;
  } else if (view === 'month') {
    first = weekStart(at.startOf('month'), startsOn);
    const lastWeek = weekStart(at.endOf('month').startOf('day'), startsOn);
    count = Math.round(lastWeek.diff(first, 'days').days) + 7;
  }
  const end = first.plus({ days: count });
  const last = end.minus({ days: 1 });
  const from = first.toFormat(first.year !== last.year ? 'd LLL yyyy' : first.month !== last.month ? 'd LLL' : 'd');
  return {
    days: Array.from({ length: count }, (_, i) => first.plus({ days: i }).toFormat('yyyy-MM-dd')),
    from: first.toUTC().toISO()!,
    to: end.toUTC().toISO()!,
    title: view === 'month' ? at.toFormat('LLLL yyyy') : `${from} – ${last.toFormat('d LLL yyyy')}`,
  };
}

export function step(view: View, date: string, by: 1 | -1, zone: string): string {
  const at = day(date, zone);
  const next = view === 'month' ? at.startOf('month').plus({ months: by }) : at.plus({ days: by * (view === 'week' ? 7 : LIST_DAYS) });
  return next.toFormat('yyyy-MM-dd');
}
