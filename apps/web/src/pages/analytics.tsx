import type { AccountDto, AnalyticsDto, MetricKey, Platform } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { ChartNoAxesColumn, RefreshCw } from 'lucide-react';
import { DateTime } from 'luxon';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChartCard } from '@/components/charts/parts.tsx';
import { accountColor } from '@/components/charts/theme.ts';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Input, Segmented, Select } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { PostThumb } from '@/features/posts/thumb.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { ago, compact, useDates } from '@/lib/format.ts';
import { queryClient, useAccounts, useAction, useAnalytics } from '@/lib/queries.ts';

const Lines = lazy(() => import('@/components/charts/lines.tsx'));

const METRIC: Record<MetricKey, string> = {
  views: 'Views',
  likes: 'Likes',
  comments: 'Comments',
  subscribersGained: 'Subscribers gained',
  reach: 'Accounts reached',
  interactions: 'Interactions',
  shares: 'Shares',
  saves: 'Saves',
};
const SHOWN: Record<Platform, MetricKey[]> = { youtube: ['views', 'likes', 'comments', 'subscribersGained'], instagram: ['views', 'reach', 'likes', 'comments', 'interactions'] };
type Range = '7' | '28' | '90' | 'custom';

/** An unavailable number is said to be unavailable. It is never drawn as zero. */
const Num = ({ v, full }: { v: number | null; full?: boolean }) => (v === null ? <span className="text-xs font-normal text-faint">Not available</span> : <>{full ? v.toLocaleString('en-IN') : compact(v)}</>);

export default function Analytics() {
  const dates = useDates();
  const [params, setParams] = useSearchParams();
  const account = params.get('account') ?? 'all';
  const [range, setRange] = useState<Range>('28');
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const today = dates.today();
  const back = (days: number) => DateTime.fromISO(today).minus({ days }).toISODate()!;
  const period = range === 'custom' && custom ? custom : { from: back(Number(range === 'custom' ? 28 : range) - 1), to: today };
  const { data: accounts } = useAccounts();
  const { data, error, refetch, isPlaceholderData } = useAnalytics({ ...period, accountId: account === 'all' ? undefined : account });
  const sync = useAction(
    async () => {
      const connected = (accounts ?? []).filter((a) => a.status === 'connected' && (account === 'all' || a.id === account));
      await Promise.all(connected.map((a) => api.post(`/accounts/${a.id}/sync`)));
      return connected.length;
    },
    {
      success: (n) => (n ? 'Fetching the latest numbers. This takes a minute.' : 'Connect an account first.'),
      onSuccess: () => setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['analytics'] }), 15_000),
    },
  );
  const last = data?.accounts.map((a) => a.lastSyncedAt).filter((v): v is string => v !== null).sort().at(-1);
  const anyConnected = accounts?.some((a) => a.status !== 'disconnected');
  const hasData = data && (data.daily.length > 0 || data.topPosts.length > 0);

  return (
    <>
      <PageHeader
        title="Analytics"
        sub={last ? `From YouTube and Instagram, updated ${ago(last)}` : 'Numbers come directly from YouTube and Instagram.'}
        actions={
          <Button onClick={() => sync.mutate(undefined)} loading={sync.isPending} disabled={!anyConnected}>
            <RefreshCw /> Refresh
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<Range>
          label="Period"
          size="sm"
          value={range}
          onChange={(v) => {
            if (v === 'custom') setCustom(period);
            setRange(v);
          }}
          options={[
            { value: '7', label: '7 days' },
            { value: '28', label: '28 days' },
            { value: '90', label: '90 days' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        {range === 'custom' && custom && (
          <div className="flex items-center gap-1.5">
            <Input type="date" aria-label="From date" className="h-8 w-[136px] px-2" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ ...custom, from: e.target.value })} />
            <span className="text-xs text-faint">to</span>
            <Input type="date" aria-label="To date" className="h-8 w-[136px] px-2" value={custom.to} min={custom.from} max={today} onChange={(e) => e.target.value && setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
        <Select
          size="sm"
          className="w-auto min-w-36"
          aria-label="Account"
          value={account}
          onChange={(v) => setParams(v === 'all' ? {} : { account: v }, { replace: true })}
          options={[{ value: 'all', label: 'All accounts' }, ...(accounts ?? []).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon platform={a.platform} slot={a.slot} /> }))]}
        />
      </div>

      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data || !accounts ? (
        <div className="space-y-4">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : !hasData ? (
        <Card>
          <Empty
            icon={<ChartNoAxesColumn />}
            title={anyConnected ? 'No numbers for this period' : 'No analytics yet'}
            action={!anyConnected && <Button asChild variant="primary"><Link to="/accounts">Connect accounts</Link></Button>}
          >
            {anyConnected ? 'YouTube reports arrive two to three days late, and Instagram insights start from the day you connect. Try a longer period, or refresh.' : 'Connect your channels and their statistics are collected every few hours.'}
          </Empty>
          {data.accounts.some((a) => a.note) && <Notes data={data} accounts={accounts} className="px-4 pb-5" />}
        </Card>
      ) : (
        <div className={cn('space-y-4 transition-opacity', isPlaceholderData && 'opacity-60')}>
          {(['youtube', 'instagram'] as const).map((p) => (
            <PlatformSection key={p} platform={p} data={data} accounts={accounts.filter((a) => a.platform === p && data.accounts.some((d) => d.accountId === a.id))} period={period} />
          ))}
          <Notes data={data} accounts={accounts} />
          <TopPosts data={data} />
        </div>
      )}
    </>
  );
}

function Notes({ data, accounts, className }: { data: AnalyticsDto; accounts: AccountDto[]; className?: string }) {
  const notes = data.accounts.filter((a) => a.note);
  if (!notes.length) return null;
  return (
    <div className={cn('space-y-2', className)}>
      {notes.map((n) => (
        <Notice key={n.accountId} tone="info">
          <b className="font-medium">{accounts.find((a) => a.id === n.accountId)?.label}:</b> {n.note}
        </Notice>
      ))}
    </div>
  );
}

/** One platform at a time, because the two count views and reach differently. */
function PlatformSection({ platform, accounts, data, period }: { platform: Platform; accounts: AccountDto[]; data: AnalyticsDto; period: { from: string; to: string } }) {
  const metrics = SHOWN[platform];
  const [chosen, setMetric] = useState<MetricKey | null>(null);
  const totals = (id: string) => data.accounts.find((a) => a.accountId === id)!.totals;
  // Until one is chosen, chart the first number the platform has actually reported.
  const metric = chosen ?? metrics.find((m) => accounts.some((a) => totals(a.id)[m] !== null)) ?? metrics[0]!;
  const rows = useMemo(() => {
    const byDay = new Map(data.daily.map((d) => [`${d.date}|${d.accountId}`, d.metrics]));
    const out = [];
    for (let d = DateTime.fromISO(period.from).setLocale('en-IN'); d <= DateTime.fromISO(period.to); d = d.plus({ days: 1 }))
      out.push({ label: d.toFormat('d LLL'), title: d.toFormat('ccc, d LLL yyyy'), ...Object.fromEntries(accounts.map((a) => [a.id, byDay.get(`${d.toISODate()}|${a.id}`)?.[metric] ?? null])) });
    return out as Array<{ label: string; title: string } & Record<string, string | number | null>>;
  }, [data, accounts, metric, period.from, period.to]);
  if (!accounts.length) return null;
  const series = accounts.map((a) => ({ key: a.id, label: a.label, color: accountColor(a) }));
  const drawable = rows.some((r) => accounts.some((a) => r[a.id] !== null));

  return (
    <section aria-label={PLATFORM_NAME[platform]}>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold tracking-tight">
        <PlatformIcon platform={platform} /> {PLATFORM_NAME[platform]}
      </h2>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.25fr]">
        <Card className="overflow-hidden">
          <CardHeader title="Totals" hint="Choose a number to chart it." />
          <table className="w-full table-fixed text-[13px]">
            <thead>
              <tr className="text-xs text-faint">
                <th className="w-[34%]"><span className="sr-only">Metric</span></th>
                {accounts.map((a) => (
                  <th key={a.id} className="pr-4 pb-2 text-right font-normal">
                    <span className="inline-flex max-w-full items-center gap-1.5">
                      <span className="size-2 shrink-0 rounded-[2px]" style={{ background: accountColor(a) }} />
                      <span className="line-clamp-2">{a.label}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => (
                <tr key={m} className={cn('border-t transition-colors hover:bg-hover/60', metric === m && 'bg-hover/60')}>
                  <th className="p-0 text-left font-normal">
                    <button className={cn('w-full px-4 py-2.5 text-left', metric === m ? 'font-medium' : 'text-muted')} aria-pressed={metric === m} onClick={() => setMetric(m)}>
                      {METRIC[m]}
                    </button>
                  </th>
                  {accounts.map((a) => (
                    <td key={a.id} className="pr-4 text-right text-base font-semibold tracking-tight">
                      <Num v={totals(a.id)[m]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <ChartCard title={`${METRIC[metric]} per day`} series={series} table={{ head: ['Day', ...accounts.map((a) => a.label)], rows: rows.map((r) => [r.title, ...accounts.map((a) => <Num key={a.id} v={r[a.id] as number | null} full />)]) }}>
          {drawable ? (
            <Suspense fallback={<Skeleton className="mx-4 mb-4 h-[214px]" />}>
              <Lines data={rows} series={series} />
            </Suspense>
          ) : (
            <p className="grid h-[214px] place-items-center px-6 text-center text-[13px] text-muted">
              {PLATFORM_NAME[platform]} has not reported {METRIC[metric].toLowerCase()} for this period.
            </p>
          )}
        </ChartCard>
      </div>
    </section>
  );
}

function TopPosts({ data }: { data: AnalyticsDto }) {
  const open = useOpenPost();
  const dates = useDates();
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Best posts" hint="Published in this period, by views since they went live" />
      {data.topPosts.length ? (
        <table className="w-full table-fixed text-[13px]">
          <thead>
            <tr className="border-b text-left text-xs text-faint [&>th]:h-8 [&>th]:font-normal">
              <th className="w-10 pl-4">#</th>
              <th>Post</th>
              <th className="w-24 pr-4 text-right">Views</th>
              <th className="w-24 pr-4 text-right max-sm:hidden">Likes</th>
              <th className="w-28 pr-4 text-right max-md:hidden">Comments</th>
              <th className="w-32 pr-4 text-right max-lg:hidden">Reach</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.topPosts.map(({ target: t, metrics }, i) => (
              <tr key={t.id} className="cursor-pointer hover:bg-hover/60" onClick={() => open(t.id)}>
                <td className="pl-4 text-faint tnum">{i + 1}</td>
                <td className="py-2.5 pr-3">
                  <span className="flex items-center gap-3">
                    <PostThumb target={t} />
                    <span className="min-w-0">
                      <button className="block max-w-full truncate text-left font-medium">{t.title}</button>
                      <span className="mt-0.5 block truncate text-xs text-faint">
                        {t.accountLabel} · {dates.day(t.publishedAt!)}
                      </span>
                    </span>
                  </span>
                </td>
                <td className="pr-4 text-right font-medium tnum"><Num v={metrics.views} /></td>
                <td className="pr-4 text-right text-muted tnum max-sm:hidden"><Num v={metrics.likes} /></td>
                <td className="pr-4 text-right text-muted tnum max-md:hidden"><Num v={metrics.comments} /></td>
                <td className="pr-4 text-right text-muted tnum max-lg:hidden">{t.platform === 'youtube' ? <span className="text-xs text-faint">Instagram only</span> : <Num v={metrics.reach} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="px-4 pb-6 text-[13px] text-muted">No posts from this period have numbers yet.</p>
      )}
    </Card>
  );
}

