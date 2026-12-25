import {
  type AccountDto,
  type AnalyticsDto,
  type LogDto,
  type MediaDto,
  type MeDto,
  type NotificationDto,
  type OverviewDto,
  type Page,
  type PostDto,
  type PostResultsDto,
  type RecentCaptionDto,
  type ResultsDto,
  type SystemStatusDto,
  type TargetDto,
  type TemplateDto,
  type UserSettings,
  DEFAULT_TIMEZONE,
} from '@scc/shared';
import { keepPreviousData, QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { api, ApiError, download, messageOf, toQuery } from './api.ts';
import { expect, type Expected } from './optimistic.ts';
import { useUi } from './ui-state.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Being signed out or misconfigured is an answer, not a hiccup.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && !(err instanceof ApiError && err.code === 'setup_required') && count < 2,
    },
  },
});

const ME = { queryKey: ['me'], queryFn: () => api.get<MeDto>('/me'), staleTime: 5 * 60_000 };
const ACCOUNTS = { queryKey: ['accounts'], queryFn: () => api.get<AccountDto[]>('/accounts') };
const OVERVIEW = { queryKey: ['overview'], queryFn: () => api.get<OverviewDto>('/overview') };
const SYSTEM = { queryKey: ['system'], queryFn: () => api.get<SystemStatusDto>('/system') };

/** Asks for what every signed-in page needs at once, instead of one after the other as the page builds up. */
export function preload() {
  if (/^\/(login|signup|forgot-password|reset-password|privacy|auth|oauth)(\/|$)/.test(window.location.pathname)) return;
  for (const query of [ME, ACCOUNTS, OVERVIEW, SYSTEM]) void queryClient.prefetchQuery<unknown>(query);
}

export const useMe = () => useQuery(ME);
export function useSettings(): UserSettings {
  const { data } = useMe();
  return data?.settings ?? FALLBACK;
}
const FALLBACK: UserSettings = {
  timezone: DEFAULT_TIMEZONE,
  theme: 'dark',
  weekStartsOn: 1,
  defaultTime: '18:00',
  reminderMinutes: 30,
  youtubeLeadMinutes: 60,
  lateGraceHours: 6,
  youtubeDefaults: { categoryId: '22', privacyStatus: 'public', madeForKids: false, notifySubscribers: true, containsSyntheticMedia: false },
  notificationPrefs: {},
};

/** Fast while something is publishing or about to, slow otherwise. */
function pace(items: TargetDto[] | undefined): number {
  const soon = Date.now() + 90_000;
  const active = items?.some(
    (t) =>
      ((t.status === 'uploading' || t.status === 'processing') && !t.handedOff) ||
      (t.status !== 'published' && t.status !== 'draft' && t.status !== 'cancelled' && t.status !== 'failed' && t.scheduledAt !== null && Date.parse(t.scheduledAt) < soon && !t.awaitingManualPost),
  );
  return active ? 4_000 : 30_000;
}

export interface TargetFilters {
  from?: string;
  to?: string;
  platform?: string;
  accountId?: string[];
  status?: string[];
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}
export const useTargets = (filters: TargetFilters, enabled = true) =>
  useQuery({
    queryKey: ['targets', filters],
    queryFn: ({ signal }) => api.get<Page<TargetDto>>(`/targets${toQuery({ ...filters })}`, signal),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => pace(q.state.data?.items),
    enabled,
  });
/** One long list, fetched a page at a time as the user asks for more. */
export function useTargetPages(filters: Omit<TargetFilters, 'limit' | 'offset'>, size: number) {
  const q = useInfiniteQuery({
    queryKey: ['targets', 'pages', size, filters],
    queryFn: ({ signal, pageParam }) => api.get<Page<TargetDto>>(`/targets${toQuery({ ...filters, limit: size, offset: pageParam })}`, signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.items.length === size && pages.length * size < last.total ? pages.length * size : undefined),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => pace(query.state.data?.pages.flatMap((p) => p.items)),
  });
  const { data } = q;
  // A post that appears while someone reads moves the others along, so the same one can come twice.
  const list = useMemo(() => data && { items: [...new Map(data.pages.flatMap((p) => p.items).map((t) => [t.id, t])).values()], total: data.pages.at(-1)!.total }, [data]);
  return { ...q, data: list };
}
export const useTarget = (id: string | null) =>
  useQuery({
    queryKey: ['target', id],
    queryFn: () => api.get<TargetDto>(`/targets/${id}`),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data ? pace([q.state.data]) : false),
  });
export const useTargetLogs = (id: string | null, version: string | undefined) =>
  useQuery({
    queryKey: ['logs', id, version],
    queryFn: () => api.get<LogDto[]>(`/targets/${id}/logs`),
    enabled: id !== null,
    placeholderData: keepPreviousData,
  });

export const useAccounts = () => useQuery({ ...ACCOUNTS, refetchInterval: 60_000 });
export const useOverview = () =>
  useQuery({ ...OVERVIEW, refetchInterval: (q) => pace(q.state.data?.next ? [q.state.data.next] : []) });
export const useDrafts = () => useQuery({ queryKey: ['drafts'], queryFn: () => api.get<PostDto[]>('/posts/drafts') });
export const usePost = (id: string | null) =>
  useQuery({ queryKey: ['post', id], queryFn: () => api.get<PostDto>(`/posts/${id}`), enabled: id !== null, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
export const useSystem = () => useQuery({ ...SYSTEM, refetchInterval: 60_000 });
export const useNotifications = () =>
  useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ items: NotificationDto[]; unread: number }>('/notifications'),
    refetchInterval: 20_000,
  });
export const useTemplates = () => useQuery({ queryKey: ['templates'], queryFn: () => api.get<TemplateDto[]>('/templates') });
export const useRecentCaptions = (enabled: boolean) =>
  useQuery({ queryKey: ['captions'], queryFn: () => api.get<RecentCaptionDto[]>('/captions/recent'), enabled });
export const useAnalytics = (q: { from: string; to: string; accountId?: string }) =>
  useQuery({ queryKey: ['analytics', q], queryFn: () => api.get<AnalyticsDto>(`/analytics${toQuery(q)}`), placeholderData: keepPreviousData });
export const useResults = (days: number) =>
  useQuery({ queryKey: ['results', days], queryFn: () => api.get<ResultsDto>(`/results?days=${days}`), placeholderData: keepPreviousData, staleTime: 60_000 });
/** `version` changes when new numbers arrive. */
export const usePostResults = (id: string, version: string | null) =>
  useQuery({ queryKey: ['post-results', id, version], queryFn: () => api.get<PostResultsDto>(`/targets/${id}/results`), placeholderData: (prev, q) => (q?.queryKey[1] === id ? prev : undefined) });

export interface MediaFilters {
  kind?: string;
  search?: string;
  used?: string;
  sort?: string;
  limit?: number;
}
export const useMedia = (filters: MediaFilters, enabled = true) =>
  useQuery({
    queryKey: ['media', filters],
    queryFn: ({ signal }) => api.get<Page<MediaDto>>(`/media${toQuery({ ...filters })}`, signal),
    placeholderData: keepPreviousData,
    enabled,
  });

const SCHEDULE_KEYS = ['targets', 'target', 'logs', 'post', 'drafts', 'overview', 'accounts', 'notifications', 'media', 'captions', 'coach', 'ideas'];
/** Call after anything that changes a post, so every page agrees. */
export const refreshSchedule = () =>
  Promise.all(SCHEDULE_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));

/**
 * A mutation that shows its error, and refreshes the schedule when it is done.
 * With `expected` the result is on screen at once, and is taken back if the server refuses.
 */
export function useAction<V, R>(fn: (v: V) => Promise<R>, options: { expected?: (v: V) => Expected; success?: string | ((r: R, v: V) => string | null); onSuccess?: (r: R, v: V) => void } = {}) {
  return useMutation({
    mutationFn: fn,
    onMutate: async (v) => ({ undo: options.expected && (await expect(queryClient, options.expected(v))) }),
    onSuccess: (r, v) => {
      const text = typeof options.success === 'function' ? options.success(r, v) : options.success;
      if (text) toast.success(text);
      options.onSuccess?.(r, v);
    },
    onError: (err, _, context) => {
      context?.undo?.();
      toast.error(messageOf(err));
    },
    onSettled: () => refreshSchedule(),
  });
}

export function useSaveSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<UserSettings>) => api.patch<UserSettings>('/settings', patch),
    onSuccess: (settings) => {
      client.setQueryData<MeDto>(['me'], (me) => (me ? { ...me, settings } : me));
      void client.invalidateQueries({ queryKey: ['overview'] });
    },
    onError: (err) => toast.error(messageOf(err)),
  });
}

/** Everything about the accounts and posts, as one Excel file. */
export function useExport() {
  return useMutation({
    mutationKey: ['export'],
    mutationFn: () => download('/export'),
    onSuccess: (name) => toast.success('Your data is saved.', { description: name }),
    onError: (err) => toast.error(messageOf(err)),
  });
}

/** Changes the look at once and remembers it on the server, so it is still there after a reload and on other devices. */
export function useChangeTheme(): (theme: UserSettings['theme']) => void {
  const save = useSaveSettings();
  const setTheme = useUi((s) => s.setTheme);
  return (theme) => {
    setTheme(theme);
    save.mutate({ theme });
  };
}
