import type { TargetDto } from '@scc/shared';
import { DateTime } from 'luxon';
import { lazy, Suspense } from 'react';
import { PLATFORM_COLOR } from '@/components/charts/theme.ts';
import { Skeleton } from '@/components/ui/misc.tsx';
import { cn } from '@/lib/cn.ts';
import { ago, compact } from '@/lib/format.ts';
import { usePostResults, useResults } from '@/lib/queries.ts';
import { VerdictBadge } from './parts.tsx';
import { allStats, isStory, signed, verdict } from './stats.ts';

const Lines = lazy(() => import('@/components/charts/lines.tsx'));

/** Everything known about how one published post is doing. */
export function PostResults({ target: t }: { target: TargetDto }) {
  const { data } = usePostResults(t.id, t.metricsAt);
  const { data: results } = useResults(28);
  const usual = results?.accounts.find((a) => a.accountId === t.accountId)?.usualViews;
  if (!t.metrics)
    return (
      <section>
        <h3 className="mb-1.5 text-[13px] font-medium">Results</h3>
        <p className="text-[13px] text-muted">
          {isStory(t)
            ? 'Instagram shares the numbers of a Story for 24 hours only, so they are not collected here.'
            : t.accountStatus === 'disconnected'
              ? 'Connect this account to see views, reach and likes.'
              : 'Views, reach and likes appear with the next update, within six hours.'}
        </p>
      </section>
    );

  const stats = allStats(t);
  const missing = stats.filter((s) => s.text === null);
  const v = verdict(t, usual);
  const rows = (data?.history ?? [])
    .filter((h) => h.metrics.views !== null)
    .map((h) => {
      const d = DateTime.fromISO(h.date).setLocale('en-IN');
      return { label: d.toFormat('d LLL'), title: d.toFormat('ccc, d LLL yyyy'), views: h.metrics.views };
    });
  const account = data?.accountFollowers;
  return (
    <section aria-label="Results">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-medium">Results</h3>
        {t.metricsAt && <span className="text-xs text-faint">Updated {ago(t.metricsAt)}</span>}
      </div>
      <div className="overflow-hidden rounded-xl border">
        {v && usual && (
          <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b bg-hover/40 px-3.5 py-2">
            <VerdictBadge verdict={v} />
            <span className="text-xs text-faint">Usually {compact(usual)} on this account</span>
          </p>
        )}
        <dl className="-mr-px -mb-px grid grid-cols-2 sm:grid-cols-4">
          {stats.filter((s) => s.text !== null).map((s) => (
            <div key={s.key} className="flex flex-col-reverse justify-end border-r border-b px-3.5 py-2.5">
              <dt className="text-xs text-faint">{s.label}</dt>
              <dd className={cn('text-lg leading-7 font-semibold tracking-tight tnum', s.key === 'followers' && s.text!.startsWith('+') && 'text-good')}>
                {s.text} {s.note && <span className="text-xs font-normal tracking-normal text-faint">{s.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
        {rows.length > 2 && (
          <div className="border-t pt-3">
            <p className="px-3.5 text-xs text-faint">Total views, day by day</p>
            <Suspense fallback={<Skeleton className="mx-3.5 my-3 h-[126px]" />}>
              <Lines data={rows} series={[{ key: 'views', label: 'views', color: PLATFORM_COLOR[t.platform] }]} height={150} />
            </Suspense>
          </div>
        )}
      </div>
      {t.platform === 'instagram' && t.metrics.followers === null && (
        <p className="mt-2.5 text-xs leading-relaxed text-muted">
          {account ? (
            <>
              <b className="font-medium text-text">{signed(account.change)} followers</b> on your account {account.complete ? 'on the day you posted this and the next' : 'since you posted this'}. That counts follows from everything, because Instagram does not say which Reel a
              follower came from.
            </>
          ) : (
            'Instagram does not say how many followers came from a Reel.'
          )}
        </p>
      )}
      {missing.length > 0 && (
        <ul className="mt-2.5 space-y-0.5 text-xs text-faint">
          {[...new Set(missing.map((s) => s.why))].map((why) => (
            <li key={why}>
              {missing.filter((s) => s.why === why).map((s) => s.label).join(', ')}: {why}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
