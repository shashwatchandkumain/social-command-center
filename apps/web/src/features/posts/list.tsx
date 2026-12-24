import type { MetricKey, TargetDto } from '@scc/shared';
import type { ReactNode } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { MiniStats, VerdictBadge } from '@/features/results/parts.tsx';
import { stat, verdict } from '@/features/results/stats.ts';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { PostMenu, useMarkPosted, useRetry } from './actions.tsx';
import { useOpenPost } from './sheet-link.ts';
import { can, momentOf, StatusBadge } from './status.tsx';
import { PostThumb } from './thumb.tsx';

const COLUMNS: Array<{ key: MetricKey; label: string }> = [
  { key: 'views', label: 'Views' },
  { key: 'reach', label: 'Reach' },
  { key: 'likes', label: 'Likes' },
  { key: 'comments', label: 'Comments' },
  { key: 'followers', label: 'Followers' },
];
const GRID = 'lg:grid lg:grid-cols-[minmax(0,1fr)_repeat(5,82px)_44px] lg:items-center';

interface Options {
  /** The column the list is ordered by. */
  sorted?: MetricKey;
  showAccount?: boolean;
  /** Replaces the date, where a heading already gives the day. */
  when?: (t: TargetDto) => ReactNode;
  /** What each account usually gets, to point out the posts that did better. */
  usual?: Map<string, number | null>;
}

/** Posts as lines: the picture and the words on the left, the numbers in columns on the right. */
export function PostList({ items, head = true, className, ...options }: { items: TargetDto[]; head?: boolean; className?: string } & Options) {
  return (
    <div className={className}>
      {head && items.some((t) => t.status === 'published') && <ListHead sorted={options.sorted} />}
      <ul>
        {items.map((t) => (
          <PostItem key={t.id} target={t} {...options} />
        ))}
      </ul>
    </div>
  );
}

export const ListHead = ({ sorted }: { sorted?: MetricKey }) => (
  <div aria-hidden className={cn(GRID, 'hidden h-9 px-5 text-xs text-faint')}>
    <span>Post</span>
    {COLUMNS.map((c) => (
      <span key={c.key} className={cn('text-right', sorted === c.key && 'font-medium text-text')}>
        {c.label}
      </span>
    ))}
  </div>
);

function PostItem({ target: t, sorted, showAccount = true, when, usual }: { target: TargetDto } & Options) {
  const open = useOpenPost();
  const dates = useDates();
  const at = momentOf(t);
  const out = t.status === 'published';
  const better = verdict(t, usual?.get(t.accountId));
  return (
    <li className={cn(GRID, 'relative flex items-center px-5 py-2.5 transition-colors hover:bg-hover max-sm:px-4')}>
      <div className="flex min-w-0 flex-1 items-center gap-4 max-sm:gap-3">
        <PostThumb target={t} showPlatform={false} />
        <div className="min-w-0 flex-1">
          <button className="line-clamp-2 text-left text-sm leading-snug font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
            {t.title}
          </button>
          <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-faint">
            {!out && <StatusBadge target={t} />}
            <span className="whitespace-nowrap">{when?.(t) ?? (at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time set')}</span>
            {showAccount && (
              <span className="flex min-w-0 items-center gap-1.5">
                <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3.5" />
                <span className="truncate">{t.accountLabel}</span>
              </span>
            )}
            {better?.tone === 'up' && <VerdictBadge verdict={better} />}
          </p>
          {t.status === 'failed' && t.errorMessage && <p className="mt-1 line-clamp-2 text-xs text-bad">{t.errorMessage}</p>}
          <MiniStats target={t} className="mt-1.5 lg:hidden" />
        </div>
      </div>
      {out ? COLUMNS.map((c) => <Cell key={c.key} target={t} metric={c.key} label={c.label} strong={c.key === (sorted ?? 'views')} />) : <Todo target={t} />}
      <PostMenu target={t} className="relative z-10 justify-self-end max-lg:-mr-2 max-lg:ml-1" />
    </li>
  );
}

function Cell({ target: t, metric, label, strong }: { target: TargetDto; metric: MetricKey; label: string; strong: boolean }) {
  // The platforms count different things here, so YouTube's number says what it is.
  const shown = metric === 'reach' && t.platform === 'youtube';
  const s = stat(t, shown ? 'impressions' : metric);
  return (
    <span className={cn('relative text-right text-sm tnum max-lg:hidden', strong ? 'font-semibold' : 'text-muted')} title={s.text === null ? s.why : undefined}>
      <span className="sr-only">{shown ? 'Impressions' : label}: </span>
      {s.text ?? <span className="font-normal text-faint">–</span>}
      {shown && s.text !== null && <span className="block text-2xs font-normal text-faint">impressions</span>}
    </span>
  );
}

/** What a post that is not out yet needs, where the others show their numbers. */
function Todo({ target: t }: { target: TargetDto }) {
  const retry = useRetry();
  const mark = useMarkPosted();
  return (
    <span className="relative z-10 ml-3 flex justify-end empty:hidden lg:col-span-5 lg:empty:block">
      {can.retry(t) && (
        <Button size="xs" loading={retry.isPending} onClick={() => retry.mutate(t)}>
          Retry
        </Button>
      )}
      {t.awaitingManualPost && (
        <Button size="xs" loading={mark.isPending} onClick={() => mark.mutate({ target: t })}>
          Posted
        </Button>
      )}
    </span>
  );
}
