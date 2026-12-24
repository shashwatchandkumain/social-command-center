import type { AccountDto, AccountStatus } from '@scc/shared';
import { ACCOUNT_STATUS_LABEL, PLATFORM_NAME } from '@scc/shared';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api.ts';
import { plural } from '@/lib/format.ts';
import { queryClient, useAction } from '@/lib/queries.ts';

/** Leaves for Google or Instagram. The browser comes back to /oauth/:platform/callback. */
export const useConnect = () => useAction((a: AccountDto) => api.post<{ url: string }>(`/accounts/${a.id}/connect`), { onSuccess: ({ url }) => window.location.assign(url) });
export const useDisconnect = () =>
  useAction((a: AccountDto) => api.post<{ affected: number }>(`/accounts/${a.id}/disconnect`), {
    success: ({ affected }, a) => `${a.label} is disconnected.${affected ? ` ${plural(affected, 'scheduled post')} will fail unless you reconnect.` : ''}`,
  });
export const useCheck = () =>
  useAction((a: AccountDto) => api.post<{ status: AccountStatus }>(`/accounts/${a.id}/check`), {
    onSuccess: ({ status }, a) => (status === 'connected' ? toast.success(`${a.label} is working.`) : toast.error(`${a.label}: ${ACCOUNT_STATUS_LABEL[status]}`, { id: `account-${a.id}` })),
  });
export const useSync = () =>
  useAction((a: AccountDto) => api.post(`/accounts/${a.id}/sync`), {
    success: (_, a) => `Fetching profile, posts and numbers from ${PLATFORM_NAME[a.platform]}.`,
    onSuccess: () => setTimeout(() => void queryClient.invalidateQueries(), 8_000),
  });
export const useRename = () => useAction(({ id, label }: { id: string; label: string }) => api.patch(`/accounts/${id}`, { label }), { success: 'Name saved.' });
export const useRemoveSlot = () => useAction((a: AccountDto) => api.del(`/accounts/${a.id}`), { success: 'Slot removed.' });

/** An account that may not publish can still show its posts and numbers. */
export const readable = (a: AccountDto) => a.status === 'connected' || a.status === 'publishing_unavailable';

const FRESH = ['results', 'post-results', 'analytics', 'targets', 'target', 'accounts', 'overview', 'notifications'];
/** The numbers arrive over the next minute, so the page looks again a few times. */
const lookAgain = () => {
  for (const wait of [6_000, 20_000, 60_000]) setTimeout(() => FRESH.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] })), wait);
};
const syncAll = (accounts: AccountDto[]) => Promise.all(accounts.map((a) => api.post(`/accounts/${a.id}/sync`)));

/** Fetches posts and numbers for every connected account in the list. */
export const useRefresh = (accounts: AccountDto[] | undefined) =>
  useAction(
    async () => {
      const connected = (accounts ?? []).filter(readable);
      await syncAll(connected);
      return connected.length;
    },
    { success: (n) => (n ? 'Fetching your latest posts and numbers. This takes a minute.' : 'Connect an account first.'), onSuccess: lookAgain },
  );

let asked = false;
/** Opening the app brings old data up to date without being asked, once per visit. A sleeping server cannot do it on its own. */
export function useFreshOnOpen(accounts: AccountDto[] | undefined) {
  useEffect(() => {
    if (!accounts || asked) return;
    asked = true;
    const old = accounts.filter((a) => readable(a) && a.lastSyncedAt && Date.now() - Date.parse(a.lastSyncedAt) > 3_600_000);
    if (old.length) syncAll(old).then(lookAgain, () => undefined);
  }, [accounts]);
}
