import type { IdeaDto, IdeaInput, IdeaPatch, ImportedDto, UploadMark, UploadState, VideoInput } from '@scc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { plural } from '@/lib/format.ts';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api.ts';
import { queryClient, refreshSchedule } from '@/lib/queries.ts';

const KEY = ['ideas'];
const edit = (change: (list: IdeaDto[]) => IdeaDto[]) => queryClient.setQueryData<IdeaDto[]>(KEY, (list) => list && change(list));
const again = () => queryClient.invalidateQueries({ queryKey: KEY });

export const useIdeas = () => useQuery({ queryKey: KEY, queryFn: () => api.get<IdeaDto[]>('/ideas') });

/** Changes show at once. If the server refuses one, the list is read again. */
export function useSaveIdea() {
  const settled = {
    onError: (err: unknown) => {
      toast.error(messageOf(err));
      void again();
    },
  };
  // An answer to a question asked before the change would undo it on screen, so it is dropped, and asked again after the last change.
  const change = {
    mutationKey: KEY,
    onMutate: () => queryClient.cancelQueries({ queryKey: KEY }),
    onSettled: () => (queryClient.isMutating({ mutationKey: KEY }) === 1 ? again() : undefined),
    ...settled,
  };
  const adding = useMutation({ mutationFn: (input: Partial<IdeaInput> & { title: string }) => api.post<IdeaDto>('/ideas', input), onSuccess: (idea) => edit((list) => [idea, ...list]), ...settled });
  const changing = useMutation({ mutationFn: ({ id, ...patch }: IdeaPatch & { id: string }) => api.patch<IdeaDto>(`/ideas/${id}`, patch), ...change });
  const removing = useMutation({ mutationFn: (id: string) => api.del(`/ideas/${id}`), ...change });
  const marking = useMutation({ mutationFn: (mark: UploadMark) => api.post<{ marked: number }>('/ideas/uploads', mark), ...change });
  const mark = (m: UploadMark) => {
    const ids = new Set(m.ids);
    edit((list) => list.map((i) => (ids.has(i.id) ? { ...i, uploads: i.uploads.map((u) => (u.accountId === m.accountId ? { ...u, state: m.state } : u)) } : i)));
    marking.mutate(m);
  };
  // A plan on the calendar is ticked off there as well.
  const settling = useMutation({ mutationFn: ({ posts, done }: { posts: string[]; done: boolean }) => Promise.all(posts.map((id) => api.post(`/targets/${id}/${done ? 'mark-posted' : 'reopen'}`, {}))), onSettled: refreshSchedule, onError: settled.onError });
  return {
    saving: adding.isPending,
    add: (input: Partial<IdeaInput> & { title: string }, done?: () => void) => input.title.trim() && adding.mutate(input, { onSuccess: () => done?.() }),
    change: (id: string, patch: IdeaPatch) => {
      edit((list) => list.map((i) => (i.id === id ? { ...i, ...patch, details: { ...i.details, ...patch.details } } : i)));
      changing.mutate({ id, ...patch });
    },
    remove: (id: string) => {
      edit((list) => list.filter((i) => i.id !== id));
      removing.mutate(id);
    },
    mark,
    /** Says where videos stand on some accounts, with a way back. */
    say: (videos: IdeaDto[], accounts: Array<{ id: string; label: string }>, state: UploadState) => {
      const undo: Array<() => void> = [];
      const changed = new Set<string>();
      for (const a of accounts) {
        const all = videos.flatMap((v) => v.uploads.filter((u) => u.accountId === a.id && u.state !== state).map((u) => ({ id: v.id, state: u.state, plan: u.post?.kind === 'planned' ? u.post.id : null })));
        // Something planned stays wanted until the plan is gone.
        const some = state === 'skip' ? all.filter((u) => !u.plan) : all;
        if (!some.length) continue;
        some.forEach((u) => changed.add(u.id));
        mark({ ids: some.map((u) => u.id), accountId: a.id, state });
        for (const before of ['todo', 'done', 'skip'] as const) {
          const ids = some.filter((u) => u.state === before).map((u) => u.id);
          if (ids.length) undo.push(() => mark({ ids, accountId: a.id, state: before }));
        }
        const posts = state === 'done' ? some.flatMap((u) => u.plan ?? []) : [];
        if (posts.length) {
          settling.mutate({ posts, done: true });
          undo.push(() => settling.mutate({ posts, done: false }));
        }
      }
      if (!changed.size) return void toast('Nothing to change. What is planned stays until you remove the plan.');
      const what = videos.length === 1 ? '' : `${plural(changed.size, 'video')} `;
      const where = accounts.map((a) => a.label).join(', ');
      const said = { done: `uploaded on ${where}.`, todo: `not uploaded on ${where}.`, skip: `not for ${where}.` }[state];
      toast.success((what + said).replace(/^./, (x) => x.toUpperCase()), { action: { label: 'Undo', onClick: () => undo.forEach((f) => f()) } });
    },
  };
}

export const useImport = () => useMutation({ mutationFn: (videos: VideoInput[]) => api.post<ImportedDto>('/ideas/import', { videos }), onSuccess: again });
