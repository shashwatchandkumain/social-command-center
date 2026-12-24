import type { AccountDto, Platform, SystemStatusDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { Activity, Ellipsis, ExternalLink, Pencil, Plug, Plus, RefreshCw, Trash2, Unplug } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AccountAvatar, ConnectionStatus, PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input } from '@/components/ui/fields.tsx';
import { Card, LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Confirm, Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { useCheck, useConnect, useDisconnect, useRemoveSlot, useRename, useSync } from '@/features/accounts/actions.tsx';
import { PlanButton } from '@/features/plan/open.tsx';
import { api } from '@/lib/api.ts';
import { ago, compact, plural, useDates } from '@/lib/format.ts';
import { useAccounts, useAction, useSystem } from '@/lib/queries.ts';

export default function Accounts() {
  const { data: accounts, error, refetch } = useAccounts();
  const { data: system } = useSystem();
  const add = useAction((platform: Platform) => api.post('/accounts', { platform }), { success: 'Slot added.' });

  return (
    <>
      <PageHeader title="Accounts" sub="Each account has its own sign-in, schedule and history." />
      {error && !accounts ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : (
        <div className="space-y-8">
          {(['youtube', 'instagram'] as const).map((p) => (
            <section key={p} aria-label={PLATFORM_NAME[p]}>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                  <PlatformIcon platform={p} /> {PLATFORM_NAME[p]}
                </h2>
                <Button variant="ghost" size="xs" onClick={() => add.mutate(p)} disabled={!accounts}>
                  <Plus /> Add slot
                </Button>
              </div>
              {system && !system[p].configured && <NotConfigured platform={p} system={system} />}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {!accounts ? [0, 1].map((i) => <Skeleton key={i} className="h-52 rounded-xl" />) : accounts.filter((a) => a.platform === p).map((a) => <AccountCard key={a.id} account={a} ready={system?.[p].configured ?? true} />)}
              </div>
            </section>
          ))}
          <p className="max-w-2xl text-xs leading-relaxed text-faint">
            You sign in on Google’s and Instagram’s own pages. This app never sees your passwords, and access keys are stored encrypted on the server. To connect a second YouTube channel, pick the other Google account or brand channel when Google asks. For Instagram, Meta shows all your accounts at once: tick both of them each time, and every slot takes its own.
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

function AccountCard({ account: a, ready }: { account: AccountDto; ready: boolean }) {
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
    <Card className="flex flex-col">
      <div className="flex items-start gap-3.5 p-4 pb-3">
        <AccountAvatar account={a} size={48} />
        <div className="min-w-0 flex-1">
          <Link to={`/channels/${a.id}`} className="block truncate text-sm font-semibold tracking-tight hover:underline">
            {a.label}
          </Link>
          <p className="truncate text-[13px] text-muted">
            {known ? a.name : 'Not connected yet'}
            {a.username && <span className="text-faint"> {a.username.startsWith('@') ? a.username : `@${a.username}`}</span>}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <ConnectionStatus status={a.status} />
            {known && a.accountType && <span className="text-xs text-faint">{a.accountType}</span>}
            {!off && a.followersCount !== null && (
              <span className="text-xs text-faint tnum">
                {compact(a.followersCount)} {a.platform === 'youtube' ? 'subscribers' : 'followers'}
              </span>
            )}
          </div>
        </div>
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
                <Trash2 /> Remove slot
              </MenuItem>
            ) : (
              <MenuItem danger onSelect={() => setConfirm('disconnect')}>
                <Unplug /> Disconnect
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
      </div>

      {broken && a.statusReason && (
        <Notice tone={a.status === 'publishing_unavailable' ? 'busy' : 'bad'} className="mx-4 mb-3">
          {a.statusReason}
        </Notice>
      )}

      <dl className="mt-auto grid grid-cols-3 border-t text-[13px] [&>div]:px-4 [&>div]:py-3 [&>div+div]:border-l">
        <div>
          <dt className="text-xs text-faint">Planned</dt>
          <dd className="mt-0.5 text-lg leading-6 font-semibold">{a.scheduledCount}</dd>
        </div>
        <div>
          <dt className="text-xs text-faint">Published</dt>
          <dd className="mt-0.5 text-lg leading-6 font-semibold">{a.publishedCount}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-faint">Next post</dt>
          <dd className="mt-0.5 truncate leading-6 tnum">{a.nextScheduledAt ? `${dates.day(a.nextScheduledAt)}, ${dates.time(a.nextScheduledAt)}` : <span className="text-faint">None</span>}</dd>
        </div>
      </dl>
      <div className="flex items-center gap-2 border-t px-4 py-3">
        {off || broken ? (
          <Button variant="primary" size="sm" loading={leaving} disabled={!ready} onClick={() => connect.mutate(a)}>
            <Plug /> {off && !known ? 'Connect account' : 'Reconnect'}
          </Button>
        ) : (
          <PlanButton size="sm" request={{ accounts: [a.id] }} />
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link to={`/channels/${a.id}`}>View posts</Link>
        </Button>
        <span className="ml-auto text-xs text-faint">{a.lastSyncedAt && !off ? `Synced ${ago(a.lastSyncedAt)}` : ''}</span>
      </div>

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
      <Confirm open={confirm === 'remove'} onOpenChange={() => setConfirm(null)} title={`Remove the slot “${a.label}”?`} body="This works only for slots without posts made in this app. You can add a new slot at any time." action="Remove slot" danger onConfirm={() => removeSlot.mutateAsync(a)} />
    </Card>
  );
}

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
          rename.mutate({ id: account.id, label: label.trim() }, { onSuccess: () => onOpenChange(false) });
        }}
      >
        <Field label="Name" hint={account.name && account.name !== label ? `${account.name} on ${PLATFORM_NAME[account.platform]}` : undefined}>
          {(ids) => <Input {...ids} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}
