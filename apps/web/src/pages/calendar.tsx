import type { AccountDto, ResultsDto, TargetDto } from '@scc/shared';
import { Check, EyeOff, ListFilter, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { LoadError, Notice, Skeleton, useTitle } from '@/components/ui/misc.tsx';
import { Popover, PopoverContent, PopoverTrigger, Tip } from '@/components/ui/overlays.tsx';
import { readable, useFreshOnOpen, useRefresh } from '@/features/accounts/actions.tsx';
import { CalendarView } from '@/features/calendar/calendar-view.tsx';
import type { StatusGroup } from '@/features/calendar/status-groups.ts';
import { NextMove } from '@/features/coach/next-move.tsx';
import { Due } from '@/features/plan/due.tsx';
import { PlanButton } from '@/features/plan/open.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { STATUS_ICON, STATUS_TEXT } from '@/features/posts/status.tsx';
import { PostThumb } from '@/features/posts/thumb.tsx';
import { followerWord, signed } from '@/features/results/stats.ts';
import { cn } from '@/lib/cn.ts';
import { ago, compact, countdown, plural, useDates, useNow } from '@/lib/format.ts';
import { useAccounts, useOverview, useResults } from '@/lib/queries.ts';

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
  const { data: week } = useResults(7);
  useTitle('Calendar');
  useFreshOnOpen(accounts);
  const [hidden, setHidden] = useState<string[]>([]);
  const [groups, setGroups] = useState<StatusGroup[]>(['scheduled', 'published', 'draft', 'failed']);
  if (error && !accounts) return <LoadError error={error} retry={() => void refetch()} />;
  if (!accounts) return <Skeleton className="h-[70dvh] w-full rounded-xl" />;
  const changed = groups.length !== 4 || groups.includes('cancelled');

  const lead = (
    <>
      <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 sm:-mx-6 sm:px-6 xl:mx-0 xl:grid xl:grid-flow-col xl:grid-cols-[minmax(0,1.5fr)] xl:auto-cols-[minmax(0,1fr)] xl:px-0">
        <NextUp target={overview?.next ?? null} />
        {accounts.map((a) => (
          <AccountTile key={a.id} account={a} week={week?.accounts.find((w) => w.accountId === a.id)} on={!hidden.includes(a.id)} toggle={() => setHidden(toggle(hidden, a.id))} />
        ))}
      </div>
      {overview && <Due items={overview.due} />}
      <NextMove accounts={accounts} />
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
    </>
  );

  return (
      <CalendarView
        lead={lead}
        accounts={accounts.filter((a) => !hidden.includes(a.id))}
        groups={groups}
        filters={
          <>
            <Refresh accounts={accounts} />
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" className={cn('px-2.5', changed && 'bg-fill text-text')}>
                  <ListFilter /> Show
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-48 p-1">
                {GROUPS.map((g) => (
                  <button key={g.value} role="checkbox" aria-checked={groups.includes(g.value)} onClick={() => setGroups(toggle(groups, g.value))} className="flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] hover:bg-hover">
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
  );
}

const tile = 'flex min-w-0 shrink-0 items-center gap-3 rounded-xl bg-surface px-4 text-left [--under:var(--surface)] h-[76px]';

function NextUp({ target: t }: { target: TargetDto | null }) {
  const open = useOpenPost();
  const dates = useDates();
  const now = useNow();
  if (!t?.scheduledAt)
    return (
      <div className={cn(tile, 'justify-between max-xl:w-[300px]')}>
        <span>
          <span className="block text-xs text-faint">Next up</span>
          <span className="mt-0.5 block text-sm font-medium">Nothing planned</span>
        </span>
        <PlanButton size="sm" />
      </div>
    );
  const left = Date.parse(t.scheduledAt) - now;
  return (
    <button className={cn(tile, 'transition-colors hover:bg-raised max-xl:w-[300px]')} onClick={() => open(t.id)}>
      <PostThumb target={t} className="h-[52px] w-[29px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-faint">Next up, {dates.inText(t.scheduledAt)}</span>
        <span className="mt-0.5 block truncate text-sm font-medium">{t.title}</span>
      </span>
      <span className="shrink-0 text-right text-[13px] text-muted">{left > 60_000 ? `in ${left < 3_600_000 ? `${Math.round(left / 60_000)} min` : countdown(left)}` : 'now'}</span>
    </button>
  );
}

/** An account with its week. Pressing it takes its posts off the calendar, or puts them back. */
function AccountTile({ account: a, week, on, toggle }: { account: AccountDto; week: ResultsDto['accounts'][number] | undefined; on: boolean; toggle: () => void }) {
  const views = week?.now.views ?? null;
  const gained = week?.now.followers ?? null;
  return (
    <Tip label={on ? 'Shown on the calendar. Click to hide.' : 'Hidden from the calendar. Click to show.'} side="bottom">
      <button aria-pressed={on} aria-label={`${a.label}, posts shown`} onClick={toggle} className={cn(tile, 'transition-[background-color,opacity] hover:bg-raised max-xl:w-[210px]', !on && 'opacity-45')}>
        <AccountAvatar account={a} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{a.label}</span>
          <span className="mt-0.5 block truncate text-xs text-faint">
            {views === null ? (a.status === 'disconnected' ? 'Not connected' : 'No numbers yet') : <><b className="font-semibold text-text">{compact(views)}</b> views in 7 days</>}
          </span>
          {views !== null && gained !== null && gained !== 0 && <span className={cn('block truncate text-xs', gained > 0 ? 'text-good' : 'text-muted')}>{signed(gained)} {followerWord(a.platform).toLowerCase()}</span>}
        </span>
        {!on && <EyeOff className="size-4 shrink-0 text-muted" />}
      </button>
    </Tip>
  );
}

function Refresh({ accounts }: { accounts: AccountDto[] }) {
  const refresh = useRefresh(accounts);
  const last = accounts.map((a) => a.lastSyncedAt).filter((v) => v !== null).sort().at(-1);
  if (!accounts.some(readable)) return null;
  return (
    <Tip label={last ? `Fetch new posts and numbers. Updated ${ago(last)}` : 'Fetch new posts and numbers'}>
      <Button variant="ghost" size="icon" aria-label="Fetch new posts and numbers" loading={refresh.isPending} onClick={() => refresh.mutate(undefined)}>
        <RefreshCw />
      </Button>
    </Tip>
  );
}
