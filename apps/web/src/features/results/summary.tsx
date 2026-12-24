import type { MetricKey, Platform, ResultsDto } from '@scc/shared';
import { PlatformIcon } from '@/components/platform.tsx';
import { compact } from '@/lib/format.ts';
import type { StatTab } from './parts.tsx';
import { signed } from './stats.ts';

/** Adds up what is known. Nothing known stays unknown, never zero. */
export const add = (list: Array<number | null>): number | null => list.reduce<number | null>((sum, v) => (v === null ? sum : (sum ?? 0) + v), null);

/** The four headline numbers of one account, or of all of them together. */
export function summaryStats(results: ResultsDto, accountId?: string): StatTab[] {
  const mine = results.accounts.filter((a) => !accountId || a.accountId === accountId);
  const platforms = (['youtube', 'instagram'] as const).filter((p) => mine.some((a) => a.platform === p && a.to));
  const total = (key: MetricKey, platform?: Platform) => add(mine.filter((a) => !platform || a.platform === platform).map((a) => a.now[key]));

  /** Compared only when every account that counts now also has the earlier period on record. */
  const change = (key: MetricKey): number | null => {
    const counted = mine.filter((a) => a.now[key] !== null);
    if (!counted.length || counted.some((a) => a.before?.[key] == null)) return null;
    const before = add(counted.map((a) => a.before![key]))!;
    return before > 0 ? add(counted.map((a) => a.now[key]))! / before - 1 : null;
  };
  const split = (key: MetricKey, show: (n: number) => string = compact) =>
    platforms.length > 1 &&
    platforms.map((p) => {
      const v = total(key, p);
      return v === null ? null : (
        <span key={p} className="inline-flex items-center gap-1">
          <PlatformIcon platform={p} className="size-3.5" /> {show(v)}
        </span>
      );
    });
  const item = (key: MetricKey, label: string, show: (n: number) => string = compact): StatTab => {
    const v = total(key);
    return { key, label, value: v === null ? null : show(v), change: change(key), note: split(key, show) };
  };
  const [reach, impressions] = [total('reach'), total('impressions')];
  return [
    item('views', 'Views'),
    // The two platforms measure different things here, so they are never added together.
    reach === null
      ? { ...item('impressions', 'Impressions'), note: 'How often your thumbnails were shown' }
      : { ...item('reach', 'Reach'), note: impressions === null ? 'Accounts reached, day by day' : <>Instagram only. YouTube impressions: {compact(impressions)}</>, title: 'Each day’s reach added up. Someone reached on two days counts twice.' },
    item('likes', 'Likes'),
    item('followers', 'New followers', signed),
  ];
}
