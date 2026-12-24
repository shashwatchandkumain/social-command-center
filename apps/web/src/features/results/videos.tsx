import type { AccountDto, MetricKey, Platform, ResultsDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { CircleCheck, Eye, Heart, TrendingDown, TrendingUp, UserPlus, Users } from 'lucide-react';
import { DateTime } from 'luxon';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Skeleton, SkeletonRows } from '@/components/ui/misc.tsx';
import { cn } from '@/lib/cn.ts';
import { compact } from '@/lib/format.ts';
import { useResults, useTargets } from '@/lib/queries.ts';
import { ResultRow } from './parts.tsx';
import { signed } from './stats.ts';

type Sort = 'published_desc' | 'views_desc' | 'likes_desc' | 'followers_desc';

/** The simple view: a summary on top, then every post with its numbers. */
export function Videos({ accounts, account }: { accounts: AccountDto[]; account: AccountDto | undefined }) {
  const [days, setDays] = useState<'7' | '28'>('28');
  const [sort, setSort] = useState<Sort>('published_desc');
  const [limit, setLimit] = useState(12);
  const results = useResults(Number(days));
  const { data, error, refetch, isPlaceholderData } = useTargets({ status: ['published'], accountId: account ? [account.id] : [], sort, limit });
  const usual = new Map(results.data?.accounts.map((a) => [a.accountId, a.usualViews]));
  const connected = accounts.some((a) => a.status !== 'disconnected');

  return (
    <div className="space-y-4">
      {results.data ? (
        <Summary results={results.data} account={account} period={<Segmented label="Period" size="sm" value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '28', label: '28 days' }]} />} />
      ) : (
        !results.error && <Skeleton className="h-36 w-full rounded-xl" />
      )}
      <Card className="overflow-hidden">
        <CardHeader
          title="Your posts"
          hint="Open one for every detail"
          aside={
            <Segmented<Sort>
              label="Order"
              size="sm"
              value={sort}
              onChange={setSort}
              options={[
                { value: 'published_desc', label: 'Latest' },
                { value: 'views_desc', label: 'Views', title: 'Most views first' },
                { value: 'likes_desc', label: 'Likes', title: 'Most likes first' },
                { value: 'followers_desc', label: 'Followers', title: 'Most followers gained first' },
              ]}
            />
          }
        />
        {error && !data ? (
          <LoadError error={error} retry={() => void refetch()} />
        ) : !data ? (
          <SkeletonRows rows={6} />
        ) : data.items.length ? (
          <>
            <ul className={cn('divide-y border-t transition-opacity', isPlaceholderData && 'opacity-60')}>
              {data.items.map((t) => (
                <ResultRow key={t.id} target={t} usualViews={usual.get(t.accountId)} />
              ))}
            </ul>
            {data.total > data.items.length && (
              <div className="border-t p-3 text-center">
                <Button size="sm" onClick={() => setLimit((l) => Math.min(500, l + 24))}>
                  Show more
                </Button>
              </div>
            )}
          </>
        ) : (
          <Empty icon={<CircleCheck />} title={connected ? 'Nothing published yet' : 'No results yet'} action={!connected && <Button asChild variant="primary"><Link to="/accounts">Connect accounts</Link></Button>}>
            {connected ? 'Your posts appear here with their views, reach and likes.' : 'Connect your accounts, and your earlier posts and their numbers are collected for you.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}

function Summary({ results, account, period }: { results: ResultsDto; account: AccountDto | undefined; period: ReactNode }) {
  const mine = results.accounts.filter((a) => (account ? a.accountId === account.id : true));
  const total = (key: MetricKey, platform?: Platform) => add(mine.filter((a) => !platform || a.platform === platform).map((a) => a.now[key]));
  const platforms = (['youtube', 'instagram'] as const).filter((p) => mine.some((a) => a.platform === p && a.to));
  if (!platforms.length) return null;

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
  const [reach, impressions] = [total('reach'), total('impressions')];
  const upTo = platforms.map((p) => {
    const last = mine.filter((a) => a.platform === p && a.to).map((a) => a.to!).sort()[0]!;
    return `${PLATFORM_NAME[p]} up to ${DateTime.fromISO(last).toFormat('d LLL')}`;
  });
  const since = (key: 'followers' | 'impressions') => {
    const day = mine.map((a) => a.since[key]).filter((d) => d !== null).sort().at(-1);
    return day && DateTime.fromISO(day).toFormat('d LLL');
  };
  const starts = [since('followers') && `followers since ${since('followers')}`, since('impressions') && `impressions since ${since('impressions')}`].filter(Boolean);

  return (
    <Card className="overflow-hidden">
      <CardHeader title={`Last ${results.days} days`} hint={`${upTo.join(', ')}${starts.length ? `. Counting ${starts.join(' and ')}` : ''}`} aside={period} />
      <dl className="grid grid-cols-2 border-t lg:grid-cols-4">
        <Tile icon={<Eye />} label="Views" value={total('views')} change={change('views')} days={results.days}>
          {split('views')}
        </Tile>
        {/* The two platforms measure different things here, so they are never added together. */}
        {reach === null ? (
          <Tile icon={<Users />} label="Impressions" value={impressions} change={change('impressions')} days={results.days}>
            How often your thumbnails were shown
          </Tile>
        ) : (
          <Tile icon={<Users />} label="Reach" value={reach} change={change('reach')} days={results.days} title="Each day’s reach added up. Someone reached on two days counts twice.">
            {impressions === null ? 'Accounts reached, day by day' : <>Instagram only. YouTube impressions: {compact(impressions)}</>}
          </Tile>
        )}
        <Tile icon={<Heart />} label="Likes" value={total('likes')} change={change('likes')} days={results.days}>
          {split('likes')}
        </Tile>
        <Tile icon={<UserPlus />} label="New followers" value={total('followers')} show={signed} change={change('followers')} days={results.days}>
          {split('followers', signed)}
        </Tile>
      </dl>
    </Card>
  );
}
const add = (list: Array<number | null>): number | null => list.reduce<number | null>((sum, v) => (v === null ? sum : (sum ?? 0) + v), null);

function Tile(props: { icon: ReactNode; label: string; value: number | null; change: number | null; days: number; show?: (n: number) => string; title?: string; children?: ReactNode }) {
  const { value, change } = props;
  const up = change !== null && change >= 0;
  return (
    <div className="-mt-px -ml-px min-w-0 border-t border-l px-4 py-3.5" title={props.title}>
      <dt className="flex items-center gap-1.5 text-xs text-muted [&_svg]:size-3.5">
        {props.icon} {props.label}
      </dt>
      <dd>
        <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
          {value === null ? <span className="text-sm leading-8 text-faint">Not available</span> : <span className="text-2xl leading-8 font-semibold tracking-tight tnum">{(props.show ?? compact)(value)}</span>}
          {change !== null && Math.abs(change) >= 0.005 && (
            <span className={cn('inline-flex items-center gap-1 text-xs font-medium tnum', up ? 'text-good' : 'text-muted')} title={`Compared with the ${props.days} days before`}>
              {up ? <TrendingUp className="size-3.5" aria-label="Up" /> : <TrendingDown className="size-3.5" aria-label="Down" />} {Math.round(Math.abs(change) * 100)}%
            </span>
          )}
        </span>
        <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-faint tnum">{value !== null && props.children}</span>
      </dd>
    </div>
  );
}
