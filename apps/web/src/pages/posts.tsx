import type { TargetDto } from '@scc/shared';
import { zonedToUtcIso } from '@scc/shared';
import { Download, Layers, LayoutGrid, List, ListFilter, Rows3, Search, X } from 'lucide-react';
import { DateTime } from 'luxon';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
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
import { PostList } from '@/features/posts/list.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, plural, useDates } from '@/lib/format.ts';
import { useAccounts, useExport, useSystem, useTargets } from '@/lib/queries.ts';

const PAGE = 40;
/** As many as the server sends at once. */
const MOST = 1000;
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
  const exporting = useExport();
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
  const field = useRef<HTMLInputElement>(null);
  const { state, key } = useLocation() as { state: { find?: boolean } | null; key: string };
  useEffect(() => {
    if (state?.find) field.current?.focus();
  }, [state, key]);
  const filtered = ['search', 'platform', 'account', 'from', 'to'].some(get);
  const clear = () => setParams(tab === 'all' ? {} : { status: tab }, { replace: true });

  return (
    <>
      <PageHeader
        title="Posts"
        sub={data ? `${plural(data.total, 'post')}${filtered ? ' match' : tab === 'all' ? ' across your accounts' : ''}` : ' '}
        actions={
          <>
            {system?.storage.configured && (
              <Button asChild>
                <Link to="/bulk">
                  <Layers /> Bulk schedule
                </Link>
              </Button>
            )}
            <Button onClick={() => exporting.mutate()} loading={exporting.isPending}>
              <Download /> Export data
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="no-scrollbar -mx-4 overflow-x-auto px-4 max-sm:w-screen sm:mx-0 sm:px-0">
          <Segmented label="Show" value={tab} onChange={(status) => set({ status })} options={get('status') === 'cancelled' ? [...TABS, { value: 'cancelled', label: 'Cancelled' }] : TABS} />
        </div>
        <div className="relative min-w-36 flex-1 sm:max-w-60">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <Input ref={field} type="search" aria-label="Search title or caption" placeholder="Search posts" className="pl-9" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Button aria-expanded={more} className={cn('max-sm:px-3', more && 'bg-fill-strong')} onClick={() => setMore(!more)}>
          <ListFilter /> <span className="max-sm:sr-only">Filters</span>
        </Button>
        <div className={cn('order-last flex w-full flex-wrap items-center gap-2 max-sm:[&>button]:flex-1', !more && 'hidden')}>
        <Select className="w-auto min-w-36" aria-label="Platform" value={get('platform') || 'all'} onChange={(platform) => set({ platform, account: '' })} options={[{ value: 'all', label: 'All platforms' }, { value: 'youtube', label: 'YouTube', icon: <PlatformIcon platform="youtube" /> }, { value: 'instagram', label: 'Instagram', icon: <PlatformIcon platform="instagram" /> }]} />
        <Select
          className="w-auto max-w-60 min-w-36"
          aria-label="Account"
          value={get('account') || 'all'}
          onChange={(account) => set({ account })}
          options={[{ value: 'all', label: 'All accounts' }, ...(accounts ?? []).filter((a) => !get('platform') || a.platform === get('platform')).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon platform={a.platform} slot={a.slot} /> }))]}
        />
        <div className="flex items-center gap-1.5 max-sm:w-full max-sm:[&>input]:flex-1">
          <Input type="date" aria-label="From date" className="w-[142px]" value={get('from')} max={get('to') || undefined} onChange={(e) => set({ from: e.target.value, ...(get('to') && e.target.value > get('to') ? { to: e.target.value } : {}) })} />
          <span className="text-xs text-faint">to</span>
          <Input type="date" aria-label="To date" className="w-[142px]" value={get('to')} min={get('from') || undefined} onChange={(e) => set({ to: e.target.value, ...(e.target.value && e.target.value < get('from') ? { from: e.target.value } : {}) })} />
        </div>
        </div>
        {filtered && (
          <Button variant="ghost" onClick={clear}>
            <X /> Clear
          </Button>
        )}
        <Segmented
          className="ml-auto"
          label="Layout"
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
          <Card className="py-1.5">
            <PostList items={data.items} />
          </Card>
        )}
      </div>
      {data && data.total > data.items.length && limit < MOST && (
        <div className="mt-4 text-center">
          <Button onClick={() => setLimit((l) => Math.min(MOST, l + PAGE))}>Show more</Button>
        </div>
      )}
    </>
  );
}

/** The same posts as pictures. */
function PostGrid({ items }: { items: TargetDto[] }) {
  const open = useOpenPost();
  const dates = useDates();
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {items.map((t) => {
        const at = momentOf(t);
        return (
          <li key={t.id} className="group relative">
            <span className="relative block">
              <PostThumb target={t} className="aspect-[9/16] h-auto w-full rounded-lg transition-[filter] group-hover:brightness-110" />
              {t.metrics?.views != null && (
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 rounded-b-lg bg-gradient-to-t from-black/75 to-transparent px-2.5 pt-8 pb-2 text-xs font-semibold text-white">
                  {compact(t.metrics.views)} <span className="font-normal">views</span>
                </span>
              )}
            </span>
            <div className="mt-2.5 flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <button className="line-clamp-2 text-left text-[13px] leading-snug font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
                  {t.title}
                </button>
                <p className="mt-1 truncate text-xs text-faint">{at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time set'}</p>
                {t.status !== 'published' && <StatusBadge target={t} className="mt-1" />}
              </div>
              <PostMenu target={t} className="relative z-10 -mt-1 -mr-1.5" />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
