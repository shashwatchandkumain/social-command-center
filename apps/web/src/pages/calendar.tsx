import type { AccountDto, TargetDto } from '@scc/shared';
import { Check, ListFilter, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Popover, PopoverContent, PopoverTrigger, Tip } from '@/components/ui/overlays.tsx';
import { readable, useFreshOnOpen, useRefresh } from '@/features/accounts/actions.tsx';
import { CalendarView } from '@/features/calendar/calendar-view.tsx';
import type { StatusGroup } from '@/features/calendar/status-groups.ts';
import { Due } from '@/features/plan/due.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { STATUS_ICON, STATUS_TEXT } from '@/features/posts/status.tsx';
import { cn } from '@/lib/cn.ts';
import { ago, countdown, plural, useDates, useNow } from '@/lib/format.ts';
import { useAccounts, useOverview } from '@/lib/queries.ts';

const GROUPS: Array<{ value: StatusGroup; label: string }> = [
  { value: 'scheduled', label: 'Upcoming' },
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Drafts' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Home: everything planned and everything posted, on one calendar. */
export default function CalendarPage() {
  const { data: accounts, error, refetch } = useAccounts();
  const { data: overview } = useOverview();
  useFreshOnOpen(accounts);
  const [hidden, setHidden] = useState<string[]>([]);
  const [groups, setGroups] = useState<StatusGroup[]>(['scheduled', 'published', 'draft', 'failed']);
  if (error && !accounts) return <LoadError error={error} retry={() => void refetch()} />;
  if (!accounts) return <Skeleton className="h-[70dvh] w-full rounded-xl" />;
  const changed = groups.length !== 4 || groups.includes('cancelled');

  return (
    <>
      <PageHeader
        title="Calendar"
        sub={<NextUp target={overview?.next ?? null} />}
        actions={
          <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 max-sm:w-[100vw] sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Accounts shown">
            {accounts.map((a) => {
              const on = !hidden.includes(a.id);
              return (
                <button
                  key={a.id}
                  aria-pressed={on}
                  onClick={() => setHidden(toggle(hidden, a.id))}
                  className={cn('flex h-9 shrink-0 items-center gap-2 rounded-full border py-1 pr-3 pl-1.5 text-xs font-medium transition-colors', on ? 'border-line-strong bg-raised' : 'border-line text-faint opacity-60 hover:opacity-100')}
                >
                  <AccountAvatar account={a} size={24} />
                  {a.label}
                </button>
              );
            })}
          </div>
        }
      />
      {overview && <Due items={overview.due} />}
      {overview && overview.counts.failed > 0 && (
        <Notice tone="bad" className="mb-4" action={<Button asChild size="xs"><Link to="/posts?status=failed">See why</Link></Button>}>
          {plural(overview.counts.failed, 'post')} could not be published.
        </Notice>
      )}
      {!accounts.some((a) => a.status !== 'disconnected') && (
        <Notice tone="info" className="mb-4" action={<Button asChild size="xs"><Link to="/accounts">Connect</Link></Button>}>
          Connect your accounts to see your earlier posts here with their views, reach and likes. Planning works without it.
        </Notice>
      )}
      <CalendarView
        visible={accounts.filter((a) => !hidden.includes(a.id)).map((a) => a.id)}
        groups={groups}
        filters={
          <>
            <Refresh accounts={accounts} />
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" className={cn(changed && 'border-focus/60')}>
                  <ListFilter /> Status
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-48 p-1">
                {GROUPS.map((g) => (
                  <button key={g.value} role="checkbox" aria-checked={groups.includes(g.value)} onClick={() => setGroups(toggle(groups, g.value))} className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-[13px] hover:bg-hover">
                    <span className={cn('[&_svg]:size-4', STATUS_TEXT[g.value])}>{STATUS_ICON[g.value]}</span>
                    <span className="flex-1">{g.label}</span>
                    {groups.includes(g.value) && <Check className="size-3.5" />}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
          </>
        }
      />
    </>
  );
}

function NextUp({ target: t }: { target: TargetDto | null }) {
  const open = useOpenPost();
  const dates = useDates();
  const now = useNow();
  if (!t?.scheduledAt) return <>Nothing planned yet. All times in {dates.zone}.</>;
  const left = Date.parse(t.scheduledAt) - now;
  return (
    <button className="flex max-w-full items-baseline gap-1.5 text-left hover:text-text" onClick={() => open(t.id)}>
      <span className="shrink-0">Next:</span>
      <span className="truncate font-medium text-text">{t.title}</span>
      <span className="shrink-0 tnum">
        {dates.inText(t.scheduledAt)}
        <span className="text-faint max-sm:hidden">{left > 60_000 ? `, in ${left < 3_600_000 ? `${Math.round(left / 60_000)} min` : countdown(left)}` : ', now'}</span>
      </span>
    </button>
  );
}

function Refresh({ accounts }: { accounts: AccountDto[] }) {
  const refresh = useRefresh(accounts);
  const last = accounts.map((a) => a.lastSyncedAt).filter((v) => v !== null).sort().at(-1);
  if (!accounts.some(readable)) return null;
  return (
    <Tip label={last ? `Fetch new posts and numbers. Updated ${ago(last)}` : 'Fetch new posts and numbers'}>
      <Button variant="ghost" size="iconSm" aria-label="Fetch new posts and numbers" loading={refresh.isPending} onClick={() => refresh.mutate(undefined)}>
        <RefreshCw />
      </Button>
    </Tip>
  );
}
