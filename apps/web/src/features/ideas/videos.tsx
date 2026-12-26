import { NO_SERIES, type AccountDto, type IdeaDto, type IdeaStage } from '@scc/shared';
import { ArrowRight, Ban, CalendarClock, CalendarPlus, Check, CheckCheck, Circle, Ellipsis, Eye, EyeOff, Pencil, Trash2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AccountAvatar, PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Checkbox } from '@/components/ui/fields.tsx';
import { Card } from '@/components/ui/misc.tsx';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { cn } from '@/lib/cn.ts';
import { duration, plural, useDates } from '@/lib/format.ts';
import { useSaveIdea } from './data.ts';
import { leftOn, listOf, meantFor, seriesOf, type Series, type Shown } from './lists.ts';

export const STAGE_NAME: Record<IdeaStage, string> = { idea: 'Ideas', making: 'Making', ready: 'Ready' };
const STAGE_NEXT: Partial<Record<IdeaStage, { to: IdeaStage; label: string; icon: ReactNode }>> = {
  idea: { to: 'making', label: 'Start making', icon: <ArrowRight /> },
  making: { to: 'ready', label: 'It is ready', icon: <Check /> },
};

/** One list of videos by series. Several can be picked and settled in one go. */
export function Videos({ videos, all, shown, account, accounts, onOpen, onEdit }: { videos: IdeaDto[]; all: IdeaDto[]; shown: Shown; account?: AccountDto; accounts: AccountDto[]; onOpen: (v: IdeaDto) => void; onEdit: (v: IdeaDto) => void }) {
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  // Ones that moved to another list are no longer picked.
  const picked = videos.filter((v) => marked.has(v.id));
  const mark = (ids: string[], on: boolean) =>
    setMarked((old) => {
      const next = new Set(old);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <>
      <div className="space-y-4">
        {seriesOf(videos, shown === 'idea' ? 'My ideas' : undefined).map((s) => (
          <SeriesCard key={s.name} series={s} siblings={all.filter((v) => (v.series || NO_SERIES) === (s.videos[0]!.series || NO_SERIES))} shown={shown} account={account} accounts={accounts} marked={marked} mark={mark} onOpen={onOpen} onEdit={onEdit} />
        ))}
      </div>
      {picked.length > 0 && <PickedBar picked={picked} accounts={account ? [account] : accounts} onDone={() => setMarked(new Set())} />}
    </>
  );
}

interface Common {
  shown: Shown;
  account?: AccountDto;
  accounts: AccountDto[];
  onOpen: (v: IdeaDto) => void;
  onEdit: (v: IdeaDto) => void;
}

function SeriesCard({ series: s, siblings, marked, mark, ...rest }: Common & { series: Series; siblings: IdeaDto[]; marked: ReadonlySet<string>; mark: (ids: string[], on: boolean) => void }) {
  const { shown, account, accounts } = rest;
  const save = useSaveIdea();
  const counted = siblings.filter((v) => listOf(v, account?.id) !== 'hidden');
  const up = counted.filter((v) => listOf(v, account?.id) === 'up').length;
  const hidden = s.videos.every((v) => v.hidden);
  // An account counts for the series if any part goes there. The others are not worth a mention on every row.
  const meant = accounts.filter((a) => (account ? a.id === account.id : siblings.some((v) => v.uploads.some((u) => u.accountId === a.id && u.state !== 'skip'))));
  const ids = s.videos.map((v) => v.id);
  const full = ids.every((id) => marked.has(id));
  return (
    <Card aria-label={s.name}>
      <header className="flex items-center gap-3 py-3 pr-3 pl-5 max-sm:pl-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold">{s.name}</h2>
          <p className="truncate text-xs text-faint">{[s.about, plural(s.videos.length, shown === 'idea' && !s.about ? 'idea' : 'video')].filter(Boolean).join(', ')}</p>
        </div>
        {up > 0 && shown === 'ready' && (
          <div className="flex items-center gap-2.5 text-xs text-muted max-sm:hidden">
            <span className="h-1 w-16 overflow-hidden rounded-full bg-fill" aria-hidden>
              <span className="block h-full rounded-full bg-good" style={{ width: `${(up / counted.length) * 100}%` }} />
            </span>
            {up} of {counted.length} up
          </div>
        )}
        <Button size="xs" aria-label={`${full ? 'Clear' : 'Select all'}: ${s.name}`} onClick={() => mark(ids, !full)}>
          {full ? 'Clear' : 'Select all'}
        </Button>
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="iconSm" aria-label={`Actions for ${s.name}`}>
              <Ellipsis />
            </Button>
          </MenuTrigger>
          <MenuContent>
            {meant
              .filter((a) => s.videos.some((v) => v.uploads.some((u) => u.accountId === a.id && u.state === 'todo')))
              .map((a) => (
                <MenuItem key={a.id} onSelect={() => save.say(s.videos.filter((v) => v.uploads.some((u) => u.accountId === a.id && u.state === 'todo')), [a], 'done')}>
                  <CheckCheck /> All uploaded on {a.label} <PlatformIcon platform={a.platform} slot={a.slot} />
                </MenuItem>
              ))}
            <MenuItem onSelect={() => s.videos.forEach((v) => save.change(v.id, { hidden: !hidden }))}>{hidden ? <><Eye /> Show again</> : <><EyeOff /> Hide these</>}</MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <ul className="divide-y border-t">
        {s.videos.map((v) => (
          <VideoRow key={v.id} video={v} numbered={siblings.some((x) => x.part)} meant={meant} on={marked.has(v.id)} onMark={(on) => mark([v.id], on)} {...rest} />
        ))}
      </ul>
    </Card>
  );
}

function VideoRow({ video: v, numbered, meant, on, onMark, shown, accounts, onOpen, onEdit }: Common & { video: IdeaDto; numbered: boolean; meant: AccountDto[]; on: boolean; onMark: (on: boolean) => void }) {
  const save = useSaveIdea();
  const plan = usePlan((s) => s.open);
  const { version, seconds, youtubeTitle, progress, script } = v.details;
  const about = v.stage === 'ready' ? youtubeTitle : ((v.stage === 'making' && progress) || v.notes || script || youtubeTitle);
  const facts = [seconds && duration(seconds), v.stage === 'ready' && version].filter(Boolean).join(' · ');
  const next = !v.hidden && STAGE_NEXT[v.stage];
  // Before a video is ready, an account only matters if something is planned there.
  const chips = meant.flatMap((a) => v.uploads.filter((u) => u.accountId === a.id && (v.stage === 'ready' || u.post || u.state === 'done')).map((u) => ({ a, u })));
  return (
    <li className={cn('group relative flex items-center gap-x-3.5 gap-y-2.5 py-2.5 pr-3 pl-5 transition-colors hover:bg-raised max-sm:flex-wrap max-sm:gap-x-3 max-sm:pl-4', on && 'bg-fill')}>
      <Checkbox aria-label={`Select ${v.title}`} checked={on} onCheckedChange={(x) => onMark(x === true)} className="relative z-10 before:absolute before:-inset-2.5" />
      {numbered && <span className="w-4 shrink-0 text-center text-[13px] font-medium text-faint tabular-nums">{v.part}</span>}
      <button className="min-w-0 flex-1 text-left after:absolute after:inset-0" onClick={() => onOpen(v)}>
        <span className="line-clamp-2 text-sm leading-snug font-medium sm:line-clamp-1">{v.title}</span>
        <span className="flex gap-2 text-xs text-faint">
          {about && <span className="min-w-0 truncate">{about}</span>}
          {facts && <span className="shrink-0">{facts}</span>}
        </span>
      </button>
      {next && (
        <Button size="xs" className="relative z-10" aria-label={`${next.label}: ${v.title}`} onClick={() => save.change(v.id, { stage: next.to })}>
          {next.icon} <span className={cn(next.to === 'making' && 'max-sm:hidden')}>{next.label}</span>
        </Button>
      )}
      {chips.length > 0 && (
        <div className="relative z-10 flex shrink-0 gap-1.5 max-sm:order-last max-sm:basis-full max-sm:flex-wrap max-sm:pl-[30px]">
          {chips.map(({ a, u }) => (
            <AccountState key={a.id} video={v} account={a} upload={u} />
          ))}
        </div>
      )}
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="iconSm" aria-label={`Actions for ${v.title}`} className="relative z-10">
            <Ellipsis />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => onEdit(v)}>
            <Pencil /> Edit
          </MenuItem>
          <MenuItem onSelect={() => plan({ videoId: v.id, accounts: leftOn(v, v.series || v.channel ? accounts.map((a) => a.id) : []) })}>
            <CalendarPlus /> Plan
          </MenuItem>
          <MenuItem onSelect={() => save.change(v.id, { hidden: !v.hidden })}>{v.hidden ? <><Eye /> Show again</> : <><EyeOff /> Hide</>}</MenuItem>
          {shown !== 'up' && (
            <>
              <MenuSeparator />
              {(Object.keys(STAGE_NAME) as IdeaStage[]).filter((s) => s !== v.stage).map((s) => (
                <MenuItem key={s} onSelect={() => save.change(v.id, { stage: s })}>
                  <ArrowRight /> Move to {STAGE_NAME[s]}
                </MenuItem>
              ))}
            </>
          )}
          <MenuSeparator />
          <MenuItem danger onSelect={() => save.remove(v.id)}>
            <Trash2 /> Delete
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  );
}

/** Where a video stands on one account, and everything that can be said about it there. */
function AccountState({ video: v, account: a, upload: u }: { video: IdeaDto; account: AccountDto; upload: IdeaDto['uploads'][number] }) {
  const save = useSaveIdea();
  const plan = usePlan((s) => s.open);
  const openPost = useOpenPost();
  const dates = useDates();
  const say = (state: 'todo' | 'done' | 'skip') => save.say([v], [a], state);
  const coming = u.post && u.post.kind !== 'published' && u.state !== 'skip' ? u.post : null;
  const [text, icon, look] =
    u.state === 'skip'
      ? ['Not here', <Ban key="i" />, 'text-faint hover:bg-fill']
      : coming
        ? [dates.chip(coming.at).replace(/^(\w{3}) /, `${dates.short(coming.at)}, `), <CalendarClock key="i" />, 'bg-info-soft text-info']
        : u.state === 'done'
          ? ['Uploaded', <Check key="i" />, 'bg-good-soft text-good']
          : [v.stage === 'ready' ? 'Ready' : 'Not yet', <Circle key="i" />, 'bg-fill text-muted hover:bg-fill-strong hover:text-text'];
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className={cn('flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:max-lg:px-2 lg:w-[136px] [&_svg]:size-3.5 [&_svg]:shrink-0', look)} aria-label={`${v.title} on ${a.label}: ${text}`}>
          <PlatformIcon platform={a.platform} slot={a.slot} className={cn('size-4!', u.state === 'skip' && 'opacity-50')} />
          <span className="min-w-0 flex-1 truncate text-left sm:max-lg:hidden">{text}</span>
          {icon}
        </button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>{a.label}</MenuLabel>
        {u.state !== 'done' && (
          <MenuItem onSelect={() => say('done')}>
            <Check /> Uploaded
          </MenuItem>
        )}
        {u.post && (
          <MenuItem onSelect={() => openPost(u.post!.id)}>
            <Eye /> {coming ? 'Open the plan' : 'Open the post'}
          </MenuItem>
        )}
        {u.state === 'todo' && !u.post && (
          <MenuItem onSelect={() => plan({ videoId: v.id, accounts: [a.id] })}>
            <CalendarPlus /> Plan
          </MenuItem>
        )}
        {u.state !== 'todo' && (
          <MenuItem onSelect={() => say('todo')}>
            <Circle /> {u.state === 'done' ? 'Not uploaded yet' : 'Upload here after all'}
          </MenuItem>
        )}
        {u.state !== 'skip' && !coming && (
          <MenuItem onSelect={() => say('skip')}>
            <Ban /> Not for this account
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}

function PickedBar({ picked, accounts, onDone }: { picked: IdeaDto[]; accounts: AccountDto[]; onDone: () => void }) {
  const save = useSaveIdea();
  const meant = accounts.filter((a) => picked.some((v) => meantFor(v, a.id).length > 0));
  const hidden = picked.every((v) => v.hidden);
  const then = (act: () => void) => () => {
    act();
    onDone();
  };
  return (
    <div role="region" aria-label="Selected videos" className="sticky bottom-4 z-20 mt-4 flex items-center gap-2 rounded-xl bg-raised py-2.5 pr-2.5 pl-4 shadow-pop max-sm:gap-1.5 max-sm:pr-1.5 max-sm:pl-3.5 max-lg:bottom-[calc(74px+env(safe-area-inset-bottom))]">
      <span className="mr-auto text-[13px] font-semibold">{picked.length} selected</span>
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" className="max-sm:[&>svg]:hidden">
            <Ban /> Not for
          </Button>
        </MenuTrigger>
        <MenuContent>
          <AccountItems accounts={meant} onPick={(on) => then(() => save.say(picked, on, 'skip'))()} />
        </MenuContent>
      </Menu>
      <Button size="sm" className="max-sm:[&>svg]:hidden" onClick={then(() => picked.forEach((v) => save.change(v.id, { hidden: !hidden })))}>
        {hidden ? <><Eye /> Show</> : <><EyeOff /> Hide</>}
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button size="sm" variant="primary" className="max-sm:[&>svg]:hidden">
            <Check /> Uploaded
          </Button>
        </MenuTrigger>
        <MenuContent>
          <AccountItems
            accounts={meant}
            onPick={(on) =>
              then(() => {
                // Only where a video is meant to go.
                for (const a of on) save.say(picked.filter((v) => meantFor(v, a.id).length > 0), [a], 'done');
              })()
            }
            everywhere
          />
        </MenuContent>
      </Menu>
      <Button size="iconSm" variant="ghost" aria-label="Clear selection" onClick={onDone}>
        <X />
      </Button>
    </div>
  );
}

const AccountItems = ({ accounts, everywhere, onPick }: { accounts: AccountDto[]; everywhere?: boolean; onPick: (on: AccountDto[]) => void }) => (
  <>
    {accounts.map((a) => (
      <MenuItem key={a.id} onSelect={() => onPick([a])}>
        <AccountAvatar account={a} size={22} /> {a.label}
      </MenuItem>
    ))}
    {everywhere && accounts.length > 1 && (
      <MenuItem onSelect={() => onPick(accounts)}>
        <CheckCheck /> Everywhere
      </MenuItem>
    )}
  </>
);
