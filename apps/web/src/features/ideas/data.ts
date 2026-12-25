import type { IdeaDto, IdeaInput, IdeaPatch } from '@scc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, messageOf } from '@/lib/api.ts';
import { queryClient } from '@/lib/queries.ts';

const KEY = ['ideas'];
const edit = (change: (list: IdeaDto[]) => IdeaDto[]) => queryClient.setQueryData<IdeaDto[]>(KEY, (list) => list && change(list));

export const useIdeas = () => useQuery({ queryKey: KEY, queryFn: () => api.get<IdeaDto[]>('/ideas') });

/** Changes show at once. If the server refuses one, the list is read again. */
export function useSaveIdea() {
  const settled = {
    onError: (err: unknown) => {
      toast.error(messageOf(err));
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  };
  const adding = useMutation({ mutationFn: (input: Partial<IdeaInput> & { title: string }) => api.post<IdeaDto>('/ideas', input), onSuccess: (idea) => edit((list) => [idea, ...list]), ...settled });
  const changing = useMutation({ mutationFn: ({ id, ...patch }: IdeaPatch & { id: string }) => api.patch<IdeaDto>(`/ideas/${id}`, patch), onSuccess: (idea) => edit((list) => list.map((i) => (i.id === idea.id ? idea : i))), ...settled });
  const removing = useMutation({ mutationFn: (id: string) => api.del(`/ideas/${id}`), ...settled });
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
  };
}
