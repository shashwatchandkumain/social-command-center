import type { AccountDto, CoachDto, FindingDto, JudgedPostDto } from '@scc/shared';
import { MILESTONES } from '@scc/shared';
import { ChartNoAxesColumn, CopyPlus, Flame, Goal, Lightbulb, TrendingDown, TrendingUp } from 'lucide-react';
import { DateTime } from 'luxon';
import type { ReactNode } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardHeader, Empty, LoadError, Skeleton } from '@/components/ui/misc.tsx';
import { Tip } from '@/components/ui/overlays.tsx';
import { usePlan } from '@/features/plan/open.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { Picture } from '@/features/posts/thumb.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, plural, useDates } from '@/lib/format.ts';
import { times, useCarry, useCoach } from './data.ts';
import { nextPart } from './next-part.ts';

type Mine = CoachDto['accounts'][number];

/** What one account's own posts say about when, what and how often to post. */
export function Works({ accounts, account }: { accounts: AccountDto[]; account: AccountDto }) {
  const { data, error, refetch } = useCoach();
  if (error && !data)
    return (
      <Card>
        <LoadError error={error} retry={() => void refetch()} />
      </Card>
    );
  if (!data) return <Skeleton className="h-[420px] w-full rounded-xl" />;
  const mine = data.accounts.find((a) => a.accountId === account.id);
  if (!mine) return null;
  const carry = data.carry.filter((c) => c.accountId === account.id || c.toAccountId === account.id).slice(0, 4);
  const posted = Object.keys(mine.rhythm.days).length > 0;

  return (
    <div className="space-y-4">
      {carry.length > 0 && <Carry items={carry} accounts={accounts} />}
      {mine.judged < 5 ? (
        <Card>
          <Empty icon={<ChartNoAxesColumn />} title="Not enough posts to compare yet">
            This page compares your posts with each other. It starts with five posts that are at least three days old. {account.label} has {mine.judged}.
          </Empty>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.15fr_1fr]">
            <Hours mine={mine} />
            <Findings items={mine.findings} judged={mine.judged} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Judged title="What took off" hint="Last 60 days, at least 1.5× your usual views" icon={<TrendingUp />} posts={mine.hits} empty="No post stood out in the last 60 days." good />
            <Judged title="What fell flat" hint="Last 60 days, at most half your usual views" icon={<TrendingDown />} posts={mine.flops} empty="Nothing fell flat in the last 60 days." />
          </div>
        </>
      )}
      {posted && <Rhythm mine={mine} platform={account.platform} />}
    </div>
  );
}

function Thumb({ post }: { post: Pick<JudgedPostDto, 'thumbnailUrl' | 'platform'> }) {
  return (
    <span className="relative block h-16 w-9 shrink-0 overflow-hidden rounded-md bg-fill">
      <Picture url={post.thumbnailUrl} kind="video" />
      <span className="absolute bottom-0 left-0 grid place-items-center rounded-tr-md bg-black/70 p-[3px]">
        <PlatformIcon platform={post.platform} className="size-3" />
      </span>
    </span>
  );
}

// ── Ready to go out on the other platform ──

function Carry({ items, accounts }: { items: CoachDto['carry']; accounts: AccountDto[] }) {
  const open = useOpenPost();
  const plan = useCarry();
  const label = (id: string) => accounts.find((a) => a.id === id)?.label;
  return (
    <Card>
      <CardHeader title="Post these again" hint="They did well on one platform and were not found on the other" />
      <ul className="divide-y pb-1.5">
        {items.map((p) => (
          <li key={p.id} className="flex items-center gap-4 px-5 py-2.5 max-sm:gap-3 max-sm:px-4">
            <button className="flex min-w-0 flex-1 items-center gap-4 text-left max-sm:gap-3" onClick={() => open(p.id)}>
              <Thumb post={p} />
              <span className="min-w-0">
                <span className="line-clamp-2 text-sm leading-snug font-medium">{p.title}</span>
                <span className="mt-0.5 block text-xs text-muted">
                  <b className="font-semibold text-good">{times(p.ratio)}</b> your usual views on {label(p.accountId)}. Not on {label(p.toAccountId)}.
                </span>
              </span>
            </button>
            <Button size="sm" onClick={() => plan(p)} aria-label={`Plan ${p.title} for ${label(p.toAccountId)}`}>
              <CopyPlus /> Plan it
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── When ──

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hour = (h: number) => (h % 24 === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);
const LEVELS = [0.6, 0.85, 1.15, 1.6];
const LEVEL_NAME = ['Far below usual', 'Below usual', 'As usual', 'Above usual', 'Far above usual'];
/** One hue, light to strong. */
const heat = (level: number, of = 4) => `color-mix(in oklab, var(--heat) calc(var(--heat-low) + (100% - var(--heat-low)) * ${level / of}), var(--surface))`;

function Hours({ mine }: { mine: Mine }) {
  const cell = (weekday: number, block: number) => mine.grid.find((g) => g.weekday === weekday && g.block === block);
  // Hours nobody posts at would only be empty space.
  const used = mine.grid.map((g) => g.block);
  const [from, to] = [Math.min(...used), Math.max(...used)];
  const blocks = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <Card className="flex flex-col">
      <CardHeader title="When your posts do well" hint="Views next to your other posts from around the same date" />
      <div className="flex-1 px-5 pt-1 pb-4 max-sm:px-4">
        <div className="grid gap-1" style={{ gridTemplateColumns: `34px repeat(${blocks.length}, minmax(0, 1fr))` }} role="table" aria-label="Views by weekday and time">
          <div role="row" className="contents">
            <span role="columnheader" aria-label="Day" />
            {blocks.map((b) => (
              <span key={b} role="columnheader" className="pb-0.5 text-center text-2xs text-faint">
                {hour(b * 3)}
              </span>
            ))}
          </div>
          {DAYS.map((name, d) => (
            <div key={name} role="row" className="contents">
              <span role="rowheader" className="self-center text-xs text-muted">
                {name}
              </span>
              {blocks.map((b) => {
                const c = cell(d + 1, b);
                if (!c) return <span key={b} role="cell" aria-label="No posts" className="h-8 rounded-md bg-fill/40" />;
                const level = LEVELS.filter((l) => c.lift > l).length;
                return (
                  <Tip
                    key={b}
                    label={
                      <>
                        <span className="block font-medium">
                          {name}, {hour(b * 3)} to {hour(b * 3 + 3)}
                        </span>
                        <span className="block text-muted">
                          {plural(c.posts, 'post')}, {times(c.lift)} usual views
                        </span>
                      </>
                    }
                  >
                    <span role="cell" tabIndex={0} aria-label={`${plural(c.posts, 'post')}, ${LEVEL_NAME[level]!.toLowerCase()}`} className="grid h-8 place-items-center rounded-md bg-fill/40">
                      <span className={cn('rounded-md', c.posts >= 3 ? 'size-full' : 'size-3.5 rounded-[5px]')} style={{ background: heat(level) }} />
                    </span>
                  </Tip>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-faint">
          <span className="flex items-center gap-1.5">
            Fewer views
            <span className="flex gap-0.5" aria-hidden>
              {LEVEL_NAME.map((n, i) => (
                <span key={n} title={n} className="size-3.5 rounded-[4px]" style={{ background: heat(i) }} />
              ))}
            </span>
            More
          </span>
          <span>Small squares are only one or two posts</span>
        </div>
      </div>
    </Card>
  );
}

// ── What ──

function Findings({ items, judged }: { items: FindingDto[]; judged: number }) {
  const groups = [
    { title: 'Helps', items: items.filter((f) => f.lift > 1) },
    { title: 'Holds back', items: items.filter((f) => f.lift <= 1) },
  ].filter((g) => g.items.length);
  return (
    <Card className="flex flex-col">
      <CardHeader title="What makes a difference" hint={`From ${plural(judged, 'post')}. Shown only when it is clearly more than luck.`} />
      {groups.length ? (
        <div className="space-y-4 px-5 pt-1 pb-5 max-sm:px-4">
          {groups.map((g) => (
            <div key={g.title}>
              <h3 className="mb-1 text-xs text-faint">{g.title}</h3>
              <ul className="divide-y">
                {g.items.map((f) => (
                  <li key={f.key} className="flex items-baseline gap-3 py-2">
                    <span className="min-w-0 flex-1 text-[13px]">{f.text}</span>
                    <span className="shrink-0 text-right">
                      <span className={cn('block text-[15px] leading-5 font-semibold', f.lift > 1 && 'text-good')}>{f.lift > 1 ? times(f.lift) : `${Math.round(f.lift * 100)}%`}</span>
                      <span className="block text-2xs text-faint">{plural(f.posts, 'post')}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="px-5 pb-5 text-[13px] leading-relaxed text-muted max-sm:px-4">
          {judged < 12 ? `This needs 12 posts that are at least three days old. There are ${judged} now.` : 'Time, weekday, length and title words make no clear difference so far. This updates by itself as you post.'}
        </p>
      )}
    </Card>
  );
}

// ── Which posts, and why ──

function Judged(props: { title: string; hint: string; icon: ReactNode; posts: JudgedPostDto[]; empty: string; good?: boolean }) {
  const open = useOpenPost();
  const plan = usePlan((s) => s.open);
  const dates = useDates();
  const posts = props.posts.slice(0, 3);
  return (
    <Card>
      <CardHeader title={<span className={cn('flex items-center gap-2 [&_svg]:size-4', props.good ? '[&_svg]:text-good' : '[&_svg]:text-faint')}>{props.icon} {props.title}</span>} hint={props.hint} />
      {posts.length ? (
        <ul className="divide-y pb-1.5">
          {posts.map((p, i) => (
            <li key={p.id} className="flex items-start gap-4 px-5 py-3 max-sm:gap-3 max-sm:px-4">
              <button aria-label={`Open ${p.title}`} tabIndex={-1} onClick={() => open(p.id)}>
                <Thumb post={p} />
              </button>
              <div className="min-w-0 flex-1">
                <button className="flex w-full items-start gap-4 text-left max-sm:gap-3" onClick={() => open(p.id)}>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm leading-snug font-medium">{p.title}</span>
                    <span className="mt-0.5 block text-xs text-faint">
                      {dates.day(p.publishedAt)}, {dates.time(p.publishedAt)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={cn('block text-[17px] leading-6 font-semibold wide', props.good && 'text-good')}>{p.ratio >= 1 ? times(p.ratio) : `${Math.max(1, Math.round(p.ratio * 100))}%`}</span>
                    <span className="block text-xs text-faint">{compact(p.views)} views</span>
                  </span>
                </button>
                <div className="mt-1.5 text-[13px] leading-relaxed text-muted">
                  {p.reasons.length ? (
                    <ul className="space-y-0.5">
                      {p.reasons.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>Nothing else in its numbers stands out.</p>
                  )}
                  {/* The same advice is not repeated for every post. */}
                  {p.tip && posts.findIndex((x) => x.tip === p.tip) === i && (
                    <p className="mt-1.5 flex gap-1.5 text-text">
                      <Lightbulb className="mt-[3px] size-3.5 shrink-0 text-busy" /> {p.tip}
                    </p>
                  )}
                  {props.good && (
                    <Button size="xs" className="mt-2" onClick={() => plan({ title: nextPart(p.title), accounts: [p.accountId] })}>
                      <CopyPlus /> Plan {nextPart(p.title).match(/part \d+$/i)?.[0].toLowerCase() ?? 'the next part'}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-[13px] text-muted max-sm:px-4">{props.empty}</p>
      )}
    </Card>
  );
}

// ── How often, and where it leads ──

function Rhythm({ mine, platform }: { mine: Mine; platform: AccountDto['platform'] }) {
  const { timezone } = useDates();
  const today = DateTime.now().setZone(timezone).startOf('day');
  const first = today.startOf('week').minus({ weeks: 25 });
  const { days, streakWeeks, perWeek } = mine.rhythm;
  const weeks = Array.from({ length: 26 }, (_, w) => first.plus({ weeks: w }));
  const people = platform === 'youtube' ? 'subscribers' : 'followers';
  return (
    <div className={cn('grid grid-cols-1 gap-4', mine.goal && 'lg:grid-cols-[1.6fr_1fr]')}>
      <Card>
        <CardHeader
          title="Your rhythm"
          hint={`${perWeek.toLocaleString('en-IN')} ${perWeek === 1 ? 'post' : 'posts'} a week over the last 8 weeks`}
          aside={
            streakWeeks > 1 && (
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
                <Flame className="size-4 text-busy" /> {streakWeeks} weeks in a row
              </span>
            )
          }
        />
        <div className="px-5 pt-1 pb-5 max-sm:px-4">
          <div className="grid grid-flow-col gap-[3px]" style={{ gridTemplateColumns: 'repeat(26, minmax(0, 1fr))' }} aria-hidden>
            {weeks.map((w, i) => (
              <span key={i} className="h-4 overflow-visible text-2xs whitespace-nowrap text-faint">
                {(i === 0 || w.month !== weeks[i - 1]!.month) && w.month === weeks[i + 2]?.month ? w.toFormat('LLL') : ''}
              </span>
            ))}
          </div>
          <div className="grid grid-flow-col grid-rows-7 gap-[3px]" style={{ gridTemplateColumns: 'repeat(26, minmax(0, 1fr))' }} role="img" aria-label={`Posts per day over the last 26 weeks, ${plural(Object.values(days).reduce((a, b) => a + b, 0), 'post')} in all`}>
            {weeks.flatMap((w) =>
              DAYS.map((_, d) => {
                const day = w.plus({ days: d });
                const n = days[day.toISODate()!] ?? 0;
                if (day > today) return <span key={day.toISODate()} />;
                return (
                  <span
                    key={day.toISODate()}
                    title={`${day.setLocale('en-IN').toFormat('ccc, d LLL')}: ${n ? plural(n, 'post') : 'nothing'}`}
                    className="aspect-square w-full max-w-5 rounded-[4px] bg-fill"
                    style={n ? { background: heat(Math.min(n, 3) + 1) } : undefined}
                  />
                );
              }),
            )}
          </div>
        </div>
      </Card>
      {mine.goal && <NextGoal goal={mine.goal} people={people} />}
    </div>
  );
}

function NextGoal({ goal: g, people }: { goal: NonNullable<Mine['goal']>; people: string }) {
  const from = MILESTONES.findLast((m) => m <= g.followers) ?? 0;
  const part = (g.followers - from) / (g.target - from);
  const perDay = Math.abs(g.perDay) >= 10 ? Math.round(g.perDay) : Math.round(g.perDay * 10) / 10;
  return (
    <Card className="flex flex-col">
      <CardHeader title={<span className="flex items-center gap-2"><Goal className="size-4 text-faint" /> Next: {g.target.toLocaleString('en-IN')} {people}</span>} />
      <div className="flex flex-1 flex-col justify-between gap-4 px-5 pb-5 max-sm:px-4">
        <p className="text-[28px] leading-9 font-semibold wide">{g.date ? DateTime.fromISO(g.date).setLocale('en-IN').toFormat(DateTime.fromISO(g.date).year === DateTime.now().year ? 'd LLLL' : 'd LLLL yyyy') : 'Not in sight yet'}</p>
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-fill">
            <div className="h-full rounded-full bg-text" style={{ width: `${Math.max(2, part * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {g.followers.toLocaleString('en-IN')} now, {(g.target - g.followers).toLocaleString('en-IN')} to go. {perDay > 0 ? `You gain about ${perDay.toLocaleString('en-IN')} a day.` : 'The number is not growing at the moment.'} Goes by the last four weeks.
          </p>
        </div>
      </div>
    </Card>
  );
}
