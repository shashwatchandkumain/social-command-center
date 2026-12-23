import { CircleCheck, LayoutGrid, List } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented, Select } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, PageHeader, SkeletonRows } from '@/components/ui/misc.tsx';
import { PostRow } from '@/features/posts/row.tsx';
import { plural, useDates } from '@/lib/format.ts';
import { useAccounts, useTargets } from '@/lib/queries.ts';
import { PostGrid } from './posts.tsx';

export default function Published() {
  const [params, setParams] = useSearchParams();
  const account = params.get('account') ?? 'all';
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [limit, setLimit] = useState(40);
  const dates = useDates();
  const { data: accounts } = useAccounts();
  const { data, error, refetch } = useTargets({ status: ['published'], accountId: account === 'all' ? [] : [account], sort: 'published_desc', limit });

  const months = new Map<string, typeof items>();
  const items = data?.items ?? [];
  for (const t of items) {
    const key = dates.key(t.publishedAt!).slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), t]);
  }
  return (
    <>
      <PageHeader
        title="Published Posts"
        sub={data ? `${plural(data.total, 'post')}. Posts made outside this app are imported from connected accounts.` : ' '}
        actions={
          <>
            <Select
              className="w-auto min-w-36"
              aria-label="Account"
              value={account}
              onChange={(v) => setParams(v === 'all' ? {} : { account: v }, { replace: true })}
              options={[{ value: 'all', label: 'All accounts' }, ...(accounts ?? []).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon platform={a.platform} slot={a.slot} /> }))]}
            />
            <Segmented label="Layout" value={view} onChange={setView} options={[{ value: 'list', label: <List />, title: 'List' }, { value: 'grid', label: <LayoutGrid />, title: 'Grid' }]} />
          </>
        }
      />
      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data ? (
        <Card>
          <SkeletonRows rows={8} />
        </Card>
      ) : !items.length ? (
        <Card>
          <Empty icon={<CircleCheck />} title="Nothing published yet">
            A post is listed here only after YouTube or Instagram confirms it is live, with a link to it.
          </Empty>
        </Card>
      ) : view === 'grid' ? (
        <PostGrid items={items} />
      ) : (
        <div className="space-y-4">
          {[...months.values()].map((posts) => (
            <Card key={posts[0]!.id} className="overflow-hidden">
              <h2 className="border-b px-4 py-2.5 text-[13px] font-semibold">{new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: dates.timezone }).format(new Date(posts[0]!.publishedAt!))}</h2>
              <div className="divide-y">
                {posts.map((t) => (
                  <PostRow
                    key={t.id}
                    target={t}
                    when={
                      <>
                        {dates.day(t.publishedAt!)}, {dates.time(t.publishedAt!)}
                        {t.publishedVia === 'manual' && <span className="ml-1.5">· posted by hand</span>}
                        {t.publishedVia === 'imported' && <span className="ml-1.5">· made outside this app</span>}
                      </>
                    }
                    showStatus={false}
                  />
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
      {data && data.total > items.length && (
        <div className="mt-4 text-center">
          <Button onClick={() => setLimit((l) => Math.min(500, l + 40))}>Show more</Button>
        </div>
      )}
    </>
  );
}
