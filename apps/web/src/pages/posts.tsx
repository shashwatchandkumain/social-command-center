import type { TargetDto } from '@scc/shared';
import { zonedToUtcIso } from '@scc/shared';
import { Layers, LayoutGrid, List, ListFilter, Rows3, Search, X } from 'lucide-react';
import { DateTime } from 'luxon';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Input, Segmented, Select } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, PageHeader, SkeletonRows } from '@/components/ui/misc.tsx';
import { STATUS_GROUPS, type StatusGroup } from '@/features/calendar/status-groups.ts';
import { PlanButton } from '@/features/plan/open.tsx';
import { PostMenu } from '@/features/posts/actions.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { momentOf, StatusBadge } from '@/features/posts/status.tsx';
import { PostThumb } from '@/features/posts/thumb.tsx';
import { MiniStats } from '@/features/results/parts.tsx';
import { cn } from '@/lib/cn.ts';
import { plural, useDates } from '@/lib/format.ts';
import { useAccounts, useSystem, useTargets } from '@/lib/queries.ts';

const PAGE = 40;
const TABS: Array<{ value: 'all' | StatusGroup; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'scheduled', label: 'Upcoming' },
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Drafts' },
  { value: 'failed', label: 'Failed' },
];

const EMPTY = { all: 'No posts yet', scheduled: 'Nothing planned yet', published: 'Nothing published yet', draft: 'No drafts', failed: 'Nothing has failed', cancelled: 'Nothing was cancelled' };

export default function Posts() {
  const [params, setParams] = useSearchParams();
  const dates = useDates();
  const { data: accounts } = useAccounts();
  const { data: system } = useSystem();
  const [view, setView] = useState<'table' | 'grid'>(() => (localStorage.getItem('scc-posts-view') === 'grid' ? 'grid' : 'table'));
  const [limit, setLimit] = useState(PAGE);
  const get = (k: string) => params.get(k) ?? '';
  const set = (patch: Record<string, string>) => {
    setLimit(PAGE);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) if (v && v !== 'all') next.set(k, v);
        else next.delete(k);
        return next;
      },
      { replace: true },
    );
  };

  // Typing waits a moment before it searches.
  const [text, setText] = useState(get('search'));
  const query = get('search');
  useEffect(() => setText(query), [query]);
  useEffect(() => {
    if (text === query) return;
    const t = setTimeout(() => set({ search: text }), 300);
    return () => clearTimeout(t);
  });

  const tab = get('status') in STATUS_GROUPS ? (get('status') as StatusGroup) : 'all';
  const until = get('to') && DateTime.fromISO(get('to')).plus({ days: 1 }).toISODate();
  const { data, error, isPlaceholderData, refetch } = useTargets({
    search: query,
    platform: get('platform'),
    accountId: get('account') ? [get('account')] : [],
    status: tab === 'all' ? [] : [...STATUS_GROUPS[tab]],
    sort: tab === 'scheduled' ? 'scheduled_asc' : tab === 'published' ? 'published_desc' : undefined,
    from: get('from') ? (zonedToUtcIso(get('from'), '00:00', dates.timezone) ?? undefined) : undefined,
    to: until ? (zonedToUtcIso(until, '00:00', dates.timezone) ?? undefined) : undefined,
    limit,
  });
  const [more, setMore] = useState(() => ['platform', 'account', 'from', 'to'].some(get));
  const filtered = ['search', 'platform', 'account', 'from', 'to'].some(get);
  const clear = () => setParams(tab === 'all' ? {} : { status: tab }, { replace: true });

  return (
    <>
      <PageHeader
        title="Posts"
        sub={data ? `${plural(data.total, 'post')}${filtered ? ' match' : tab === 'all' ? ' across your accounts' : ''}` : ' '}
        actions={
          system?.storage.configured && (
            <Button asChild>
              <Link to="/bulk">
                <Layers /> Bulk schedule
              </Link>
            </Button>
          )
        }
      />
      <div className="no-scrollbar -mx-4 mb-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Segmented label="Show" value={tab} onChange={(status) => set({ status })} options={get('status') === 'cancelled' ? [...TABS, { value: 'cancelled', label: 'Cancelled' }] : TABS} />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" />
          <Input type="search" aria-label="Search title or caption" placeholder="Title or caption" className="h-8 pl-8" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Button size="sm" className="sm:hidden" aria-expanded={more} onClick={() => setMore(!more)}>
          <ListFilter /> Filters
        </Button>
        <div className={cn('flex flex-wrap items-center gap-2 max-sm:order-last max-sm:w-full max-sm:[&>button]:flex-1', !more && 'max-sm:hidden')}>
        <Select size="sm" className="w-auto min-w-32" aria-label="Platform" value={get('platform') || 'all'} onChange={(platform) => set({ platform, account: '' })} options={[{ value: 'all', label: 'All platforms' }, { value: 'youtube', label: 'YouTube', icon: <PlatformIcon platform="youtube" /> }, { value: 'instagram', label: 'Instagram', icon: <PlatformIcon platform="instagram" /> }]} />
        <Select
          size="sm"
          className="w-auto max-w-52 min-w-32"
          aria-label="Account"
          value={get('account') || 'all'}
          onChange={(account) => set({ account })}
          options={[{ value: 'all', label: 'All accounts' }, ...(accounts ?? []).filter((a) => !get('platform') || a.platform === get('platform')).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon platform={a.platform} slot={a.slot} /> }))]}
        />
        <div className="flex items-center gap-1.5 max-sm:w-full max-sm:[&>input]:flex-1">
          <Input type="date" aria-label="From date" className="h-8 w-[136px] px-2" value={get('from')} max={get('to') || undefined} onChange={(e) => set({ from: e.target.value })} />
          <span className="text-xs text-faint">to</span>
          <Input type="date" aria-label="To date" className="h-8 w-[136px] px-2" value={get('to')} min={get('from') || undefined} onChange={(e) => set({ to: e.target.value })} />
        </div>
        </div>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clear}>
            <X /> Clear
          </Button>
        )}
        <Segmented
          className="ml-auto"
          label="Layout"
          size="sm"
          value={view}
          onChange={(v) => {
            setView(v);
            localStorage.setItem('scc-posts-view', v);
          }}
          options={[{ value: 'table', label: <List />, title: 'List' }, { value: 'grid', label: <LayoutGrid />, title: 'Grid' }]}
        />
      </div>

      <div className={cn('transition-opacity', isPlaceholderData && 'opacity-60')}>
        {error && !data ? (
          <Card>
            <LoadError error={error} retry={() => void refetch()} />
          </Card>
        ) : !data ? (
          <Card>
            <SkeletonRows rows={8} />
          </Card>
        ) : !data.items.length ? (
          <Card>
            <Empty
              icon={<Rows3 />}
              title={filtered ? 'No posts match' : EMPTY[tab]}
              action={
                filtered ? (
                  <Button onClick={clear}>Clear filters</Button>
                ) : (
                  ['all', 'scheduled'].includes(tab) && <PlanButton variant="primary" />
                )
              }
            >
              {filtered ? 'Try fewer filters or another word.' : tab === 'all' || tab === 'published' ? 'Your earlier posts appear once their account is connected.' : null}
            </Empty>
          </Card>
        ) : view === 'grid' ? (
          <PostGrid items={data.items} />
        ) : (
          <PostTable items={data.items} />
        )}
      </div>
      {data && data.total > data.items.length && (
        <div className="mt-4 text-center">
          <Button onClick={() => setLimit((l) => Math.min(500, l + PAGE))}>Show more</Button>
        </div>
      )}
    </>
  );
}

export function PostTable({ items, dateLabel = 'Date' }: { items: TargetDto[]; dateLabel?: string }) {
  const open = useOpenPost();
  const dates = useDates();
  return (
    <Card className="overflow-hidden">
      <table className="w-full table-fixed text-[13px]">
        <thead>
          <tr className="border-b text-left text-xs text-faint [&>th]:h-9 [&>th]:font-normal">
            <th className="w-[92px] pl-4">
              <span className="sr-only">Thumbnail</span>
            </th>
            <th>Title</th>
            <th className="w-[200px] max-md:hidden">Account</th>
            <th className="w-[176px] max-lg:hidden">{dateLabel}</th>
            <th className="w-[150px] max-sm:w-9">
              <span className="max-sm:sr-only">Status</span>
            </th>
            <th className="w-12">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((t) => {
            const at = momentOf(t);
            return (
              <tr key={t.id} className="cursor-pointer transition-colors hover:bg-hover/60" onClick={() => open(t.id)}>
                <td className="py-2.5 pl-4">
                  <PostThumb target={t} />
                </td>
                <td className="py-2.5 pr-4 pl-2">
                  <button className="block max-w-full truncate text-left font-medium" onClick={(e) => (e.stopPropagation(), open(t.id))}>
                    {t.title}
                  </button>
                  <p className={cn('mt-0.5 truncate text-xs', t.status === 'failed' ? 'text-bad' : 'text-faint')}>
                    <span className="md:hidden">{at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time set'} · {t.accountLabel}</span>
                    <span className={cn('max-md:hidden', t.metrics?.views != null && 'hidden')}>{t.status === 'failed' ? t.errorMessage : t.caption.split('\n').find((line) => line.trim() && line.trim() !== t.title) || ' '}</span>
                  </p>
                  <MiniStats target={t} />
                </td>
                <td className="py-2.5 pr-4 max-md:hidden">
                  <span className="flex items-center gap-2">
                    <PlatformIcon platform={t.platform} slot={t.accountSlot} />
                    <span className="truncate">{t.accountLabel}</span>
                  </span>
                </td>
                <td className="py-2.5 pr-4 text-muted tnum max-lg:hidden">{at ? <>{dates.day(at)}, {dates.time(at)}</> : <span className="text-faint">No time set</span>}</td>
                <td className="py-2.5">
                  <StatusBadge target={t} className="max-sm:text-[0px] max-sm:[&_svg]:size-4" />
                </td>
                <td className="py-2.5 pr-2 text-right">
                  <PostMenu target={t} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

export function PostGrid({ items }: { items: TargetDto[] }) {
  const open = useOpenPost();
  const dates = useDates();
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
      {items.map((t) => {
        const at = momentOf(t);
        return (
          <li key={t.id} className="group relative overflow-hidden rounded-xl border bg-surface transition-colors hover:border-line-strong">
            <PostThumb target={t} className="aspect-video h-auto w-full rounded-none border-0 border-b" />
            <div className="p-3">
              <button className="line-clamp-2 min-h-[2.6em] text-left text-[13px] leading-[1.3] font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
                {t.title}
              </button>
              <p className="mt-1.5 truncate text-xs text-faint">{t.accountLabel}</p>
              <p className="truncate text-xs text-faint tnum">{at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time set'}</p>
              <div className="mt-2 flex items-center justify-between">
                <StatusBadge target={t} />
                <PostMenu target={t} className="relative z-10 -mr-1.5" />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
