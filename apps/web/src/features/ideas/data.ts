import type { IdeaDto, IdeaInput, IdeaPatch, ImportedDto, UploadMark, VideoInput } from '@scc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api.ts';
import { queryClient } from '@/lib/queries.ts';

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
  return {
    saving: adding.isPending,
    add: (input: Partial<IdeaInput> & { title: string }, done?: () => void) => input.title.trim() && adding.mutate(input, { onSuccess: () => done?.() }),
    change: (id: string, patch: IdeaPatch) => {
      edit((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
      changing.mutate({ id, ...patch });
    },
    remove: (id: string) => {
      edit((list) => list.filter((i) => i.id !== id));
      removing.mutate(id);
    },
    mark: (mark: UploadMark) => {
      const ids = new Set(mark.ids);
      edit((list) => list.map((i) => (ids.has(i.id) ? { ...i, uploads: i.uploads.map((u) => (u.accountId === mark.accountId ? { ...u, state: mark.state } : u)) } : i)));
      marking.mutate(mark);
    },
  };
}

export const useImport = () => useMutation({ mutationFn: (videos: VideoInput[]) => api.post<ImportedDto>('/ideas/import', { videos }), onSuccess: again });
