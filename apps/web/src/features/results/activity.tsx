import type { AccountDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { DateTime } from 'luxon';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { ChartCard } from '@/components/charts/parts.tsx';
import { PLATFORM_COLOR } from '@/components/charts/theme.ts';
import { PlatformIcon } from '@/components/platform.tsx';
import { Card, CardHeader, Skeleton } from '@/components/ui/misc.tsx';
import { plural } from '@/lib/format.ts';
import { useOverview } from '@/lib/queries.ts';

const Columns = lazy(() => import('@/components/charts/bars.tsx'));

/** How often posts go out, and where. */
export function Activity({ accounts }: { accounts: AccountDto[] }) {
  const { data } = useOverview();
  if (!data) return <Skeleton className="h-64 w-full rounded-xl" />;
  const weeks = data.publishedByWeek.map((w) => {
    const d = DateTime.fromISO(w.weekStart).setLocale('en-IN');
    return { label: d.toFormat('d LLL'), title: `Week of ${d.toFormat('d LLL yyyy')}`, youtube: w.youtube, instagram: w.instagram };
  });
  const months = data.publishedByMonth.map((m) => {
    const d = DateTime.fromISO(`${m.month}-01`).setLocale('en-IN');
    return { label: d.toFormat('LLL'), title: d.toFormat('LLLL yyyy'), count: m.count };
  });
  const total = data.byAccount.reduce((n, a) => n + a.published, 0);
  if (!total) return null;
  const platforms = (['youtube', 'instagram'] as const).map((p) => ({
    platform: p,
    count: data.byAccount.filter((b) => accounts.find((a) => a.id === b.accountId)?.platform === p).reduce((n, b) => n + b.published, 0),
  }));
  const most = Math.max(...data.byAccount.map((b) => b.published), 1);
  const chart = <Skeleton className="mx-4 mb-4 h-[174px]" />;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr]">
      <ChartCard
        title="Posts over time"
        hint="Published per week, last 12 weeks"
        series={[
          { key: 'youtube', label: 'YouTube', color: PLATFORM_COLOR.youtube },
          { key: 'instagram', label: 'Instagram', color: PLATFORM_COLOR.instagram },
        ]}
        table={{ head: ['Week of', 'YouTube', 'Instagram'], rows: weeks.map((w) => [w.label, w.youtube, w.instagram]) }}
      >
        <Suspense fallback={chart}>
          <Columns
            data={weeks}
            series={[
              { key: 'youtube', label: 'YouTube', color: PLATFORM_COLOR.youtube },
              { key: 'instagram', label: 'Instagram', color: PLATFORM_COLOR.instagram },
            ]}
          />
        </Suspense>
      </ChartCard>
      <ChartCard title="Monthly frequency" hint="Published per month, last 12 months" table={{ head: ['Month', 'Posts'], rows: months.map((m) => [m.title, m.count]) }}>
        <Suspense fallback={chart}>
          <Columns data={months} series={[{ key: 'count', label: 'posts', color: 'var(--muted)' }]} height={210} />
        </Suspense>
      </ChartCard>
      <Card className="flex flex-col lg:max-xl:col-span-2">
        <CardHeader title="Where posts go" hint={`${plural(total, 'published post')} in total`} />
        <div className="px-4 pt-1 pb-4">
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
            {platforms.map((p) => p.count > 0 && <span key={p.platform} className="first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.count / total) * 100}%`, background: PLATFORM_COLOR[p.platform] }} />)}
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted">
            {platforms.map((p) => (
              <span key={p.platform} className="flex items-center gap-1.5">
                <PlatformIcon platform={p.platform} className="size-3.5" />
                {PLATFORM_NAME[p.platform]} <span className="font-medium text-text tnum">{p.count}</span> <span className="tnum">{Math.round((p.count / total) * 100)}%</span>
              </span>
            ))}
          </div>
          <ul className="mt-5 space-y-3">
            {data.byAccount.map((b) => {
              const a = accounts.find((x) => x.id === b.accountId);
              if (!a) return null;
              return (
                <li key={b.accountId}>
                  <Link to={`/channels/${a.id}`} className="group block">
                    <span className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="truncate text-muted group-hover:text-text">{a.label}</span>
                      <span className="shrink-0 text-faint tnum">
                        <span className="font-medium text-text">{b.published}</span> published, {b.scheduled} scheduled
                      </span>
                    </span>
                    <span className="mt-1.5 block h-1.5 rounded-full bg-hover">
                      <span className="block h-full rounded-full" style={{ width: `${(b.published / most) * 100}%`, background: PLATFORM_COLOR[a.platform] }} />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </Card>
    </div>
  );
}
