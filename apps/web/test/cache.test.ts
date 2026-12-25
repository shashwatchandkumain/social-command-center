import type { OverviewDto, Page, TargetDto } from '@scc/shared';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expect as show } from '../src/lib/optimistic.ts';
import { forget, remember, restore } from '../src/lib/saved.ts';

const post = (id: string, over: Partial<TargetDto> = {}) => ({ id, title: id, status: 'scheduled', ...over }) as TargetDto;
const page = (...items: TargetDto[]): Page<TargetDto> => ({ items, total: items.length });

describe('Showing a change before the server has answered', () => {
  function filled() {
    const client = new QueryClient();
    client.setQueryData(['targets', { status: ['scheduled'] }], page(post('a'), post('b')));
    client.setQueryData(['targets', 'pages', 2, {}], { pages: [page(post('c')), page(post('a'))], pageParams: [0, 2] });
    client.setQueryData(['target', 'a'], post('a'));
    client.setQueryData(['overview'], { due: [post('a'), post('b')] } as OverviewDto);
    return client;
  }
  const everything = (c: QueryClient) => c.getQueryCache().getAll().map((q) => q.state.data);

  it('changes the post in every list and in its own panel, and can take it all back', async () => {
    const client = filled();
    const undo = await show(client, { id: 'a', change: { status: 'published' } });
    expect(client.getQueryData<Page<TargetDto>>(['targets', { status: ['scheduled'] }])!.items.map((t) => t.status)).toEqual(['published', 'scheduled']);
    expect(client.getQueryData<{ pages: Page<TargetDto>[] }>(['targets', 'pages', 2, {}])!.pages[1]!.items[0]!.status).toBe('published');
    expect(client.getQueryData<TargetDto>(['target', 'a'])!.status).toBe('published');
    expect(client.getQueryData<OverviewDto>(['overview'])!.due.map((t) => t.id)).toEqual(['b']);
    undo();
    expect(everything(client)).toEqual(everything(filled()));
  });

  it('takes a deleted post off the lists and counts one less', async () => {
    const client = filled();
    await show(client, { id: 'a', change: null });
    expect(client.getQueryData(['targets', { status: ['scheduled'] }])).toEqual(page(post('b')));
  });
});

describe('Remembering the last visit', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('__BUILD__', 'one');
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  const visited = () => {
    const client = new QueryClient();
    client.setQueryData(['me'], { id: 'u' });
    client.setQueryData(['targets', {}], page(post('a')));
    client.setQueryData(['logs', 'a'], ['private']);
    return client;
  };
  const next = () => {
    const client = new QueryClient();
    restore(client);
    return client;
  };

  it('starts the next visit with what was on screen, and asks for it again', () => {
    remember(visited());
    const client = next();
    expect(client.getQueryData(['targets', {}])).toEqual(page(post('a')));
    expect(client.getQueryCache().find({ queryKey: ['me'] })!.isStaleByTime(60_000)).toBe(true);
    expect(client.getQueryData(['logs', 'a'])).toBeUndefined();
  });

  it('keeps nothing after signing out, when the server lets the user in no longer, or after an update', async () => {
    remember(visited());
    remember(new QueryClient());
    expect(store.size).toBe(0);

    const refused = visited();
    await refused.fetchQuery({ queryKey: ['me'], queryFn: () => Promise.reject(new Error('401')), retry: false }).catch(() => undefined);
    remember(refused);
    expect(store.size).toBe(0);

    remember(visited());
    vi.stubGlobal('__BUILD__', 'two');
    expect(next().getQueryData(['me'])).toBeUndefined();
    expect(store.size).toBe(0);

    store.set('scc-last-seen', '{broken');
    expect(() => next()).not.toThrow();
    forget();
  });
});
