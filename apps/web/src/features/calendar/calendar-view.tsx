import { moveToDate, type AccountDto, type TargetDto } from '@scc/shared';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { PlanButton, usePlan } from '@/features/plan/open.tsx';
import { usePostDialog } from '@/features/posts/actions.tsx';
import { momentOf } from '@/features/posts/status.tsx';
import { api, messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { plural, useDates } from '@/lib/format.ts';
import { refreshSchedule, useSettings, useTargets } from '@/lib/queries.ts';
import { MonthGrid, weekday } from './month.tsx';
import { PostLine, Views, viewsOf, type ByDay, type DayActions } from './pieces.tsx';
import { rangeOf, step, viewFrom, type View } from './range.ts';
import { STATUS_GROUPS, type StatusGroup } from './status-groups.ts';
import { WeekBoard } from './week.tsx';

const LAST_VIEW = 'scc-calendar-view';

function useNarrow(): boolean {
  const query = '(max-width: 767px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const update = () => setNarrow(m.matches);
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** `lead` goes between the title and the days. With it the calendar is the page, so its title is the page's. */
export function CalendarView({ accounts, groups, filters, lead }: { accounts: AccountDto[]; groups: StatusGroup[]; filters?: ReactNode; lead?: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const narrow = useNarrow();
  const dates = useDates();
  const settings = useSettings();
  const openPlan = usePlan((s) => s.open);
  const openDialog = usePostDialog((s) => s.open);
  const [openedDay, setOpenedDay] = useState<string | null>(null);
  /** Where posts were just dropped, until the server's answer is on screen. */
  const [moved, setMoved] = useState<Record<string, string>>({});

  // The address holds the place, so a reload or a bookmark opens the same one.
  const view = viewFrom(params.get('view')) ?? viewFrom(localStorage.getItem(LAST_VIEW)) ?? 'month';
  const asked = params.get('date');
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : dates.today();
  const go = (to: { view?: View; date?: string }) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set('view', to.view ?? view);
        next.set('date', to.date ?? date);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  const range = useMemo(() => rangeOf(view, date, settings.weekStartsOn, dates.timezone), [view, date, settings.weekStartsOn, dates.timezone]);
  const visible = accounts.map((a) => a.id);
  const shown = visible.length > 0 && groups.length > 0;
  const { data, isFetching, error } = useTargets(
    { from: range.from, to: range.to, accountId: visible, status: groups.flatMap((g) => [...STATUS_GROUPS[g]]), sort: 'scheduled_asc', limit: 1000 },
    shown,
  );
  const byDay = useMemo<ByDay>(() => {
    const map: ByDay = new Map();
    const posts = (shown ? (data?.items ?? []) : []).map((t) => (moved[t.id] ? { ...t, scheduledAt: moved[t.id]! } : t));
    for (const t of posts.filter(momentOf).sort((a, b) => Date.parse(momentOf(a)!) - Date.parse(momentOf(b)!))) {
      const day = dates.key(momentOf(t)!);
      map.set(day, [...(map.get(day) ?? []), t]);
    }
    return map;
  }, [data, shown, moved, dates]);

  async function move(posts: TargetDto[], day: string) {
    const steps = posts.flatMap((t) => {
      const to = moveToDate(t.scheduledAt!, day, dates.timezone);
      return to && dates.key(t.scheduledAt!) !== day ? [{ t, to, before: t.scheduledAt! }] : [];
    });
    if (!steps.length) return;
    if (steps.some((s) => Date.parse(s.to) < Date.now())) {
      toast.error('That time has already passed today. Choose a later one.', { action: { label: 'Pick a time', onClick: () => openDialog('reschedule', steps[0]!.t) } });
      return;
    }
    const send = (key: 'to' | 'before') => Promise.all(steps.map((s) => api.post(`/targets/${s.t.id}/reschedule`, { scheduledAt: s[key] })));
    setMoved(Object.fromEntries(steps.map((s) => [s.t.id, s.to])));
    try {
      await send('to');
      const undo = steps.every((s) => Date.parse(s.before) > Date.now())
        ? { label: 'Undo', onClick: () => void send('before').then(refreshSchedule, (e: unknown) => toast.error(messageOf(e))) }
        : undefined;
      toast.success(`Moved to ${dates.full(steps[0]!.to)}.`, { action: undo });
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      await refreshSchedule();
      setMoved({});
    }
  }

  const actions: DayActions = {
    openDay: setOpenedDay,
    plan: (day, accountId) => openPlan({ date: day, ...(accountId ? { accounts: [accountId] } : visible.length === 1 ? { accounts: visible } : {}) }),
    move: (posts, day) => void move(posts, day),
  };

  const Title = lead ? 'h1' : 'h2';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-3', lead ? 'mb-5' : 'mb-4')}>
        <Title className={cn('font-semibold wide', lead ? 'text-[28px] leading-9 max-sm:text-2xl' : 'text-lg')} aria-live="polite">
          {range.title}
        </Title>
        <div className="mr-auto flex items-center gap-0.5 sm:ml-2">
          <Button variant="ghost" size="iconSm" aria-label="Earlier" onClick={() => go({ date: step(view, date, -1, dates.timezone) })}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="sm" className="px-2" onClick={() => go({ date: dates.today() })}>
            Today
          </Button>
          <Button variant="ghost" size="iconSm" aria-label="Later" onClick={() => go({ date: step(view, date, 1, dates.timezone) })}>
            <ChevronRight />
          </Button>
          <span className={cn('ml-1 inline-block size-1.5 rounded-full bg-faint transition-opacity', isFetching ? 'animate-pulse opacity-100' : 'opacity-0')} />
        </div>
        {filters}
        <Segmented
          label="Calendar view"
          value={view}
          onChange={(v) => {
            localStorage.setItem(LAST_VIEW, v);
            go({ view: v });
          }}
          options={[
            { value: 'month', label: 'Month' },
            { value: 'week', label: 'Week' },
            { value: 'list', label: 'List' },
          ]}
        />
      </div>
      {lead}
      {error && !data && <p role="alert" className="mb-3 text-[13px] text-bad">{messageOf(error)}</p>}

      {view === 'month' && <MonthGrid days={range.days} month={date.slice(0, 7)} byDay={byDay} narrow={narrow} waiting={shown && !data} {...actions} />}
      {view === 'week' && <WeekBoard days={range.days} date={date} setDate={(d) => go({ date: d })} accounts={accounts} byDay={byDay} narrow={narrow} {...actions} />}
      {view === 'list' && <DayList days={range.days} byDay={byDay} waiting={shown && !data} />}
      <Hints />
      <DayDialog day={openedDay} close={() => setOpenedDay(null)} posts={openedDay ? (byDay.get(openedDay) ?? []) : []} plan={actions.plan} />
    </div>
  );
}

function DayList({ days, byDay, waiting }: { days: string[]; byDay: ByDay; waiting: boolean }) {
  const dates = useDates();
  const busy = days.filter((d) => byDay.has(d));
  return (
    <div className="min-h-[420px] overflow-hidden rounded-xl bg-surface [--under:var(--surface)]">
      {busy.map((d) => {
        const posts = byDay.get(d)!;
        return (
          <section key={d} className="border-b pb-2 last:border-b-0">
            <header className="flex items-baseline gap-3 px-5 pt-5 pb-1.5 max-sm:px-4">
              <h3 className="text-[15px] font-semibold">{dates.day(momentOf(posts[0]!)!)}</h3>
              {viewsOf(posts) > 0 && <Views n={viewsOf(posts)} className="text-xs" />}
            </header>
            {posts.map((t) => (
              <PostLine key={t.id} target={t} />
            ))}
          </section>
        );
      })}
      {!busy.length && !waiting && (
        <div className="flex flex-col items-center gap-3 py-24 text-[13px] text-muted">
          <CalendarDays className="size-5 text-faint" />
          No posts in these two weeks.
          <PlanButton size="sm" />
        </div>
      )}
    </div>
  );
}

function DayDialog({ day, close, posts, plan }: { day: string | null; close: () => void; posts: TargetDto[]; plan: DayActions['plan'] }) {
  const dates = useDates();
  // Kept while the dialog fades out.
  const [last, setLast] = useState(day);
  if (day && day !== last) setLast(day);
  const at = day ?? last;
  if (!at) return null;
  const views = viewsOf(posts);
  return (
    <Dialog
      open={day !== null}
      onOpenChange={close}
      title={`${weekday(at, 'long')}, ${Number(at.slice(8))} ${new Date(`${at}T12:00:00Z`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })}`}
      description={posts.length ? `${plural(posts.length, 'post')}${views ? `, ${views.toLocaleString('en-IN')} views` : ''}` : 'Nothing on this day.'}
      footer={
        at >= dates.today() && (
          <Button
            variant="primary"
            onClick={() => {
              close();
              plan(at);
            }}
          >
            Plan a post
          </Button>
        )
      }
    >
      <div className="-mx-6 max-sm:-mx-5">
        {posts.map((t) => (
          <PostLine key={t.id} target={t} onOpen={close} />
        ))}
      </div>
    </Dialog>
  );
}

function Hints() {
  return (
    <p className="mt-3 text-xs leading-relaxed text-faint">
      <span className="max-md:hidden">Click a day to plan a post. Drag a planned one to another day. </span>
      Videos scheduled in YouTube Studio show up by themselves. Instagram does not share what you schedule in its own app, so plan that here.
    </p>
  );
}
