import type { AccountDto, Platform, SystemStatusDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { Activity, Ellipsis, ExternalLink, Pencil, Plug, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AccountAvatar, ConnectionStatus, handleOf, PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input } from '@/components/ui/fields.tsx';
import { Card, LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Confirm, Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { useCheck, useConnect, useDisconnect, useRemoveSlot, useRename, useSync } from '@/features/accounts/actions.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { compact, plural, useDates } from '@/lib/format.ts';
import { useAccounts, useAction, useSystem } from '@/lib/queries.ts';

export default function Accounts() {
  const { data: accounts, error, refetch } = useAccounts();
  const { data: system } = useSystem();
  const add = useAction((platform: Platform) => api.post('/accounts', { platform }), { success: 'Added. Connect it now.' });

  return (
    <>
      <PageHeader title="Accounts" />
      {error && !accounts ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : (
        <div className="space-y-8">
          {(['youtube', 'instagram'] as const).map((p) => (
            <section key={p} aria-label={PLATFORM_NAME[p]}>
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                  <PlatformIcon platform={p} /> {PLATFORM_NAME[p]}
                </h2>
                <Button variant="ghost" size="xs" onClick={() => add.mutate(p)} disabled={!accounts}>
                  <Plus /> Add account
                </Button>
              </div>
              {system && !system[p].configured && <NotConfigured platform={p} system={system} />}
              {!accounts ? (
                <Skeleton className="h-44 rounded-xl" />
              ) : (
                <Card className="divide-y">
                  {accounts
                    .filter((a) => a.platform === p)
                    .map((a) => (
                      <AccountRow key={a.id} account={a} ready={system?.[p].configured ?? true} />
                    ))}
                </Card>
              )}
            </section>
          ))}
          <p className="max-w-2xl text-xs leading-relaxed text-faint">
            You sign in on Google’s and Instagram’s own pages. This app never sees your passwords, and access keys are stored encrypted on the server. To connect a second YouTube channel, pick the other Google account or brand channel when Google asks. For Instagram, Meta shows all your accounts at once: tick both of them each time, and each one here takes its own.
          </p>
        </div>
      )}
    </>
  );
}

function NotConfigured({ platform, system }: { platform: Platform; system: SystemStatusDto }) {
  return (
    <Notice
      tone="busy"
      className="mb-3"
      action={
        <Button asChild size="xs">
          <Link to="/settings#system">What is missing</Link>
        </Button>
      }
    >
      {PLATFORM_NAME[platform]} connections are off until {plural(system[platform].missing.length, 'server setting')} {system[platform].missing.length === 1 ? 'is' : 'are'} added. You can still plan posts for these accounts. Connecting adds your earlier posts and their numbers.
    </Notice>
  );
}

function AccountRow({ account: a, ready }: { account: AccountDto; ready: boolean }) {
  const dates = useDates();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const check = useCheck();
  const sync = useSync();
  const removeSlot = useRemoveSlot();
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState<'disconnect' | 'remove' | null>(null);
  const off = a.status === 'disconnected';
  const broken = a.status === 'token_expired' || a.status === 'reauth_required' || a.status === 'publishing_unavailable';
  const known = a.name !== null;
  const leaving = connect.isPending || connect.isSuccess;

  return (
    <article className="px-5 py-4 max-sm:px-4" aria-label={a.label}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 lg:grid lg:grid-cols-[minmax(0,1.5fr)_84px_84px_minmax(0,1fr)_auto]">
        <div className="flex min-w-0 items-center gap-4 max-lg:flex-1">
          <AccountAvatar account={a} size={48} className={cn(off && 'opacity-55')} />
          <div className="min-w-0">
            <Link to={`/channels/${a.id}`} className="block truncate text-[15px] font-semibold hover:underline">
              {a.label}
            </Link>
            <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 text-xs text-muted">
              {handleOf(a) && <span className="truncate">{handleOf(a)}</span>}
              {!off && a.followersCount !== null && (
                <span className="whitespace-nowrap">
                  {compact(a.followersCount)} {a.platform === 'youtube' ? 'subscribers' : 'followers'}
                </span>
              )}
              <ConnectionStatus status={a.status} />
            </p>
          </div>
        </div>
        <div className="order-last grid w-full grid-cols-[1fr_1fr_2fr] gap-3 lg:contents">
          <Fact label="Posted">{a.publishedCount.toLocaleString('en-IN')}</Fact>
          <Fact label="Planned">{a.scheduledCount.toLocaleString('en-IN')}</Fact>
          <Fact label="Next post">{a.nextScheduledAt ? `${dates.day(a.nextScheduledAt)}, ${dates.time(a.nextScheduledAt)}` : <span className="text-faint">None</span>}</Fact>
        </div>
        <div className="flex items-center justify-end gap-1 lg:order-last">
          {(off || broken) && (
            <Button variant="primary" size="sm" loading={leaving} disabled={!ready} onClick={() => connect.mutate(a)}>
              {off && !known ? 'Connect' : 'Reconnect'}
            </Button>
          )}
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="iconSm" aria-label={`Actions for ${a.label}`}>
              <Ellipsis />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => setRenaming(true)}>
              <Pencil /> Rename
            </MenuItem>
            {!off && (
              <>
                <MenuItem onSelect={() => check.mutate(a)}>
                  <Activity /> Test connection
                </MenuItem>
                <MenuItem onSelect={() => sync.mutate(a)}>
                  <RefreshCw /> Sync now
                </MenuItem>
                <MenuItem disabled={!ready} onSelect={() => connect.mutate(a)}>
                  <Plug /> Reconnect
                </MenuItem>
              </>
            )}
            {a.profileUrl && (
              <MenuItem asChild>
                <a href={a.profileUrl} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open on {PLATFORM_NAME[a.platform]}
                </a>
              </MenuItem>
            )}
            <MenuSeparator />
            {off ? (
              <MenuItem danger onSelect={() => setConfirm('remove')}>
                <Trash2 /> Remove
              </MenuItem>
            ) : (
              <MenuItem danger onSelect={() => setConfirm('disconnect')}>
                <Unplug /> Disconnect
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
        </div>
      </div>

      {broken && a.statusReason && (
        <Notice tone={a.status === 'publishing_unavailable' ? 'busy' : 'bad'} className="mt-3">
          {a.statusReason}
        </Notice>
      )}

      <RenameDialog key={a.label} account={a} open={renaming} onOpenChange={setRenaming} />
      <Confirm
        open={confirm === 'disconnect'}
        onOpenChange={() => setConfirm(null)}
        title={`Disconnect ${a.label}?`}
        body={
          <>
            The saved access is deleted and {PLATFORM_NAME[a.platform]} is told to revoke it. History and drafts stay here.
            {a.scheduledCount > 0 && ' Posts set to go out automatically will fail unless you reconnect in time. Your own plans stay as they are.'}
          </>
        }
        action="Disconnect"
        danger
        onConfirm={() => disconnect.mutateAsync(a)}
      />
      <Confirm open={confirm === 'remove'} onOpenChange={() => setConfirm(null)} title={`Remove “${a.label}”?`} body="This works only for accounts without posts made in this app. You can add it again at any time." action="Remove" danger onConfirm={() => removeSlot.mutateAsync(a)} />
    </article>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <p className="text-xs text-faint">{label}</p>
    <p className="mt-0.5 truncate text-[13px] font-medium">{children}</p>
  </div>
);

function RenameDialog({ account, open, onOpenChange }: { account: AccountDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [label, setLabel] = useState(account.label);
  const rename = useRename();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rename account"
      description="Only changes the name shown in this app."
      className="sm:w-[min(420px,calc(100vw-32px))]"
      footer={
        <Button variant="primary" type="submit" form={`rename-${account.id}`} disabled={!label.trim()} loading={rename.isPending}>
          Save name
        </Button>
      }
    >
      <form
        id={`rename-${account.id}`}
        onSubmit={(e) => {
          e.preventDefault();
          // The new name starts this form over, so closing cannot be left to the form's own callback.
          rename.mutateAsync({ id: account.id, label: label.trim() }).then(() => onOpenChange(false), () => undefined);
        }}
      >
        <Field label="Name" hint={account.name && account.name !== label ? `${account.name} on ${PLATFORM_NAME[account.platform]}` : undefined}>
          {(ids) => <Input {...ids} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}
