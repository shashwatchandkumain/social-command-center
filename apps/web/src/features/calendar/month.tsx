import type { TargetDto } from '@scc/shared';
import { PlatformIcon, platformBg } from '@/components/platform.tsx';
import { Skeleton } from '@/components/ui/misc.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { can, describeStatus, momentOf } from '@/features/posts/status.tsx';
import { PostThumb } from '@/features/posts/thumb.tsx';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { DayNumber, dragProps, PictureButton, useDrop, Views, viewsOf, type ByDay, type DayActions } from './pieces.tsx';

const MAX_PICTURES = 15;
const MAX_LINES = 3;

/** Past days are pictures, days ahead are words: what went out needs a glance, what comes next needs a name. */
export function MonthGrid({ days, month, byDay, narrow, waiting, ...actions }: { days: string[]; month: string; byDay: ByDay; narrow: boolean; waiting: boolean } & DayActions) {
  const dates = useDates();
  const today = dates.today();
  return (
    <div className="overflow-hidden rounded-xl bg-surface [--under:var(--surface)]">
      <div className="grid grid-cols-7">
        {days.slice(0, 7).map((d) => (
          <span key={d} className="px-3 pt-3 pb-2 text-xs text-faint max-md:px-0 max-md:text-center">
            {weekday(d).slice(0, narrow ? 1 : 3)}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 [&>*]:border-t [&>*]:border-l [&>*:nth-child(7n+1)]:border-l-0">
        {days.map((d) => (
          <Day key={d} day={d} posts={byDay.get(d) ?? []} other={!d.startsWith(month)} today={today} narrow={narrow} waiting={waiting && d < today} {...actions} />
        ))}
      </div>
    </div>
  );
}

/** The date alone decides the weekday, whatever the timezone. */
export const weekday = (day: string, style: 'short' | 'long' = 'short') => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: style, timeZone: 'UTC' });

/** One plan for several accounts at the same time is one line. */
function together(posts: TargetDto[]): TargetDto[][] {
  const groups = new Map<string, TargetDto[]>();
  for (const t of posts) {
    const key = `${t.postId} ${momentOf(t)} ${describeStatus(t).label}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()];
}

function Day({ day, posts, other, today, narrow, waiting, openDay, plan, move }: { day: string; posts: TargetDto[]; other: boolean; today: string; narrow: boolean; waiting: boolean } & DayActions) {
  const drop = useDrop(
    () => day >= today,
    (dropped) => move(dropped, day),
  );
  const out = posts.filter((t) => t.status === 'published');
  const lines = together(posts.filter((t) => t.status !== 'published'));
  const views = viewsOf(out);
  const label = `${Number(day.slice(8))} ${weekday(day, 'long')}, ${posts.length ? `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}` : 'nothing yet'}`;
  const cell = cn('transition-colors', other && 'bg-bg/55', drop.over && 'bg-info-soft');
  if (narrow)
    return (
      <button aria-label={label} onClick={() => (posts.length || day < today ? openDay(day) : plan(day))} className={cn(cell, 'flex min-h-[68px] flex-col items-center gap-1.5 pt-1.5')}>
        <DayNumber today={day === today} faint={other}>
          {Number(day.slice(8))}
        </DayNumber>
        <span className="flex max-w-9 flex-wrap justify-center gap-[3px]">
          {posts.slice(0, 8).map((t) => (
            <span key={t.id} className={cn('size-1.5 rounded-full', t.status === 'published' ? platformBg[t.platform] : 'ring-[1.5px] ring-info ring-inset')} />
          ))}
        </span>
      </button>
    );
  return (
    <div
      {...drop.props}
      onClick={(e) => {
        // Buttons inside the day, and the hover cards that belong to them, do their own thing.
        if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest('button')) return;
        if (day < today) openDay(day);
        else plan(day);
      }}
      className={cn(cell, 'min-h-[132px] min-w-0 cursor-pointer p-2 hover:bg-hover')}
    >
      <div className="mb-1.5 flex items-center justify-between pr-1">
        <button aria-label={label} onClick={() => openDay(day)} className="rounded-full hover:bg-fill">
          <DayNumber today={day === today} faint={other}>
            {Number(day.slice(8))}
          </DayNumber>
        </button>
        {views > 0 && <Views n={views} />}
      </div>
      {waiting && (
        <div className="flex gap-1" aria-hidden>
          <Skeleton className="h-[60px] w-[34px]" />
          <Skeleton className="h-[60px] w-[34px]" />
        </div>
      )}
      {out.length > 0 && (
        <div className={cn('flex flex-wrap gap-1', other && 'opacity-60')}>
          {out.slice(0, MAX_PICTURES).map((t) => (
            <PictureButton key={t.id} target={t} />
          ))}
          {out.length > MAX_PICTURES && <More n={out.length - MAX_PICTURES} open={() => openDay(day)} />}
        </div>
      )}
      {lines.length > 0 && (
        <div className={cn('space-y-1', out.length > 0 && 'mt-1.5')}>
          {lines.slice(0, MAX_LINES).map((g) => (
            <Line key={g[0]!.id} posts={g} />
          ))}
          {lines.length > MAX_LINES && <More n={lines.length - MAX_LINES} open={() => openDay(day)} />}
        </div>
      )}
    </div>
  );
}

const More = ({ n, open }: { n: number; open: () => void }) => (
  <button onClick={open} className="rounded-md px-1.5 py-1 text-2xs text-muted hover:bg-fill">
    {n} more
  </button>
);

function Line({ posts }: { posts: TargetDto[] }) {
  const open = useOpenPost();
  const dates = useDates();
  const t = posts[0]!;
  const status = describeStatus(t);
  const picture = t.thumbnailUrl || t.mediaKind;
  return (
    <button
      {...dragProps(posts)}
      onClick={() => open(t.id)}
      title={`${t.title}\n${posts.map((p) => p.accountLabel).join(', ')}\n${status.label}`}
      className={cn('flex w-full min-w-0 items-start gap-2 rounded-md bg-fill px-2 py-1.5 text-left hover:bg-fill-strong', posts.every(can.reschedule) && 'cursor-grab active:cursor-grabbing')}
    >
      {picture && <PostThumb target={t} className="-ml-0.5 h-[53px] w-[30px]" />}
      <span className="min-w-0 flex-1">
        <span className={cn('flex items-center gap-1 text-2xs [&_svg]:size-3', status.tone)}>
          <span aria-label={status.label}>{status.icon}</span>
          <span className="truncate">{dates.time(momentOf(t)!)}</span>
          {!picture && (
            <span className="ml-auto flex gap-0.5">
              {posts.map((p) => (
                <PlatformIcon key={p.id} platform={p.platform} slot={p.accountSlot} />
              ))}
            </span>
          )}
        </span>
        <span className={cn('mt-0.5 line-clamp-2 text-xs leading-[1.35] font-medium', t.status === 'cancelled' && 'line-through opacity-70')}>{t.title}</span>
      </span>
    </button>
  );
}
