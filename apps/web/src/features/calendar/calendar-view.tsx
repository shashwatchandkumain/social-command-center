import type { TargetDto } from '@scc/shared';
import FullCalendar, { useCalendarController, type EventInput } from '@fullcalendar/react';
import dayGrid from '@fullcalendar/react/daygrid';
import interaction from '@fullcalendar/react/interaction';
import list from '@fullcalendar/react/list';
import '@fullcalendar/react/skeleton.css';
import timeGrid from '@fullcalendar/react/timegrid';
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Clock, Eye } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Segmented } from '@/components/ui/fields.tsx';
import { PlanButton, usePlan } from '@/features/plan/open.tsx';
import { usePostDialog } from '@/features/posts/actions.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { can, describeStatus, momentOf } from '@/features/posts/status.tsx';
import { Picture, PostThumb } from '@/features/posts/thumb.tsx';
import { MiniStats } from '@/features/results/parts.tsx';
import { api, messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { compact, useDates } from '@/lib/format.ts';
import { refreshSchedule, useSettings, useTargets } from '@/lib/queries.ts';
import { STATUS_GROUPS, type StatusGroup } from './status-groups.ts';

const VIEWS = { month: 'dayGridMonth', week: 'timeGridWeek', day: 'timeGridDay', agenda: 'agenda' } as const;
type View = keyof typeof VIEWS;
const plugins = [dayGrid, timeGrid, list, interaction];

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

export function CalendarView({ visible, groups, filters }: { visible: string[]; groups: StatusGroup[]; filters?: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const narrow = useNarrow();
  const dates = useDates();
  const settings = useSettings();
  const plan = usePlan((s) => s.open);
  const openPost = useOpenPost();
  const openDialog = usePostDialog((s) => s.open);
  const controller = useCalendarController();
  const [range, setRange] = useState<{ from: string; to: string; view: View; date: string } | null>(null);
  const [initial] = useState(() => {
    const v = params.get('view');
    return { view: (v && v in VIEWS ? v : narrow ? 'agenda' : 'month') as View, date: params.get('date') ?? dates.today() };
  });
  const view = (Object.keys(VIEWS) as View[]).find((v) => VIEWS[v] === controller.view?.type) ?? initial.view;

  const { data, isFetching, error } = useTargets(
    { from: range?.from, to: range?.to, accountId: visible, status: groups.flatMap((g) => [...STATUS_GROUPS[g]]), sort: 'scheduled_asc', limit: 500 },
    range !== null && visible.length > 0 && groups.length > 0,
  );
  const items = useMemo(() => (visible.length && groups.length ? (data?.items ?? []) : []), [data, visible.length, groups.length]);
  const events = useMemo<EventInput[]>(
    () =>
      items.flatMap((t) => {
        const start = momentOf(t);
        return start ? [{ id: t.id, title: t.title, start, startEditable: can.reschedule(t), extendedProps: { target: t } }] : [];
      }),
    [items],
  );
  const counts = useMemo(() => {
    const map = new Map<string, { posted: number; planned: number }>();
    for (const t of items) {
      const at = momentOf(t);
      if (!at || !['published', ...STATUS_GROUPS.scheduled].includes(t.status)) continue;
      const day = map.get(dates.key(at)) ?? { posted: 0, planned: 0 };
      if (t.status === 'published') day.posted += 1;
      else day.planned += 1;
      map.set(dates.key(at), day);
    }
    return map;
  }, [items, dates]);

  // The address follows the calendar, so a reload or a shared bookmark opens the same place.
  useEffect(() => {
    if (!range) return;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set('view', range.view);
        next.set('date', range.date);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setParams changes identity with every address
  }, [range?.view, range?.date]);

  async function move(t: TargetDto, to: Date, revert: () => void) {
    if (to.getTime() < Date.now()) {
      revert();
      toast.error('That time has already passed. Choose a later one.', { action: { label: 'Pick a time', onClick: () => openDialog('reschedule', t) } });
      return;
    }
    const send = (at: string) => api.post(`/targets/${t.id}/reschedule`, { scheduledAt: at });
    try {
      await send(to.toISOString());
      const before = t.scheduledAt;
      const undo = before && Date.parse(before) > Date.now() ? { label: 'Undo', onClick: () => void send(before).then(refreshSchedule, (e: unknown) => toast.error(messageOf(e))) } : undefined;
      toast.success(`Moved to ${dates.full(to.toISOString())}.`, { action: undo });
    } catch (err) {
      revert();
      toast.error(messageOf(err));
    } finally {
      void refreshSchedule();
    }
  }

  function pick(date: Date, allDay: boolean) {
    const { date: day, time } = dates.parts(date.toISOString());
    const past = allDay ? day < dates.today() : date.getTime() < Date.now();
    // The past cannot be planned, but it is worth a closer look. On phones a busy day opens too, as its posts are too small to tap.
    if (past || (narrow && allDay && counts.has(day))) {
      controller.gotoDate(day);
      controller.changeView(VIEWS.day);
      return;
    }
    plan({ date: day, ...(allDay ? {} : { time }), ...(visible.length === 1 ? { accounts: visible } : {}) });
  }

  // Every week is tall enough for two posts and a "more" link.
  const weeks = range ? Math.round((Date.parse(range.to) - Date.parse(range.from)) / (7 * 86_400_000)) : 5;

  // Opening the week or day view scrolls to working hours instead of midnight.
  const scrollTime = useRef(`${String(Math.max(0, Number(settings.defaultTime.slice(0, 2)) - 9)).padStart(2, '0')}:00:00`).current;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={() => controller.today()}>
            Today
          </Button>
          <Button variant="ghost" size="iconSm" aria-label="Earlier" onClick={() => controller.prev()}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="iconSm" aria-label="Later" onClick={() => controller.next()}>
            <ChevronRight />
          </Button>
        </div>
        <h2 className="mr-auto text-base font-semibold tracking-tight" aria-live="polite">
          {controller.view?.title ?? ' '}
          <span className={cn('ml-2 inline-block size-1.5 rounded-full bg-faint transition-opacity', isFetching ? 'animate-pulse opacity-100' : 'opacity-0')} />
        </h2>
        {filters}
        <Segmented
          label="Calendar view"
          size="sm"
          value={view}
          onChange={(v) => controller.changeView(VIEWS[v])}
          options={[
            { value: 'month', label: 'Month' },
            { value: 'week', label: 'Week' },
            { value: 'day', label: 'Day' },
            { value: 'agenda', label: 'Agenda' },
          ]}
        />
      </div>
      {error && !data && <p role="alert" className="mb-3 text-[13px] text-bad">{messageOf(error)}</p>}

      <div
        className={cn('min-h-0 overflow-hidden rounded-xl border bg-surface', view === 'agenda' ? 'min-h-[420px]' : view === 'month' ? (narrow ? 'h-[560px]' : 'h-[max(var(--weeks),calc(100dvh-230px))]') : 'h-[max(620px,calc(100dvh-230px))]')}
        style={{ '--weeks': `${weeks * 140 + 32}px` } as CSSProperties}
      >
        <FullCalendar
          controller={controller}
          plugins={plugins}
          headerToolbar={false}
          initialView={VIEWS[initial.view]}
          initialDate={initial.date}
          timeZone={dates.timezone}
          firstDay={settings.weekStartsOn}
          locale="en-IN"
          height={view === 'agenda' ? 'auto' : '100%'}
          events={events}
          editable
          eventDurationEditable={false}
          eventStartEditable
          longPressDelay={350}
          dragScroll
          nowIndicator
          allDaySlot={false}
          dayMaxEvents
          navLinks
          navLinkDayClick={(date: Date) => {
            controller.gotoDate(date);
            controller.changeView(VIEWS.day);
          }}
          defaultTimedEventDuration="00:52"
          eventMinHeight={52}
          slotMinHeight={30}
          slotEventOverlap={false}
          scrollTime={scrollTime}
          eventTimeFormat={{ hour: 'numeric', minute: '2-digit', meridiem: 'short' }}
          datesSet={(info) => {
            const current = controller.getDate() ?? info.view.currentStart;
            setRange({
              from: info.start.toISOString(),
              to: info.end.toISOString(),
              view: (Object.keys(VIEWS) as View[]).find((k) => VIEWS[k] === info.view.type)!,
              date: dates.key(current.toISOString()),
            });
          }}
          dateClick={(info) => pick(info.date, info.allDay)}
          eventClick={(info) => openPost(info.event.id)}
          eventDrop={(info) => void move(info.event.extendedProps.target as TargetDto, info.event.start!, info.revert)}
          views={{
            dayGridMonth: {
              fixedWeekCount: false,
              dayCellTopContent: ({ date, dayNumberText, isToday, isOther }) => <DayTop day={dayNumberText} today={isToday} other={isOther} count={counts.get(dates.key(date.toISOString()))} narrow={narrow} />,
              dayCellTopClass: 'px-1 pt-1 pb-0.5 sm:px-1.5',
              dayCellBottomClass: 'min-h-1.5',
            },
            timeGridWeek: { titleFormat: { day: 'numeric', month: 'short', year: 'numeric' } },
            timeGrid: {
              dayHeaderContent: ({ weekdayText, dayNumberText, isToday }) => (
                <span className="flex items-center gap-1.5 py-2 text-xs text-faint">
                  {weekdayText}
                  <span className={cn('grid h-6 min-w-6 place-items-center rounded-full px-1 text-[13px] tnum', isToday ? 'bg-primary font-semibold text-on-primary' : 'text-text')}>{dayNumberText}</span>
                </span>
              ),
              slotHeaderInnerClass: ({ isFirst }) => cn('relative -top-[9px] my-0 px-2 text-2xs text-faint tnum', isFirst && 'hidden'),
              slotHeaderClass: 'justify-end',
              slotHeaderDividerClass: 'border-e',
              slotLaneClass: ({ isMinor }) => cn('border', isMinor && 'border-dotted'),
              dayLaneInnerClass: 'mx-0.5',
            },
            agenda: {
              type: 'list',
              duration: { days: 14 },
              listDayFormat: { weekday: 'long', day: 'numeric', month: 'long' },
              listDayAltFormat: false,
            },
          }}
          tableHeaderClass="bg-surface"
          dayHeaderDividerClass="border-b"
          dayRowClass="border"
          dayHeaderClass="border border-transparent"
          dayHeaderInnerClass="px-2 py-1.5 text-xs text-faint"
          dayHeaderAlign={({ inPopover }) => (inPopover ? 'start' : 'center')}
          dayCellClass={({ isOther, isToday }) => cn('border cursor-pointer transition-colors hover:bg-hover/40', isOther && 'bg-bg/60', isToday && 'bg-hover/50')}
          dayLaneClass={({ isToday }) => cn('border cursor-pointer', isToday && 'bg-hover/30')}
          eventClass={({ event }) => cn('group/event cursor-pointer rounded-md outline-offset-1', event.startEditable !== false && 'active:cursor-grabbing')}
          rowEventClass="mb-1 mx-0.5 sm:mx-1"
          listItemEventClass={({ view: v }) => cn(v.type === 'agenda' ? 'border-t hover:bg-hover/60' : 'mb-1 mx-0.5 sm:mx-1')}
          columnEventClass="ring-1 ring-surface"
          eventInnerClass="min-w-0 h-full"
          rowMoreLinkClass="mx-1 cursor-pointer rounded-md hover:bg-hover"
          rowMoreLinkInnerClass="px-1 py-0.5 text-2xs text-muted"
          moreLinkContent={({ num }) => (narrow ? `+${num}` : `${num} more`)}
          popoverClass="z-40 min-w-64 rounded-lg border border-line-strong bg-raised shadow-pop"
          popoverCloseClass="absolute top-1.5 end-1.5 grid size-7 place-items-center rounded-md text-faint hover:bg-hover"
          nowIndicatorLineClass="-m-px border border-focus"
          nowIndicatorDotClass="-m-[5px] size-0 rounded-full border-5 border-focus"
          listDayHeaderClass="flex bg-surface px-4 pt-4 pb-2 border-t"
          listDayHeaderInnerClass="text-[13px] font-semibold"
          noEventsClass="grid place-items-center py-24"
          noEventsContent={() => (
            <span className="flex flex-col items-center gap-3 text-[13px] text-muted">
              <CalendarDays className="size-5 text-faint" />
              No posts in these two weeks.
              <PlanButton size="sm" />
            </span>
          )}
          eventContent={({ event, view: v }) => {
            const t = event.extendedProps.target as TargetDto | undefined;
            if (!t) return null;
            if (v.type === 'agenda') return <AgendaEntry target={t} />;
            return <Entry target={t} tall={v.type !== 'dayGridMonth'} narrow={narrow} />;
          }}
        />
      </div>
      <Hints />
    </div>
  );
}

/** Day number, and how many posts went out or are planned that day. */
function DayTop({ day, today, other, count, narrow }: { day: string; today: boolean; other: boolean; count?: { posted: number; planned: number }; narrow: boolean }) {
  return (
    <span className="flex w-full items-center justify-between">
      <span className={cn('grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs tnum', today ? 'bg-primary font-semibold text-on-primary' : other ? 'text-faint' : 'text-muted')}>{day}</span>
      {count && !narrow && (
        <span className="flex items-center gap-2 text-2xs text-faint tnum [&_svg]:size-3">
          {count.posted > 0 && (
            <span className="flex items-center gap-0.5" title={`${count.posted} published`}>
              <CircleCheck aria-label="Published" className="text-good" />
              {count.posted}
            </span>
          )}
          {count.planned > 0 && (
            <span className="flex items-center gap-0.5" title={`${count.planned} planned`}>
              <Clock aria-label="Planned" className="text-info" />
              {count.planned}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

const TINT = { youtube: 'bg-youtube-soft border-l-youtube', instagram: 'bg-instagram-soft border-l-instagram' };

function Entry({ target: t, tall, narrow }: { target: TargetDto; tall: boolean; narrow: boolean }) {
  const dates = useDates();
  const status = describeStatus(t);
  const at = momentOf(t)!;
  const views = t.metrics?.views ?? null;
  if (narrow && !tall)
    return (
      <span className={cn('flex h-5 items-center justify-center gap-0.5 rounded-[5px] border-l-2 [&_svg]:size-3', TINT[t.platform])} title={t.title}>
        <span className={status.tone}>{status.icon}</span>
      </span>
    );
  return (
    <span
      title={`${t.title}\n${t.accountLabel}, ${dates.time(at)}, ${status.label}${views === null ? '' : `, ${views.toLocaleString('en-IN')} views`}`}
      className={cn(
        '@container flex h-full min-w-0 items-start overflow-clip rounded-md border-l-[3px] p-1 text-left transition-[filter] group-hover/event:brightness-110',
        TINT[t.platform],
        ['draft', 'cancelled'].includes(t.status) && 'opacity-70',
      )}
    >
      {(t.thumbnailUrl || t.mediaKind) && (
        <span className="mr-1.5 size-[30px] shrink-0 overflow-hidden rounded-[4px] bg-hover max-lg:hidden @max-[104px]:hidden">
          <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-2xs leading-[15px] text-muted tnum">
          <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3" />
          <span className="truncate @max-[72px]:hidden">{dates.time(at)}</span>
          {views !== null && (
            <span className="ml-auto flex items-center gap-0.5 @max-[112px]:hidden">
              <Eye className="size-3 text-faint" aria-label="Views" /> {compact(views)}
            </span>
          )}
          <span className={cn('ml-auto [&_svg]:size-3 @max-[36px]:hidden', views !== null && '@min-[112px]:hidden', status.tone)} aria-label={status.label}>{status.icon}</span>
        </span>
        <span className={cn('block truncate text-xs leading-[15px] @max-[36px]:hidden', t.status === 'cancelled' && 'line-through')}>{t.title}</span>
        {tall && <span className="block truncate text-2xs leading-[14px] text-faint @max-[72px]:hidden">{t.accountLabel}</span>}
      </span>
    </span>
  );
}

function AgendaEntry({ target: t }: { target: TargetDto }) {
  const dates = useDates();
  const status = describeStatus(t);
  return (
    <span className="flex w-full items-center gap-3 px-4 py-2.5 text-left">
      <span className="w-[68px] shrink-0 text-[13px] text-muted tnum">{dates.time(momentOf(t)!)}</span>
      <PostThumb target={t} showPlatform={false} className={cn('h-10 w-16', !t.thumbnailUrl && !t.mediaKind && 'max-sm:hidden')} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{t.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-faint">
          <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3.5" />
          <span className="truncate">{t.accountLabel}</span>
        </span>
        <MiniStats target={t} />
      </span>
      <span className={cn('flex items-center gap-1.5 text-xs font-medium [&_svg]:size-3.5', status.tone)}>
        {status.icon}
        <span className="max-sm:sr-only">{status.label}</span>
      </span>
    </span>
  );
}

function Hints() {
  return (
    <p className="mt-2.5 text-xs leading-relaxed text-faint">
      <span className="max-md:hidden">Click a day to plan a post. Drag one to move it. </span>
      Videos scheduled in YouTube Studio show up by themselves. Instagram does not share what you schedule in its own app, so plan that here.
    </p>
  );
}
