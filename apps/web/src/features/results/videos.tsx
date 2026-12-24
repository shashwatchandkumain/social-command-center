import type { AccountDto, MetricKey, ResultsDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { ChartNoAxesColumn } from 'lucide-react';
import { DateTime } from 'luxon';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { LineRow } from '@/components/charts/lines.tsx';
import { Legend } from '@/components/charts/parts.tsx';
import { accountColor, PLATFORM_COLOR } from '@/components/charts/theme.ts';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Skeleton, SkeletonRows } from '@/components/ui/misc.tsx';
import { PostList } from '@/features/posts/list.tsx';
import { cn } from '@/lib/cn.ts';
import { useAnalytics, useResults, useTargets } from '@/lib/queries.ts';
import { StatRow } from './parts.tsx';
import { METRIC_LABEL } from './stats.ts';
import { add, summaryStats } from './summary.tsx';

const Lines = lazy(() => import('@/components/charts/lines.tsx'));

type Sort = 'published_desc' | 'views_desc' | 'likes_desc' | 'followers_desc';

/** The simple view: a summary with a chart, then every post with its numbers. */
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
        <Summary results={results.data} accounts={accounts} account={account} period={<Segmented label="Period" size="sm" value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '28', label: '28 days' }]} />} />
      ) : (
        !results.error && <Skeleton className="h-[420px] w-full rounded-xl" />
      )}
      <Card className="overflow-hidden">
        <CardHeader
          title="Your posts"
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
            <PostList items={data.items} sorted={sort === 'published_desc' ? undefined : (sort.replace('_desc', '') as MetricKey)} usual={usual} className={cn('pb-1.5 transition-opacity', isPlaceholderData && 'opacity-60')} />
            {data.total > data.items.length && limit < 1000 && (
              <div className="p-3 pb-5 text-center">
                <Button size="sm" onClick={() => setLimit((l) => Math.min(1000, l + 24))}>
                  Show more
                </Button>
              </div>
            )}
          </>
        ) : (
          <Empty icon={<ChartNoAxesColumn />} title={connected ? 'Nothing published yet' : 'No results yet'} action={!connected && <Button asChild variant="primary"><Link to="/accounts">Connect accounts</Link></Button>}>
            {connected ? 'Your posts appear here with their views, reach and likes.' : 'Connect your accounts, and your earlier posts and their numbers are collected for you.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}

function Summary({ results, accounts, account, period }: { results: ResultsDto; accounts: AccountDto[]; account: AccountDto | undefined; period: ReactNode }) {
  const [picked, setPicked] = useState<MetricKey>('views');
  const mine = results.accounts.filter((a) => (account ? a.accountId === account.id : true));
  const platforms = (['youtube', 'instagram'] as const).filter((p) => mine.some((a) => a.platform === p && a.to));
  if (!platforms.length) return null;

  const items = summaryStats(results, account?.id);
  const shown = items.some((i) => i.key === picked) ? picked : 'views';
  const upTo = platforms.map((p) => {
    const last = mine.filter((a) => a.platform === p && a.to).map((a) => a.to!).sort()[0]!;
    return `${PLATFORM_NAME[p]} up to ${DateTime.fromISO(last).toFormat('d LLL')}`;
  });
  const since = (key: 'followers' | 'impressions') => {
    const day = mine.map((a) => a.since[key]).filter((d) => d !== null).sort().at(-1);
    return day && DateTime.fromISO(day).toFormat('d LLL');
  };
  const starts = [since('followers') && `followers since ${since('followers')}`, since('impressions') && `impressions since ${since('impressions')}`].filter(Boolean);
  const [from, to] = [mine.flatMap((a) => a.from ?? []).sort()[0]!, mine.flatMap((a) => a.to ?? []).sort().at(-1)!];

  return (
    <Card className="overflow-hidden">
      <CardHeader title={`Last ${results.days} days`} hint={`${upTo.join(', ')}${starts.length ? `. Counting ${starts.join(' and ')}` : ''}`} aside={period} />
      <StatRow className="px-1.5" items={items} days={results.days} picked={shown} onPick={setPicked} />
      <DayChart from={from} to={to} metric={shown} accounts={account ? [account] : accounts} single={account !== undefined} />
    </Card>
  );
}

/** One line per platform, or one for the chosen account. A day without a report is a gap, never a zero. */
function DayChart({ from, to, metric, accounts, single }: { from: string; to: string; metric: MetricKey; accounts: AccountDto[]; single: boolean }) {
  const { data } = useAnalytics({ from, to, accountId: single ? accounts[0]!.id : undefined });
  const lines = single
    ? [{ key: 'only', label: METRIC_LABEL[metric], color: accountColor(accounts[0]!), ids: [accounts[0]!.id] }]
    : (['youtube', 'instagram'] as const)
        .map((p) => ({ key: p, label: PLATFORM_NAME[p], color: PLATFORM_COLOR[p], ids: accounts.filter((a) => a.platform === p).map((a) => a.id) }))
        .filter((l) => data?.daily.some((d) => l.ids.includes(d.accountId) && d.metrics[metric] !== null));
  const rows = [];
  if (data)
    for (let d = DateTime.fromISO(from).setLocale('en-IN'); d <= DateTime.fromISO(to); d = d.plus({ days: 1 })) {
      const day = data.daily.filter((x) => x.date === d.toISODate());
      rows.push({ label: d.toFormat('d LLL'), title: d.toFormat('ccc, d LLL yyyy'), ...Object.fromEntries(lines.map((l) => [l.key, add(day.filter((x) => l.ids.includes(x.accountId)).map((x) => x.metrics[metric]))])) });
    }
  const blank = <Skeleton className="mx-5 my-4 h-[220px] max-sm:mx-4" />;
  if (!data) return blank;
  return (
    <div className="px-3 pt-4 pb-2 max-sm:px-1" role="img" aria-label={`${METRIC_LABEL[metric]} per day`}>
      {lines.length > 1 && <Legend series={lines} />}
      {lines.length ? (
        <Suspense fallback={blank}>
          <Lines data={rows as LineRow[]} series={lines} height={250} />
        </Suspense>
      ) : (
        <p className="grid h-[250px] place-items-center text-[13px] text-muted">No daily numbers for this yet.</p>
      )}
    </div>
  );
}
