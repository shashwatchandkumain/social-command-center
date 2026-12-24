import type { AccountDto, TargetDto } from '@scc/shared';
import { Plus } from 'lucide-react';
import { AccountAvatar } from '@/components/platform.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { can, describeStatus, momentOf } from '@/features/posts/status.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, useDates } from '@/lib/format.ts';
import { weekday } from './month.tsx';
import { DayNumber, dragProps, PostLine, useDrop, Views, viewsOf, type ByDay, type DayActions } from './pieces.tsx';

type Props = { days: string[]; date: string; setDate: (day: string) => void; accounts: AccountDto[]; byDay: ByDay; narrow: boolean } & DayActions;

const handle = (a: AccountDto) => (a.username ? `@${a.username.replace(/^@/, '')}` : a.name);

/** An account per row and a day per column, so a gap in anyone's week is an empty box. */
export function WeekBoard(props: Props) {
  const { days, accounts, byDay, narrow, openDay } = props;
  const dates = useDates();
  const today = dates.today();
  if (narrow) return <WeekByDay {...props} />;
  return (
    <div className="overflow-x-auto rounded-xl border bg-surface">
      <div className="grid min-w-[980px] grid-cols-[148px_repeat(7,minmax(0,1fr))]" role="table" aria-label="Posts by account and day">
        <div className="contents" role="row">
          <span className="sticky left-0 z-10 border-b bg-surface" role="columnheader" aria-label="Account" />
          {days.map((d) => (
            <span key={d} role="columnheader" className={cn('border-b border-l py-2 text-center', d === today && 'bg-hover/60')}>
              <button onClick={() => openDay(d)} className="inline-flex items-center gap-1.5 rounded-full pr-1 pl-2 text-xs text-faint hover:bg-hover">
                {weekday(d)}
                <DayNumber today={d === today}>{Number(d.slice(8))}</DayNumber>
              </button>
            </span>
          ))}
        </div>
        {accounts.map((a, i) => {
          const mine = days.flatMap((d) => byDay.get(d) ?? []).filter((t) => t.accountId === a.id);
          const out = mine.filter((t) => t.status === 'published');
          const line = i > 0 && 'border-t';
          return (
            <div key={a.id} className="contents" role="row">
              <div role="rowheader" className={cn('sticky left-0 z-10 flex flex-col gap-2 bg-surface p-3', line)}>
                <AccountAvatar account={a} size={32} />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{a.label}</span>
                  {handle(a) && <span className="block truncate text-xs text-faint">{handle(a)}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted tnum">
                  {out.length} posted
                  {viewsOf(out) > 0 && <Views n={viewsOf(out)} className="text-xs" />}
                </span>
              </div>
              {days.map((d) => (
                <Box key={d} day={d} account={a} today={today} posts={(byDay.get(d) ?? []).filter((t) => t.accountId === a.id)} className={cn('border-l', line)} {...props} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Box({ day, account, today, posts, className, plan, move }: { day: string; account: AccountDto; today: string; posts: TargetDto[]; className?: string } & DayActions) {
  // A post belongs to its account, so it only moves along its own row.
  const drop = useDrop(
    (dragged) => day >= today && dragged.every((t) => t.accountId === account.id),
    (dragged) => move(dragged, day),
  );
  return (
    <div role="cell" {...drop.props} className={cn('group/box flex min-h-[124px] min-w-0 flex-col gap-1 p-1.5', day === today && 'bg-hover/40', drop.over && 'bg-info-soft', className)}>
      {posts.map((t) => (
        <Card key={t.id} target={t} />
      ))}
      {day >= today && (
        <button
          aria-label={`Plan a post for ${account.label} on ${weekday(day, 'long')} ${Number(day.slice(8))}`}
          onClick={() => plan(day, account.id)}
          className="grid min-h-8 flex-1 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover/box:opacity-100 hover:bg-hover hover:text-text focus-visible:opacity-100"
        >
          <Plus className="size-4" />
        </button>
      )}
    </div>
  );
}

function Card({ target: t }: { target: TargetDto }) {
  const open = useOpenPost();
  const dates = useDates();
  const status = describeStatus(t);
  const views = t.metrics?.views;
  return (
    <button
      {...dragProps([t])}
      onClick={() => open(t.id)}
      title={`${t.title}\n${status.label}`}
      className={cn('flex w-full min-w-0 items-start gap-2 rounded-md p-1 text-left hover:bg-hover', can.reschedule(t) && 'cursor-grab active:cursor-grabbing')}
    >
      {(t.thumbnailUrl || t.mediaKind) && (
        <span className="h-[57px] w-8 shrink-0 overflow-hidden rounded-[5px] bg-hover">
          <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn('flex items-center gap-1 text-2xs whitespace-nowrap tnum [&_svg]:size-3', t.status === 'published' ? 'text-faint' : status.tone)}>
          {t.status !== 'published' && <span aria-label={status.label}>{status.icon}</span>}
          {dates.time(momentOf(t)!)}
        </span>
        <span className={cn('line-clamp-2 text-xs leading-[1.35]', t.status === 'cancelled' && 'line-through opacity-70')}>{t.title}</span>
        {views != null && <span className="block truncate text-2xs text-muted tnum">{compact(views)} views</span>}
      </span>
    </button>
  );
}

/** Seven columns do not fit a phone, so it shows one day at a time with the same rows. */
function WeekByDay({ days, date, setDate, accounts, byDay, plan }: Props) {
  const dates = useDates();
  const today = dates.today();
  return (
    <div className="overflow-hidden rounded-xl border bg-surface">
      <div className="grid grid-cols-7 border-b p-1" role="group" aria-label="Day">
        {days.map((d) => (
          <button key={d} aria-pressed={d === date} onClick={() => setDate(d)} className={cn('flex flex-col items-center gap-1 rounded-md py-2 text-2xs text-faint', d === date && 'bg-hover text-text')}>
            {weekday(d)}
            <DayNumber today={d === today}>{Number(d.slice(8))}</DayNumber>
            <span className="h-4 tnum">{byDay.get(d)?.length ?? ''}</span>
          </button>
        ))}
      </div>
      {accounts.map((a) => {
        const posts = (byDay.get(date) ?? []).filter((t) => t.accountId === a.id);
        return (
          <section key={a.id} className="border-b last:border-b-0">
            <header className="flex min-h-12 items-center gap-2.5 px-4 py-2">
              <AccountAvatar account={a} size={24} />
              <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">{a.label}</h3>
              {!posts.length && <span className="text-xs text-faint">Nothing yet</span>}
              {date >= today && (
                <button aria-label={`Plan a post for ${a.label}`} onClick={() => plan(date, a.id)} className="grid size-9 place-items-center rounded-md text-muted hover:bg-hover">
                  <Plus className="size-4" />
                </button>
              )}
            </header>
            {posts.map((t) => (
              <PostLine key={t.id} target={t} showAccount={false} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
