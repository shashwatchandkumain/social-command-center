import type { AccountDto, TargetDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { CalendarDays, CircleCheck, Clock, ExternalLink, List, Plug, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AccountAvatar, ConnectionStatus } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, CardHeader, Empty, LoadError, Notice, Skeleton, SkeletonRows } from '@/components/ui/misc.tsx';
import { CalendarView } from '@/features/calendar/calendar-view.tsx';
import { useConnect } from '@/features/accounts/actions.tsx';
import { PostRow } from '@/features/posts/row.tsx';
import { compact, plural, useDates } from '@/lib/format.ts';
import { useAccounts, useTargets } from '@/lib/queries.ts';

/** One channel on its own: what is scheduled and what went out, as lists or on a calendar. */
export default function Channel() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { data: accounts, error, refetch } = useAccounts();
  const account = accounts?.find((a) => a.id === id);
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
            { value: 'list', label: <><List /> Normal view</> },
            { value: 'calendar', label: <><CalendarDays /> Calendar</> },
          ]}
        />
        <Button asChild variant="primary">
          <Link to={`/compose?accounts=${account.id}`}>
            <Plus /> Create post
          </Link>
        </Button>
      </div>
      {calendar ? <CalendarView key={account.id} accounts={[account]} visible={[account.id]} groups={['scheduled', 'published', 'draft', 'failed']} /> : <Lists key={account.id} account={account} />}
    </>
  );
}

function Header({ account: a }: { account: AccountDto }) {
  const connect = useConnect();
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center gap-4">
        <AccountAvatar account={a} size={52} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{a.label}</h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <span>{a.name ? `${PLATFORM_NAME[a.platform]} · ${a.username ?? a.name}` : PLATFORM_NAME[a.platform]}</span>
            {a.followersCount !== null && (
              <span className="tnum">
                {compact(a.followersCount)} {a.platform === 'youtube' ? 'subscribers' : 'followers'}
              </span>
            )}
            <ConnectionStatus status={a.status} />
          </p>
        </div>
        {a.profileUrl && (
          <Button asChild>
            <a href={a.profileUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> <span className="max-sm:sr-only">Open on {PLATFORM_NAME[a.platform]}</span>
            </a>
          </Button>
        )}
      </header>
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
          {a.statusReason ?? `Connect this account to publish automatically and import its history.`}
        </Notice>
      )}
    </>
  );
}

function Lists({ account }: { account: AccountDto }) {
  const [limit, setLimit] = useState(30);
  const dates = useDates();
  const planned = useTargets({ accountId: [account.id], status: ['scheduled', 'uploading', 'processing'], sort: 'scheduled_asc', limit: 200 });
  const failed = useTargets({ accountId: [account.id], status: ['failed'], sort: 'scheduled_asc', limit: 50 });
  const posted = useTargets({ accountId: [account.id], status: ['published'], sort: 'published_desc', limit });
  const noun = account.platform === 'youtube' ? 'videos' : 'posts';
  const days = useMemo(() => {
    const map = new Map<string, TargetDto[]>();
    for (const t of posted.data?.items ?? []) map.set(dates.key(t.publishedAt!), [...(map.get(dates.key(t.publishedAt!)) ?? []), t]);
    return [...map.values()];
  }, [posted.data, dates]);

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      {failed.data && failed.data.items.length > 0 && (
        <Card className="overflow-hidden border-bad/40 xl:col-span-2">
          <CardHeader title="Needs your attention" aside={<span className="text-xs text-faint tnum">{failed.data.total}</span>} />
          <div className="divide-y pb-1">{failed.data.items.map((t) => <PostRow key={t.id} target={t} showAccount={false} showStatus={false} />)}</div>
        </Card>
      )}
      <Card className="overflow-hidden">
        <CardHeader title={`Scheduled ${noun}`} aside={<span className="text-xs text-faint tnum">{planned.data?.total ?? ''}</span>} />
        {planned.error && !planned.data ? (
          <LoadError error={planned.error} retry={() => void planned.refetch()} />
        ) : !planned.data ? (
          <SkeletonRows rows={4} />
        ) : planned.data.items.length ? (
          <div className="divide-y pb-1">{planned.data.items.map((t) => <PostRow key={t.id} target={t} showAccount={false} />)}</div>
        ) : (
          <Empty icon={<Clock />} title="Nothing scheduled" className="py-10" action={<Button asChild size="sm"><Link to={`/compose?accounts=${account.id}`}>Schedule a post</Link></Button>}>
            Upcoming {noun} for {account.label} appear here.
          </Empty>
        )}
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title={`Posted ${noun}`} aside={<span className="text-xs text-faint tnum">{posted.data?.total ?? ''}</span>} />
        {posted.error && !posted.data ? (
          <LoadError error={posted.error} retry={() => void posted.refetch()} />
        ) : !posted.data ? (
          <SkeletonRows rows={4} />
        ) : days.length ? (
          <>
            {days.map((posts) => (
              <section key={posts[0]!.id} className="border-t">
                <h3 className="flex items-baseline justify-between bg-hover/40 px-4 py-1.5 text-xs font-medium">
                  {dates.day(posts[0]!.publishedAt!)}
                  <span className="font-normal text-faint">{plural(posts.length, 'post')}</span>
                </h3>
                <div className="divide-y">
                  {posts.map((t) => (
                    <PostRow key={t.id} target={t} showStatus={false} showAccount={false} when={dates.time(t.publishedAt!)} />
                  ))}
                </div>
              </section>
            ))}
            {posted.data.total > posted.data.items.length && (
              <div className="border-t p-3 text-center">
                <Button size="sm" onClick={() => setLimit((l) => Math.min(500, l + 30))}>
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
