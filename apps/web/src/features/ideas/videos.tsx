import type { AccountDto, IdeaDto, IdeaStage } from '@scc/shared';
import { Check, CheckCheck, Clapperboard, Ellipsis, Eye, EyeOff, Pencil, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AccountAvatar, PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Card, Empty } from '@/components/ui/misc.tsx';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tip } from '@/components/ui/overlays.tsx';
import { cn } from '@/lib/cn.ts';
import { duration, useDates } from '@/lib/format.ts';
import { useSaveIdea } from './data.ts';
import { listOf, meantFor, seriesOf, type Series, type Shown } from './lists.ts';
import { VideoDialog } from './video-dialog.tsx';

const SHOWN: Array<{ value: Shown; label: string; empty: string; hint: string }> = [
  { value: 'left', label: 'To upload', empty: 'Everything ready is up', hint: 'Videos that are finished and not uploaded yet show up here.' },
  { value: 'up', label: 'Uploaded', empty: 'Nothing uploaded yet', hint: 'Tick a video once it is up. Ones that are already on your accounts are found by their title.' },
  { value: 'making', label: 'In progress', empty: 'Nothing in progress', hint: 'Scripts and videos that are still being made.' },
  { value: 'hidden', label: 'Hidden', empty: 'Nothing hidden', hint: '' },
];
export const STAGE_NAME: Record<IdeaStage, string> = { idea: 'Script', making: 'Making', ready: 'Ready' };

/** Every video by series, and on which account it is up. */
export function Videos({ videos, accounts, onEdit, onImport }: { videos: IdeaDto[]; accounts: AccountDto[]; onEdit: (v: IdeaDto) => void; onImport: () => void }) {
  const [accountId, setAccountId] = useState<string>();
  const [shown, setShown] = useState<Shown>('left');
  const [openId, setOpenId] = useState<string | null>(null);
  const account = accounts.find((a) => a.id === accountId);
  const count = (s: Shown) => videos.filter((v) => listOf(v, account?.id) === s).length;
  const tabs = SHOWN.filter((s) => s.value !== 'hidden' || count('hidden') > 0 || shown === 'hidden');
  const current = SHOWN.find((s) => s.value === shown)!;
  const groups = seriesOf(videos)
    .map((s) => ({ ...s, all: s.videos, videos: s.videos.filter((v) => listOf(v, account?.id) === shown) }))
    .filter((s) => s.videos.length);
  const open = videos.find((v) => v.id === openId);

  if (!videos.length)
    return (
      <Card>
        <Empty icon={<Clapperboard />} title="No videos yet" action={<Button variant="primary" onClick={onImport}>Add my videos</Button>}>
          Copy one prompt into the chat where you make your videos, paste the answer here, and every series and part is listed.
        </Empty>
      </Card>
    );
  return (
    <>
      <div className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]" role="group" aria-label="Account">
        <Chip on={!account} onClick={() => setAccountId(undefined)}>
          <span className="pl-2.5">All accounts</span>
        </Chip>
        {accounts.map((a) => (
          <Chip key={a.id} on={account?.id === a.id} onClick={() => setAccountId(a.id)}>
            <AccountAvatar account={a} size={28} className={cn(account?.id === a.id && '[--under:var(--primary)]')} /> {a.label}
          </Chip>
        ))}
      </div>
      <div className="mb-5 overflow-x-auto [scrollbar-width:none]">
        <Segmented label="Show" className="max-sm:flex" value={shown} onChange={setShown} options={tabs.map((s) => ({ value: s.value, label: <>{s.label} <span className="text-faint">{count(s.value)}</span></> }))} />
      </div>
      {groups.length ? (
        <div className="space-y-4">
          {groups.map((s) => (
            <SeriesCard key={s.name} series={s} all={s.all} account={account} accounts={accounts} onOpen={setOpenId} onEdit={onEdit} />
          ))}
        </div>
      ) : (
        <Card>
          <Empty icon={shown === 'left' ? <CheckCheck /> : <Clapperboard />} title={current.empty}>
            {current.hint}
          </Empty>
        </Card>
      )}
      {open && <VideoDialog video={open} accounts={accounts} onClose={() => setOpenId(null)} onEdit={() => onEdit(open)} />}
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

function SeriesCard({ series: s, all, account, accounts, onOpen, onEdit }: { series: Series; all: IdeaDto[]; account?: AccountDto; accounts: AccountDto[]; onOpen: (id: string) => void; onEdit: (v: IdeaDto) => void }) {
  const save = useSaveIdea();
  const counted = all.filter((v) => listOf(v, account?.id) !== 'hidden');
  const up = counted.filter((v) => listOf(v, account?.id) === 'up').length;
  const hidden = s.videos.every((v) => v.hidden);
  const meant = accounts.filter((a) => (!account || a.id === account.id) && s.videos.some((v) => v.uploads.some((u) => u.accountId === a.id && u.state !== 'skip')));
  return (
    <Card aria-label={s.name}>
      <header className="flex items-center gap-3 py-3 pr-3 pl-5 max-sm:pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold">{s.name}</h2>
          {s.channel && <p className="truncate text-xs text-faint">{s.channel}</p>}
        </div>
        {counted.length > 0 && (
          <div className="flex items-center gap-2.5 text-xs text-muted">
            <span className="h-1 w-16 overflow-hidden rounded-full bg-fill max-sm:hidden" aria-hidden>
              <span className="block h-full rounded-full bg-good" style={{ width: `${(up / counted.length) * 100}%` }} />
            </span>
            {up} of {counted.length} up
          </div>
        )}
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="iconSm" aria-label={`Actions for ${s.name}`}>
              <Ellipsis />
            </Button>
          </MenuTrigger>
          <MenuContent>
            {meant.map((a) => {
              const left = s.videos.filter((v) => v.uploads.some((u) => u.accountId === a.id && u.state === 'todo'));
              return left.length > 0 && (
                <MenuItem key={a.id} onSelect={() => save.mark({ ids: left.map((v) => v.id), accountId: a.id, state: 'done' })}>
                  <CheckCheck /> All uploaded on {a.label} <PlatformIcon platform={a.platform} slot={a.slot} />
                </MenuItem>
              );
            })}
            <MenuItem onSelect={() => s.videos.forEach((v) => save.change(v.id, { hidden: !hidden }))}>{hidden ? <><Eye /> Show again</> : <><EyeOff /> Hide these</>}</MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <ul className="divide-y border-t">
        {s.videos.map((v) => (
          <VideoRow key={v.id} video={v} numbered={all.some((x) => x.part)} account={account} accounts={accounts} onOpen={() => onOpen(v.id)} onEdit={() => onEdit(v)} />
        ))}
      </ul>
    </Card>
  );
}

function VideoRow({ video: v, numbered, account, accounts, onOpen, onEdit }: { video: IdeaDto; numbered: boolean; account?: AccountDto; accounts: AccountDto[]; onOpen: () => void; onEdit: () => void }) {
  const save = useSaveIdea();
  const { version, seconds, youtubeTitle } = v.details;
  const facts = [v.stage !== 'ready' && STAGE_NAME[v.stage], seconds && duration(seconds), version].filter(Boolean).join(' · ');
  const uploads = meantFor(v, account?.id).flatMap((u) => accounts.filter((a) => a.id === u.accountId).map((a) => ({ ...u, account: a })));
  const mark = (accountId: string, state: 'done' | 'todo' | 'skip', said: string) => {
    const before = v.uploads.find((u) => u.accountId === accountId)!.state;
    save.mark({ ids: [v.id], accountId, state });
    toast.success(said, { action: { label: 'Undo', onClick: () => save.mark({ ids: [v.id], accountId, state: before }) } });
  };
  return (
    <li className="group relative flex items-center gap-3.5 py-2.5 pr-3 pl-5 transition-colors hover:bg-raised max-sm:gap-3 max-sm:pl-4">
      {numbered && <span className="w-5 shrink-0 text-center text-[13px] font-medium text-faint tabular-nums">{v.part}</span>}
      <button className="min-w-0 flex-1 text-left after:absolute after:inset-0" onClick={onOpen}>
        <span className="line-clamp-2 text-sm leading-snug font-medium sm:line-clamp-1">{v.title}</span>
        <span className="flex gap-2 text-xs text-faint">
          {youtubeTitle && <span className="min-w-0 truncate max-sm:hidden">{youtubeTitle}</span>}
          <span className="shrink-0">{facts}</span>
        </span>
      </button>
      <div className="relative z-10 flex shrink-0 items-center gap-1.5">
        {uploads.map((u) => (
          <UploadTick key={u.accountId} upload={u} account={u.account} wide={Boolean(account)} onChange={(done) => mark(u.accountId, done ? 'done' : 'todo', done ? `Uploaded on ${u.account.label}.` : `Not uploaded on ${u.account.label}.`)} />
        ))}
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="iconSm" aria-label={`Actions for ${v.title}`}>
              <Ellipsis />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={onEdit}>
              <Pencil /> Edit
            </MenuItem>
            {uploads.map((u) => (
              <MenuItem key={u.accountId} onSelect={() => mark(u.accountId, 'skip', `Not for ${u.account.label}.`)}>
                <EyeOff /> Not for {u.account.label} <PlatformIcon platform={u.account.platform} slot={u.account.slot} />
              </MenuItem>
            ))}
            <MenuItem onSelect={() => save.change(v.id, { hidden: !v.hidden })}>{v.hidden ? <><Eye /> Show again</> : <><EyeOff /> Hide</>}</MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={() => save.remove(v.id)}>
              <Trash2 /> Delete
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </li>
  );
}

function UploadTick({ upload: u, account: a, wide, onChange }: { upload: IdeaDto['uploads'][number]; account: AccountDto; wide: boolean; onChange: (done: boolean) => void }) {
  const dates = useDates();
  const done = u.state === 'done';
  const when = u.post && dates.day(u.post.at);
  const about = done ? (u.post ? (u.post.kind === 'published' ? `Uploaded, ${when}` : `Scheduled, ${when}`) : 'Uploaded') : u.post?.kind === 'planned' ? `Planned, ${when}` : 'Not uploaded yet';
  return (
    <Tip label={`${a.label}: ${about}`}>
      <button
        role="checkbox"
        aria-checked={done}
        aria-label={`Uploaded on ${a.label}`}
        onClick={() => onChange(!done)}
        className={cn('flex h-8 items-center gap-2 rounded-lg px-2 text-xs font-medium transition-colors max-sm:h-9', done ? 'bg-good-soft text-good' : 'bg-fill text-muted hover:bg-fill-strong hover:text-text')}
      >
        <PlatformIcon platform={a.platform} slot={a.slot} />
        {wide && <span className="max-sm:hidden">{about}</span>}
        <span className={cn('grid size-4 place-items-center rounded-[5px] border', done ? 'border-transparent bg-good text-bg' : 'border-line-strong')}>{done && <Check className="size-3 stroke-[3]" />}</span>
      </button>
    </Tip>
  );
}
