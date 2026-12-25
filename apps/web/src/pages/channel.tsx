import type { AccountDto, TargetDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { CalendarDays, CircleCheck, ExternalLink, List, Plug } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AccountAvatar, ConnectionStatus, handleOf } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Notice, Skeleton, SkeletonRows, useTitle } from '@/components/ui/misc.tsx';
import { CalendarView } from '@/features/calendar/calendar-view.tsx';
import { useConnect } from '@/features/accounts/actions.tsx';
import { PlanButton } from '@/features/plan/open.tsx';
import { ListHead, PostList } from '@/features/posts/list.tsx';
import { StatRow } from '@/features/results/parts.tsx';
import { summaryStats } from '@/features/results/summary.tsx';
import { compact, plural, useDates } from '@/lib/format.ts';
import { useAccounts, useResults, useTargetPages, useTargets } from '@/lib/queries.ts';

/** One channel on its own: what is scheduled and what went out, as lists or on a calendar. */
export default function Channel() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { data: accounts, error, refetch } = useAccounts();
  const account = accounts?.find((a) => a.id === id);
  useTitle(account?.label);
  if (error && !accounts) return <LoadError error={error} retry={() => void refetch()} />;
  if (!accounts) return <Skeleton className="h-[60dvh] w-full rounded-xl" />;
  if (!account)
    return (
      <Empty icon={<List />} title="This channel does not exist" action={<Button asChild><Link to="/accounts">See your accounts</Link></Button>}>
        Its slot may have been removed.
      </Empty>
    );
  const calendar = params.get('show') === 'calendar';
  return (
    <>
      <Header account={account} />
      <div className="mb-4 flex items-center justify-between gap-3">
        <Segmented
          label="View"
          value={calendar ? 'calendar' : 'list'}
          onChange={(v) => setParams(v === 'calendar' ? { show: 'calendar' } : {}, { replace: true })}
          options={[
            { value: 'list', label: <><List /> List</> },
            { value: 'calendar', label: <><CalendarDays /> Calendar</> },
          ]}
        />
        <PlanButton variant="primary" request={{ accounts: [account.id] }} />
      </div>
      {calendar ? <CalendarView key={account.id} accounts={[account]} groups={['scheduled', 'published', 'draft', 'failed']} /> : <Lists key={account.id} account={account} />}
    </>
  );
}

function Header({ account: a }: { account: AccountDto }) {
  const connect = useConnect();
  return (
    <>
      <header className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-4 max-sm:gap-x-4">
        <AccountAvatar account={a} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[28px] leading-9 font-semibold wide max-sm:text-2xl">{a.label}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <span>{handleOf(a) ?? PLATFORM_NAME[a.platform]}</span>
            {a.followersCount !== null && (
              <span>
                <b className="font-semibold text-text">{compact(a.followersCount)}</b> {a.platform === 'youtube' ? 'subscribers' : 'followers'}
              </span>
            )}
            {a.status !== 'connected' && <ConnectionStatus status={a.status} />}
          </p>
        </div>
        {a.profileUrl && (
          <Button asChild>
            <a href={a.profileUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open<span className="max-sm:sr-only"> on {PLATFORM_NAME[a.platform]}</span>
            </a>
          </Button>
        )}
      </header>
      <Numbers account={a} />
      {a.status !== 'connected' && (
        <Notice
          tone={a.status === 'disconnected' ? 'info' : 'bad'}
          className="mb-4"
          action={
            <Button size="xs" loading={connect.isPending} onClick={() => connect.mutate(a)}>
              <Plug /> {a.name ? 'Reconnect' : 'Connect'}
            </Button>
          }
        >
          {a.statusReason ?? `Connect this account to see its earlier posts and their numbers.`}
        </Notice>
      )}
    </>
  );
}

/** The last four weeks of this account at a glance. */
function Numbers({ account }: { account: AccountDto }) {
  const { data, error } = useResults(28);
  const mine = data?.accounts.find((a) => a.accountId === account.id);
  if (!data && !error && account.lastSyncedAt) return <Skeleton className="mb-6 h-[181px] w-full rounded-xl lg:h-[94px]" />;
  if (!mine?.to) return null;
  return (
    <Card className="mb-6 px-1.5 py-1.5" aria-label="Last 28 days">
      <StatRow days={28} items={summaryStats(data!, account.id).map((s) => ({ ...s, label: `${s.label}, 28 days`, note: undefined }))} />
    </Card>
  );
}

function Lists({ account }: { account: AccountDto }) {
  const dates = useDates();
  const planned = useTargets({ accountId: [account.id], status: ['scheduled', 'uploading', 'processing'], sort: 'scheduled_asc', limit: 200 });
  const failed = useTargets({ accountId: [account.id], status: ['failed'], sort: 'scheduled_asc', limit: 50 });
  const posted = useTargetPages({ accountId: [account.id], status: ['published'], sort: 'published_desc' }, 30);
  const noun = account.platform === 'youtube' ? 'videos' : 'posts';
  const days = useMemo(() => {
    const map = new Map<string, TargetDto[]>();
    for (const t of posted.data?.items ?? []) map.set(dates.key(t.publishedAt!), [...(map.get(dates.key(t.publishedAt!)) ?? []), t]);
    return [...map.values()];
  }, [posted.data, dates]);

  const open = () => <PlanButton size="sm" request={{ accounts: [account.id] }} />;
  const count = (n: number | undefined) => <span className="text-xs text-faint">{n}</span>;
  return (
    <div className="space-y-6">
      {failed.data && failed.data.items.length > 0 && (
        <Card className="pb-1.5">
          <CardHeader title="Needs your attention" aside={count(failed.data.total)} />
          <PostList items={failed.data.items} showAccount={false} />
        </Card>
      )}
      <Card className="pb-1.5">
        <CardHeader title="Upcoming" aside={count(planned.data?.total)} />
        {planned.error && !planned.data ? (
          <LoadError error={planned.error} retry={() => void planned.refetch()} />
        ) : !planned.data ? (
          <SkeletonRows rows={2} />
        ) : planned.data.items.length ? (
          <PostList items={planned.data.items} showAccount={false} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4 text-[13px] text-muted max-sm:px-4">
            Nothing planned for {account.label} yet. {open()}
          </div>
        )}
      </Card>
      <Card className="pb-1.5">
        <CardHeader title="Posted" aside={count(posted.data?.total)} />
        {posted.error && !posted.data ? (
          <LoadError error={posted.error} retry={() => void posted.refetch()} />
        ) : !posted.data ? (
          <SkeletonRows rows={4} />
        ) : days.length ? (
          <>
            <ListHead />
            {days.map((posts) => (
              <section key={posts[0]!.id} className="border-t pt-1 pb-1.5">
                <h3 className="px-5 pt-2.5 pb-1 text-[13px] font-semibold max-sm:px-4">
                  {dates.day(posts[0]!.publishedAt!)}
                  <span className="ml-2 font-normal text-faint">{plural(posts.length, 'post')}</span>
                </h3>
                <PostList head={false} items={posts} showAccount={false} when={(t) => dates.time(t.publishedAt!)} />
              </section>
            ))}
            {posted.hasNextPage && (
              <div className="p-3 text-center">
                <Button size="sm" loading={posted.isFetchingNextPage} onClick={() => void posted.fetchNextPage()}>
                  Show more
                </Button>
              </div>
            )}
          </>
        ) : (
          <Empty icon={<CircleCheck />} title="Nothing posted yet" className="py-10">
            {account.status !== 'connected' ? 'Connect the account to import its earlier posts.' : account.lastSyncedAt ? `Published ${noun} appear here with their links.` : 'Earlier posts are being imported. This can take a minute.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}
