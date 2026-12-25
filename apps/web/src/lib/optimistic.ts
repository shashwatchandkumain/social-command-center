import type { OverviewDto, Page, TargetDto } from '@scc/shared';
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';

type List = Page<TargetDto> | InfiniteData<Page<TargetDto>>;
/** What will be true of a post once the server agrees. Null: it is gone. */
export type Expected = { id: string; change: Partial<TargetDto> | null };

function applyTo(page: Page<TargetDto>, { id, change }: Expected): Page<TargetDto> {
  if (!page.items.some((t) => t.id === id)) return page;
  return change ? { ...page, items: page.items.map((t) => (t.id === id ? { ...t, ...change } : t)) } : { items: page.items.filter((t) => t.id !== id), total: page.total - 1 };
}

/** Shows a change everywhere before the server has answered. Returns the way back. */
export async function expect(client: QueryClient, expected: Expected): Promise<() => void> {
  // An answer already on its way would bring the old state back for a moment.
  await Promise.all([client.cancelQueries({ queryKey: ['targets'] }), client.cancelQueries({ queryKey: ['target', expected.id] }), client.cancelQueries({ queryKey: ['overview'] })]);
  const before: Array<[QueryKey, unknown]> = [
    [['overview'], client.getQueryData(['overview'])],
    ...client.getQueriesData({ queryKey: ['targets'] }),
    [['target', expected.id], client.getQueryData(['target', expected.id])],
  ];
  client.setQueriesData<List>({ queryKey: ['targets'] }, (list) => list && ('pages' in list ? { ...list, pages: list.pages.map((p) => applyTo(p, expected)) } : applyTo(list, expected)));
  if (expected.change) client.setQueryData<TargetDto>(['target', expected.id], (t) => t && { ...t, ...expected.change });
  // Whatever was done, the post no longer waits to be posted by hand.
  client.setQueryData<OverviewDto>(['overview'], (o) => o && { ...o, due: o.due.filter((t) => t.id !== expected.id) });
  return () => before.forEach(([key, data]) => data !== undefined && client.setQueryData(key, data));
}
