import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Trends } from '@/features/results/trends.tsx';
import { Videos } from '@/features/results/videos.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';
import { queryClient, useAccounts, useAction } from '@/lib/queries.ts';

const NUMBERS = ['results', 'post-results', 'analytics', 'targets', 'target', 'accounts'];

export default function Analytics() {
  const [params, setParams] = useSearchParams();
  const { data: accounts, error, refetch } = useAccounts();
  const trends = params.get('show') === 'trends';
  const account = accounts?.find((a) => a.id === params.get('account'));
  const change = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const sync = useAction(
    async () => {
      const connected = (accounts ?? []).filter((a) => a.status === 'connected' && (!account || a.id === account.id));
      await Promise.all(connected.map((a) => api.post(`/accounts/${a.id}/sync`)));
      return connected.length;
    },
    {
      success: (n) => (n ? 'Fetching the latest numbers. This takes a minute.' : 'Connect an account first.'),
      onSuccess: () => {
        for (const wait of [6_000, 20_000, 60_000]) setTimeout(() => NUMBERS.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] })), wait);
      },
    },
  );
  const last = (account ? [account] : (accounts ?? [])).map((a) => a.lastSyncedAt).filter((v) => v !== null).sort().at(-1);

  return (
    <>
      <PageHeader
        title="Analytics"
        sub={last ? `From YouTube and Instagram, updated ${ago(last)}` : 'Numbers come directly from YouTube and Instagram.'}
        actions={
          <>
            <Segmented
              label="View"
              value={trends ? 'trends' : 'posts'}
              onChange={(v) => change('show', v === 'trends' ? v : null)}
              options={[
                { value: 'posts', label: 'Posts' },
                { value: 'trends', label: 'Trends' },
              ]}
            />
            <Button onClick={() => sync.mutate(undefined)} loading={sync.isPending} disabled={!accounts?.some((a) => a.status !== 'disconnected')}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />
      {error && !accounts ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !accounts ? (
        <Skeleton className="h-80 w-full rounded-xl" />
      ) : (
        <>
          <div className="no-scrollbar -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Account">
            <Chip on={!account} onClick={() => change('account', null)}>
              <span className="pl-1.5">All accounts</span>
            </Chip>
            {accounts.map((a) => (
              <Chip key={a.id} on={account?.id === a.id} onClick={() => change('account', a.id)}>
                <AccountAvatar account={a} size={24} /> {a.label}
              </Chip>
            ))}
          </div>
          {trends ? <Trends accounts={accounts} account={account} /> : <Videos key={account?.id} accounts={accounts} account={account} />}
        </>
      )}
    </>
  );
}

const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button
    aria-pressed={on}
    onClick={onClick}
    className={cn('flex h-9 shrink-0 items-center gap-2 rounded-full border py-1 pr-3 pl-1.5 text-xs font-medium transition-colors', on ? 'border-text bg-raised' : 'border-line text-muted hover:border-line-strong hover:text-text')}
  >
    {children}
  </button>
);
