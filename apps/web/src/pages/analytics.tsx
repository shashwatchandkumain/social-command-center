import { Download, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { useRefresh } from '@/features/accounts/actions.tsx';
import { Trends } from '@/features/results/trends.tsx';
import { Videos } from '@/features/results/videos.tsx';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';
import { useAccounts, useExport } from '@/lib/queries.ts';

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
  const exporting = useExport();
  const sync = useRefresh(account ? [account] : accounts);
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
                { value: 'posts', label: 'Overview' },
                { value: 'trends', label: 'By account' },
              ]}
            />
            <Button size="icon" aria-label="Export data" title="Export data" onClick={() => exporting.mutate()} loading={exporting.isPending}>
              {!exporting.isPending && <Download />}
            </Button>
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
          <div className="no-scrollbar -mx-4 mb-5 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Account">
            <Chip on={!account} onClick={() => change('account', null)}>
              <span className="pl-2.5">All accounts</span>
            </Chip>
            {accounts.map((a) => (
              <Chip key={a.id} on={account?.id === a.id} onClick={() => change('account', a.id)}>
                <AccountAvatar account={a} size={28} className={cn(account?.id === a.id && '[--under:var(--primary)]')} /> {a.label}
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
    className={cn('flex h-10 shrink-0 items-center gap-2.5 rounded-full py-1 pr-4 pl-1.5 text-[13px] font-medium transition-colors', on ? 'bg-primary text-on-primary' : 'text-muted hover:bg-hover hover:text-text')}
  >
    {children}
  </button>
);
