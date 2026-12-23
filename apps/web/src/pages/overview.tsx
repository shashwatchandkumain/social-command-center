import type { AccountDto, OverviewDto, TargetDto } from '@scc/shared';
import { formatInZone, PLATFORM_NAME, zonedToUtcIso } from '@scc/shared';
import { CalendarPlus, Check, CircleCheck, Clock, FileText, Plus, TriangleAlert, Upload, Users } from 'lucide-react';
import { DateTime } from 'luxon';
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChartCard } from '@/components/charts/parts.tsx';
import { PLATFORM_COLOR } from '@/components/charts/theme.ts';
import { AccountAvatar, ConnectionStatus, PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardHeader, Empty, LoadError, Skeleton, SkeletonRows } from '@/components/ui/misc.tsx';
import { PostRow } from '@/features/posts/row.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { describeStatus, momentOf } from '@/features/posts/status.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { cn } from '@/lib/cn.ts';
import { countdown, plural, useDates, useNow } from '@/lib/format.ts';
import { useAccounts, useMe, useOverview, useSettings } from '@/lib/queries.ts';

const Columns = lazy(() => import('@/components/charts/bars.tsx'));

export default function Overview() {
  const { data: me } = useMe();
  const { data, error, refetch } = useOverview();
  const { data: accounts } = useAccounts();
  const dates = useDates();
  useNow(60_000);

  return (
    <>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Welcome back{me ? `, ${me.user.displayName}` : ''}!</h1>
          <p className="mt-0.5 text-[13px] text-muted">
            {formatInZone(new Date().toISOString(), dates.timezone, 'cccc, d LLLL yyyy')} <span className="text-faint">{dates.zone}</span>
          </p>
        </div>
        <Button asChild variant="primary" size="lg" className="max-sm:hidden">
          <Link to="/compose">
            <Plus /> Create post
          </Link>
        </Button>
      </header>
      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data || !accounts ? (
        <Loading />
      ) : (
        <Loaded data={data} accounts={accounts} />
      )}
    </>
  );
}

function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <Skeleton className="h-[84px] w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
      <Card>
        <SkeletonRows />
      </Card>
    </div>
  );
}

function Loaded({ data, accounts }: { data: OverviewDto; accounts: AccountDto[] }) {
  const upcoming = data.upcomingWeek.filter((t) => ['scheduled', 'uploading', 'processing'].includes(t.status));
  const waiting = upcoming.filter((t) => t.awaitingManualPost);
  const nothingYet = data.counts.connectedAccounts === 0 && data.counts.scheduled === 0;
  return (
    <div className="space-y-4">
      <Stats data={data} />
      {nothingYet && <GetStarted counts={data.counts} />}
      <Week accounts={accounts} posts={data.upcomingWeek} next={data.next} />

      <div className="grid items-start gap-4 xl:grid-cols-[1.35fr_1fr]">
        <Card>
          <CardHeader title="Upcoming" aside={<MoreLink to="/queue">Open queue</MoreLink>} />
          {upcoming.length ? (
            <div className="divide-y pb-1">
              {upcoming.slice(0, 7).map((t) => (
                <PostRow key={t.id} target={t} />
              ))}
            </div>
          ) : (
            <Empty
              icon={<Clock />}
              title={data.next ? 'Nothing in the next 7 days' : 'Nothing is scheduled'}
              className="py-10"
              action={
                <Button asChild size="sm">
                  <Link to="/compose">
                    <CalendarPlus /> Schedule a post
                  </Link>
                </Button>
              }
            >
              {data.next ? `The next post goes out later: ${data.next.title}.` : 'Upload a video, choose accounts and pick a time.'}
            </Empty>
          )}
        </Card>
        <div className="space-y-4">
          {(data.recentFailures.length > 0 || waiting.length > 0) && (
            <Card className="border-bad/30">
              <CardHeader title="Needs your attention" aside={<MoreLink to="/posts?status=failed">All failed posts</MoreLink>} />
              <div className="divide-y pb-1">
                {[...waiting, ...data.recentFailures].map((t) => (
                  <PostRow key={t.id} target={t} showStatus={t.status !== 'failed'} />
                ))}
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title="Recently published" aside={<MoreLink to="/published">History</MoreLink>} />
            {data.recentlyPublished.length ? (
              <div className="divide-y pb-1">
                {data.recentlyPublished.map((t) => (
                  <PostRow key={t.id} target={t} showStatus={false} />
                ))}
              </div>
            ) : (
              <Empty icon={<CircleCheck />} title="Nothing published yet" className="py-10">
                Posts appear here once YouTube or Instagram confirms them.
              </Empty>
            )}
          </Card>
        </div>
      </div>
      <Activity data={data} accounts={accounts} />
    </div>
  );
}

const MoreLink = (props: { to: string; children: ReactNode }) => <Link className="text-xs text-muted underline-offset-4 hover:text-text hover:underline" {...props} />;

function Stats({ data: { counts } }: { data: OverviewDto }) {
  const items: Array<{ label: string; value: ReactNode; to: string; icon: ReactNode; tone?: string }> = [
    { label: 'Scheduled', value: counts.scheduled, to: '/queue', icon: <Clock /> },
    { label: 'Published this month', value: counts.publishedThisMonth, to: '/published', icon: <CircleCheck /> },
    { label: 'Drafts', value: counts.drafts, to: '/drafts', icon: <FileText /> },
    { label: 'Failed', value: counts.failed, to: '/posts?status=failed', icon: <TriangleAlert />, tone: counts.failed ? 'text-bad' : undefined },
    { label: 'Connected accounts', value: <>{counts.connectedAccounts}<span className="text-base text-faint"> / {counts.totalAccounts}</span></>, to: '/accounts', icon: <Users /> },
  ];
  return (
    <Card className="grid grid-cols-2 overflow-hidden sm:grid-cols-3 lg:grid-cols-5">
      {items.map((s) => (
        <Link key={s.label} to={s.to} className="-mr-px -mb-px border-r border-b px-4 py-3.5 transition-colors last:max-sm:col-span-2 hover:bg-hover/60">
          <span className="flex items-center gap-1.5 text-xs text-muted [&_svg]:size-3.5">
            {s.icon}
            {s.label}
          </span>
          <span className={cn('mt-1 block text-2xl leading-8 font-semibold tracking-tight', s.tone)}>{s.value}</span>
        </Link>
      ))}
    </Card>
  );
}

function GetStarted({ counts }: { counts: OverviewDto['counts'] }) {
  const steps = [
    { done: counts.connectedAccounts > 0, title: 'Connect your accounts', text: 'Two YouTube channels and two Instagram accounts, each with its own sign-in.', to: '/accounts', cta: 'Connect', icon: <Users /> },
    { done: counts.scheduled + counts.drafts + counts.publishedThisMonth > 0, title: 'Create your first post', text: 'Upload once, then write separate text for every account.', to: '/compose', cta: 'Create', icon: <Upload /> },
  ];
  return (
    <Card>
      <CardHeader title="Get started" />
      <ol className="grid sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.title} className="flex items-start gap-3 border-t px-4 py-4 sm:odd:border-r">
            <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg border [&_svg]:size-4', s.done ? 'text-good' : 'text-faint')}>{s.done ? <Check /> : s.icon}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{s.title}</p>
              <p className="mt-0.5 text-xs text-muted">{s.text}</p>
            </div>
            {!s.done && (
              <Button asChild size="sm">
                <Link to={s.to}>{s.cta}</Link>
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Seven days, one lane per account. The quickest answer to “what goes out, where, and when?” */
function Week({ accounts, posts, next }: { accounts: AccountDto[]; posts: TargetDto[]; next: TargetDto | null }) {
  const dates = useDates();
  const { defaultTime } = useSettings();
  const navigate = useNavigate();
  const now = useNow(30_000);
  const zoned = DateTime.fromMillis(now, { zone: dates.timezone });
  const days = Array.from({ length: 7 }, (_, i) => zoned.startOf('day').plus({ days: i }));
  const nowShare = (zoned.hour * 60 + zoned.minute) / 1440;
  const cell = new Map<string, TargetDto[]>();
  for (const t of posts) {
    const key = `${t.accountId}|${dates.key(momentOf(t)!)}`;
    cell.set(key, [...(cell.get(key) ?? []), t]);
  }
  const dayHasPosts = days.map((d) => posts.some((t) => dates.key(momentOf(t)!) === d.toISODate()));

  return (
    <Card className="overflow-hidden">
      <CardHeader
        title="Next 7 days"
        aside={
          <div className="flex items-center gap-4">
            {next && <NextUp target={next} />}
            <MoreLink to="/calendar">Open calendar</MoreLink>
          </div>
        }
      />
      {/* Lanes on wide screens */}
      <div className="hidden grid-cols-[168px_repeat(7,minmax(0,1fr))] border-t text-[13px] md:grid" role="table" aria-label="Posts for the next 7 days by account">
        <div role="row" className="contents">
          <span role="columnheader" className="sr-only">Account</span>
          <span aria-hidden className="border-b" />
          {days.map((d, i) => (
            <span key={i} role="columnheader" className={cn('border-b border-l px-2.5 py-1.5 text-xs', i === 0 ? 'font-medium text-text' : 'text-faint')}>
              {i === 0 ? 'Today' : d.toFormat('ccc')} <span className="tnum">{d.day}</span>
            </span>
          ))}
        </div>
        {accounts.map((a, row) => (
          <div key={a.id} role="row" className="contents">
            <Link role="rowheader" to={`/channels/${a.id}`} className={cn('flex min-h-[58px] min-w-0 items-center gap-2.5 px-4 hover:bg-hover/60', row > 0 && 'border-t')}>
              <AccountAvatar account={a} size={26} />
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium">{a.label}</span>
                {a.status !== 'connected' && <ConnectionStatus status={a.status} className="block truncate text-2xs [&>span]:mr-1 [&>span]:inline-block [&>span]:size-1.5" />}
              </span>
            </Link>
            {days.map((d, i) => {
              const items = cell.get(`${a.id}|${d.toISODate()}`) ?? [];
              const date = d.toISODate()!;
              return (
                <div key={i} role="cell" className={cn('group/cell relative flex min-w-0 flex-col justify-center gap-1 border-l p-1', row > 0 && 'border-t', i === 0 && 'bg-hover/35')}>
                  {i === 0 && <span aria-hidden className="pointer-events-none absolute inset-y-0 z-0 w-px bg-focus/70" style={{ left: `${nowShare * 100}%` }} />}
                  {items.slice(0, 3).map((t) => (
                    <LanePost key={t.id} target={t} />
                  ))}
                  {items.length > 3 && (
                    <Link to={`/calendar?view=day&date=${date}`} className="relative px-1 text-2xs text-muted hover:text-text">
                      {items.length - 3} more
                    </Link>
                  )}
                  {items.length === 0 && (
                    <button
                      aria-label={`Schedule on ${a.label}, ${d.toFormat('cccc d LLLL')}`}
                      onClick={() => {
                        const at = zonedToUtcIso(date, defaultTime, dates.timezone);
                        const time = at && Date.parse(at) > Date.now() ? `&time=${defaultTime}` : '';
                        void navigate(`/compose?accounts=${a.id}&date=${date}${time}`);
                      }}
                      className="relative grid h-full min-h-10 w-full place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover/cell:opacity-100 hover:bg-hover focus-visible:opacity-100"
                    >
                      <Plus className="size-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {/* A list by day on phones */}
      <div className="border-t md:hidden">
        {posts.length === 0 && <p className="px-4 py-6 text-center text-[13px] text-muted">No posts in the next 7 days.</p>}
        {days.map((d, i) =>
          dayHasPosts[i] ? (
            <div key={i} className="border-b px-4 py-3 last:border-0">
              <p className="mb-2 text-xs text-faint">{i === 0 ? 'Today' : d.setLocale('en-IN').toFormat('cccc, d LLL')}</p>
              <div className="space-y-1.5">
                {posts.filter((t) => dates.key(momentOf(t)!) === d.toISODate()).map((t) => (
                  <LanePost key={t.id} target={t} wide />
                ))}
              </div>
            </div>
          ) : null,
        )}
      </div>
    </Card>
  );
}

function NextUp({ target }: { target: TargetDto }) {
  const open = useOpenPost();
  const now = useNow(1000);
  return (
    <button className="flex min-w-0 items-center gap-2 text-xs text-muted hover:text-text max-sm:hidden" onClick={() => open(target.id)}>
      Next <span className="max-w-44 truncate font-medium text-text">{target.title}</span>
      <span className="font-mono tnum">{countdown(Date.parse(target.scheduledAt!) - now)}</span>
    </button>
  );
}

function LanePost({ target: t, wide }: { target: TargetDto; wide?: boolean }) {
  const open = useOpenPost();
  const dates = useDates();
  const status = describeStatus(t);
  return (
    <button
      onClick={() => open(t.id)}
      title={`${t.title} · ${status.label}`}
      className={cn('relative z-[1] flex w-full min-w-0 items-center gap-1.5 rounded-md border bg-raised p-1 text-left transition-colors hover:border-line-strong', wide && 'gap-2.5 p-1.5')}
    >
      <span className={cn('relative shrink-0 overflow-hidden rounded-[4px] bg-hover', wide ? 'h-9 w-12' : 'size-7')}>
        <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-2xs leading-4 text-muted tnum">
          <span className={cn('[&_svg]:size-3', status.tone)} aria-label={status.label}>{status.icon}</span>
          {dates.time(momentOf(t)!)}
          {wide && <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3" />}
          {wide && <span className="truncate">{t.accountLabel}</span>}
        </span>
        <span className={cn('block truncate leading-4', wide ? 'text-[13px]' : 'text-2xs')}>{t.title}</span>
      </span>
    </button>
  );
}

function Activity({ data, accounts }: { data: OverviewDto; accounts: AccountDto[] }) {
  const weeks = data.publishedByWeek.map((w) => {
    const d = DateTime.fromISO(w.weekStart).setLocale('en-IN');
    return { label: d.toFormat('d LLL'), title: `Week of ${d.toFormat('d LLL yyyy')}`, youtube: w.youtube, instagram: w.instagram };
  });
  const months = data.publishedByMonth.map((m) => {
    const d = DateTime.fromISO(`${m.month}-01`).setLocale('en-IN');
    return { label: d.toFormat('LLL'), title: d.toFormat('LLLL yyyy'), count: m.count };
  });
  const total = data.byAccount.reduce((n, a) => n + a.published, 0);
  if (!total)
    return (
      <Card>
        <CardHeader title="Publishing activity" />
        <p className="px-4 pb-6 text-[13px] text-muted">Charts appear after your first published post, or once a connected account’s history has been imported.</p>
      </Card>
    );
  const platforms = (['youtube', 'instagram'] as const).map((p) => ({
    platform: p,
    count: data.byAccount.filter((b) => accounts.find((a) => a.id === b.accountId)?.platform === p).reduce((n, b) => n + b.published, 0),
  }));
  const most = Math.max(...data.byAccount.map((b) => b.published), 1);
  const chart = <Skeleton className="mx-4 mb-4 h-[174px]" />;
  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr]">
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
