import { goodTimes, type CoachDto, type GoodTime, type JudgedPostDto } from '@scc/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { usePlan } from '@/features/plan/open.tsx';
import { api } from '@/lib/api.ts';
import { useDates } from '@/lib/format.ts';
import { useTargets } from '@/lib/queries.ts';

/** What works for each account, read from its own posts. It changes slowly. */
export const useCoach = (enabled = true) => useQuery({ queryKey: ['coach'], queryFn: () => api.get<CoachDto>('/coach'), staleTime: 5 * 60_000, enabled });

/** Free moments in the coming week when posts on these accounts tend to do best. */
export function useGoodTimes(accountIds: string[], enabled = true): GoodTime[] {
  const { timezone } = useDates();
  const { data: coach } = useCoach(enabled);
  const { data: planned } = useTargets({ status: ['scheduled'], accountId: accountIds, sort: 'scheduled_asc', limit: 100 }, enabled && accountIds.length > 0);
  const ids = accountIds.join();
  return useMemo(() => {
    if (!coach || !planned || !ids) return [];
    const timings = ids.split(',').map((id) => coach.accounts.find((a) => a.accountId === id)?.timing ?? null);
    return goodTimes(timings, { now: new Date(), zone: timezone, taken: planned.items.flatMap((t) => t.scheduledAt ?? []) });
  }, [coach, planned, ids, timezone]);
}

/** "4.2×", "2×", "12×". */
export const times = (n: number) => `${Number(n.toFixed(n >= 10 ? 0 : 1))}×`;

/** Opens a plan for the other account with the text already in it. */
export function useCarry(): (post: JudgedPostDto & { toAccountId: string }) => void {
  const plan = usePlan((s) => s.open);
  return (p) => plan({ title: p.title, notes: p.caption, accounts: [p.toAccountId] });
}
