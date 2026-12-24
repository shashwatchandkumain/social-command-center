import type { AccountDto, AccountStatus } from '@scc/shared';
import { ACCOUNT_STATUS_LABEL, PLATFORM_NAME } from '@scc/shared';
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
