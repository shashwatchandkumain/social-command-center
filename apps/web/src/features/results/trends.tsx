import type { AccountDto, AnalyticsDto, MetricKey, Platform } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { ChartNoAxesColumn } from 'lucide-react';
import { DateTime } from 'luxon';
import { lazy, Suspense, useMemo, useState } from 'react';
import { ChartCard } from '@/components/charts/parts.tsx';
import { accountColor } from '@/components/charts/theme.ts';
import { PlatformIcon } from '@/components/platform.tsx';
import { Input, Segmented } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Notice, Skeleton } from '@/components/ui/misc.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, useDates } from '@/lib/format.ts';
import { useAnalytics } from '@/lib/queries.ts';
import { Activity } from './activity.tsx';
import { METRIC_LABEL } from './stats.ts';

const Lines = lazy(() => import('@/components/charts/lines.tsx'));

const SHOWN: Record<Platform, MetricKey[]> = {
  youtube: ['views', 'impressions', 'likes', 'comments', 'shares', 'followers'],
  instagram: ['views', 'reach', 'likes', 'comments', 'interactions', 'followers'],
};
type Range = '7' | '28' | '90' | 'custom';

/** An unavailable number is said to be unavailable. It is never drawn as zero. */
const Num = ({ v, full }: { v: number | null; full?: boolean }) => (v === null ? <span className="text-xs font-normal text-faint">Not available</span> : <>{full ? v.toLocaleString('en-IN') : compact(v)}</>);

/** Day-by-day charts for each account. */
export function Trends({ accounts, account }: { accounts: AccountDto[]; account: AccountDto | undefined }) {
  const dates = useDates();
  const [range, setRange] = useState<Range>('28');
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const today = dates.today();
  const back = (days: number) => DateTime.fromISO(today).minus({ days }).toISODate()!;
  const period = range === 'custom' && custom ? custom : { from: back(Number(range === 'custom' ? 28 : range) - 1), to: today };
  const { data, error, refetch, isPlaceholderData } = useAnalytics({ ...period, accountId: account?.id });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<Range>
          label="Period"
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
            <Input type="date" aria-label="From date" className="w-[142px]" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom({ from: e.target.value, to: e.target.value > custom.to ? e.target.value : custom.to })} />
            <span className="text-xs text-faint">to</span>
            <Input type="date" aria-label="To date" className="w-[142px]" value={custom.to} min={custom.from} max={today} onChange={(e) => e.target.value && setCustom({ to: e.target.value, from: e.target.value < custom.from ? e.target.value : custom.from })} />
          </div>
        )}
      </div>

      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data ? (
        <div className="space-y-4">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : data.daily.length === 0 ? (
        <Card>
          <Empty
            icon={<ChartNoAxesColumn />}
            title="No numbers for this period"
          >
            YouTube reports arrive two to three days late. Try a longer period, or refresh.
          </Empty>
          {data.accounts.some((a) => a.note) && <Notes data={data} accounts={accounts} className="px-4 pb-5" />}
        </Card>
      ) : (
        <div className={cn('space-y-7 transition-opacity', isPlaceholderData && 'opacity-60')}>
          {(['youtube', 'instagram'] as const).map((p) => (
            <PlatformSection key={p} platform={p} data={data} accounts={accounts.filter((a) => a.platform === p && data.accounts.some((d) => d.accountId === a.id))} period={period} />
          ))}
          <Notes data={data} accounts={accounts} />
        </div>
      )}
      {!account && (
        <div className="mt-7">
          <Activity accounts={accounts} />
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
      <h2 className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold">
        <PlatformIcon platform={platform} /> {PLATFORM_NAME[platform]}
      </h2>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.25fr]">
        <Card className="overflow-hidden">
          <CardHeader title="Totals" hint="Choose a number to see it as a chart" />
          <table className="mb-1.5 w-full table-fixed text-[13px]">
            <thead>
              <tr className="text-xs text-faint">
                <th className="w-[34%]"><span className="sr-only">Metric</span></th>
                {accounts.map((a) => (
                  <th key={a.id} className="pr-5 pb-2 text-right font-normal">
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
                <tr key={m} className={cn('transition-colors hover:bg-hover', metric === m && 'bg-fill')}>
                  <th className="p-0 text-left font-normal">
                    <button className={cn('w-full px-5 py-2.5 text-left max-sm:px-4', metric === m ? 'font-medium' : 'text-muted')} aria-pressed={metric === m} onClick={() => setMetric(m)}>
                      {METRIC_LABEL[m]}
                    </button>
                  </th>
                  {accounts.map((a) => (
                    <td key={a.id} className="pr-5 text-right text-base font-semibold">
                      <Num v={totals(a.id)[m]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <ChartCard title={`${METRIC_LABEL[metric]} per day`} series={series} table={{ head: ['Day', ...accounts.map((a) => a.label)], rows: rows.map((r) => [r.title, ...accounts.map((a) => <Num key={a.id} v={r[a.id] as number | null} full />)]) }}>
          {drawable ? (
            <Suspense fallback={<Skeleton className="mx-4 mb-4 h-[214px]" />}>
              <Lines data={rows} series={series} />
            </Suspense>
          ) : (
            <p className="grid h-[214px] place-items-center px-6 text-center text-[13px] text-muted">
              {PLATFORM_NAME[platform]} has not reported {METRIC_LABEL[metric].toLowerCase()} for this period.
            </p>
          )}
        </ChartCard>
      </div>
    </section>
  );
}
