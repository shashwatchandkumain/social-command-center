import type { TargetDto } from '@scc/shared';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CalendarClock, Clock, GripVertical, Hand, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Select } from '@/components/ui/fields.tsx';
import { Card, Empty, LoadError, Notice, PageHeader, SkeletonRows } from '@/components/ui/misc.tsx';
import { Tip } from '@/components/ui/overlays.tsx';
import { usePostDialog } from '@/features/posts/actions.tsx';
import { PostRow } from '@/features/posts/row.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { can, StatusBadge } from '@/features/posts/status.tsx';
import { Picture } from '@/features/posts/thumb.tsx';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { countdown, plural, useDates, useNow } from '@/lib/format.ts';
import { useAccounts, useAction, useTargets } from '@/lib/queries.ts';

/** The list only moves up and down. */
const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export default function Queue() {
  const [params, setParams] = useSearchParams();
  const account = params.get('account') ?? 'all';
  const { data: accounts } = useAccounts();
  const { data, error, refetch } = useTargets({ status: ['scheduled', 'uploading', 'processing'], accountId: account === 'all' ? [] : [account], sort: 'scheduled_asc', limit: 200 });
  const waiting = data?.items.filter((t) => t.awaitingManualPost) ?? [];
  const items = data?.items.filter((t) => !t.awaitingManualPost) ?? [];
  const next = items[0];

  return (
    <>
      <PageHeader
        title="Queue"
        sub={data ? `${plural(data.total, 'post')} waiting to go out` : ' '}
        actions={
          <>
            <Select
              className="w-auto min-w-36"
              aria-label="Account"
              value={account}
              onChange={(v) => setParams(v === 'all' ? {} : { account: v }, { replace: true })}
              options={[{ value: 'all', label: 'All accounts' }, ...(accounts ?? []).map((a) => ({ value: a.id, label: a.label, icon: <PlatformIcon platform={a.platform} slot={a.slot} /> }))]}
            />
            <Button asChild variant="primary">
              <Link to="/compose">
                <Plus /> Create post
              </Link>
            </Button>
          </>
        }
      />
      {error && !data ? (
        <Card>
          <LoadError error={error} retry={() => void refetch()} />
        </Card>
      ) : !data ? (
        <Card>
          <SkeletonRows rows={6} />
        </Card>
      ) : !data.items.length ? (
        <Card>
          <Empty
            icon={<Clock />}
            title="The queue is empty"
            action={
              <>
                <Button asChild variant="primary">
                  <Link to="/compose">Schedule a post</Link>
                </Button>
                <Button asChild>
                  <Link to="/bulk">Schedule several at once</Link>
                </Button>
              </>
            }
          >
            Scheduled posts line up here in the order they go out.
          </Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          {waiting.length > 0 && (
            <Card className="border-busy/35">
              <p className="flex items-center gap-2 px-4 pt-3.5 pb-1 text-[13px] font-semibold">
                <Hand className="size-4 text-busy" /> Waiting for you to post
              </p>
              <div className="divide-y pb-1">
                {waiting.map((t) => (
                  <PostRow key={t.id} target={t} />
                ))}
              </div>
            </Card>
          )}
          {next && <NextPost target={next} />}
          {items.length > 0 && (account === 'all' ? <ByDay items={items} /> : <Reorderable items={items} accountId={account} />)}
          {account === 'all' && items.length > 1 && <p className="text-center text-xs text-faint">Choose one account to drag its posts into a different order.</p>}
        </div>
      )}
    </>
  );
}

function NextPost({ target: t }: { target: TargetDto }) {
  const open = useOpenPost();
  const dialog = usePostDialog((s) => s.open);
  const dates = useDates();
  const now = useNow(1000);
  const left = Date.parse(t.scheduledAt!) - now;
  return (
    <Card className="flex flex-wrap items-center gap-4 p-4 sm:gap-5">
      <button className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-lg border bg-raised max-sm:w-24" onClick={() => open(t.id)} aria-label={`Open ${t.title}`}>
        <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-faint">Next post</p>
        <button className="mt-0.5 block max-w-full truncate text-left text-base font-semibold tracking-tight" onClick={() => open(t.id)}>
          {t.title}
        </button>
        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
          <PlatformIcon platform={t.platform} slot={t.accountSlot} />
          <span className="truncate">{t.accountLabel}</span>
        </p>
      </div>
      <div className="text-right max-sm:flex max-sm:w-full max-sm:items-baseline max-sm:justify-between">
        <p className="text-xl tracking-tight tnum">{left > 0 ? countdown(left) : 'Going out'}</p>
        <p className="mt-0.5 text-xs text-muted tnum">
          {dates.day(t.scheduledAt!)}, {dates.time(t.scheduledAt!)}
        </p>
      </div>
      {can.reschedule(t) && (
        <Button size="sm" onClick={() => dialog('reschedule', t)} className="max-sm:w-full">
          <CalendarClock /> Reschedule
        </Button>
      )}
    </Card>
  );
}

function When({ target: t }: { target: TargetDto }) {
  const dates = useDates();
  const now = useNow(30_000);
  const left = Date.parse(t.scheduledAt!) - now;
  return (
    <>
      <span className="text-muted">{dates.time(t.scheduledAt!)}</span>
      {left > 0 && <span className="ml-1.5">in {left < 3_600_000 ? `${Math.max(1, Math.round(left / 60_000))} min` : countdown(left)}</span>}
    </>
  );
}

function RescheduleButton({ target }: { target: TargetDto }) {
  const dialog = usePostDialog((s) => s.open);
  if (!can.reschedule(target)) return null;
  return (
    <Tip label="Reschedule">
      <Button variant="ghost" size="iconSm" className="max-sm:hidden" aria-label={`Reschedule ${target.title}`} onClick={() => dialog('reschedule', target)}>
        <CalendarClock />
      </Button>
    </Tip>
  );
}

function ByDay({ items }: { items: TargetDto[] }) {
  const dates = useDates();
  const days = useMemo(() => {
    const map = new Map<string, TargetDto[]>();
    for (const t of items) map.set(dates.key(t.scheduledAt!), [...(map.get(dates.key(t.scheduledAt!)) ?? []), t]);
    return [...map.values()];
  }, [items, dates]);
  return (
    <Card className="overflow-hidden">
      {days.map((posts) => (
        <section key={posts[0]!.id} className="border-b last:border-0">
          <h2 className="flex items-baseline justify-between bg-hover/40 px-4 py-2 text-xs font-medium">
            {dates.day(posts[0]!.scheduledAt!)}
            <span className="font-normal text-faint">{plural(posts.length, 'post')}</span>
          </h2>
          <div className="divide-y">
            {posts.map((t) => (
              <PostRow key={t.id} target={t} when={<When target={t} />} trailing={<RescheduleButton target={t} />} />
            ))}
          </div>
        </section>
      ))}
    </Card>
  );
}

/** Videos that already wait on YouTube keep their own time. */
const inLine = (t: TargetDto) => t.status === 'scheduled' && !t.handedOff;

/** Within one account, posts can trade places: the times stay, the posts move between them. */
function Reorderable({ items, accountId }: { items: TargetDto[]; accountId: string }) {
  const [order, setOrder] = useState(items);
  useEffect(() => setOrder(items), [items]);
  const save = useAction((orderedIds: string[]) => api.post('/targets/reorder', { accountId, orderedIds }), { success: 'New order saved.' });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const movable = order.filter(inLine);
  const fixed = order.filter((t) => !inLine(t));
  const slots = items.filter(inLine).map((t) => t.scheduledAt!);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = movable.findIndex((t) => t.id === active.id);
    const to = movable.findIndex((t) => t.id === over.id);
    const next = arrayMove(movable, from, to).map((t, i) => ({ ...t, scheduledAt: slots[i]! }));
    setOrder([...fixed, ...next]);
    save.mutate(next.map((t) => t.id), { onError: () => setOrder(items) });
  };

  return (
    <>
      {fixed.length > 0 && (
        <Card className="divide-y overflow-hidden">
          {fixed.map((t) => (
            <PostRow key={t.id} target={t} when={<When target={t} />} trailing={<RescheduleButton target={t} />} />
          ))}
        </Card>
      )}
      {movable.length > 1 && <Notice tone="info">Drag posts to change their order. The time slots stay where they are.</Notice>}
      {movable.length > 0 && (
        <Card className="overflow-hidden">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} modifiers={[vertical]}>
            <SortableContext items={movable.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              <ul className="divide-y">
                {movable.map((t) => (
                  <SortableRow key={t.id} target={t} disabled={movable.length < 2 || save.isPending} />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        </Card>
      )}
    </>
  );
}

function SortableRow({ target: t, disabled }: { target: TargetDto; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: t.id, disabled });
  const dates = useDates();
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn('flex items-center bg-surface', isDragging && 'relative z-10 rounded-lg bg-raised shadow-pop')}>
      <button ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={disabled} aria-label={`Move ${t.title}`} className="ml-1.5 grid h-11 w-8 shrink-0 cursor-grab touch-none place-items-center rounded-md text-faint hover:bg-hover hover:text-text active:cursor-grabbing disabled:cursor-default disabled:opacity-30">
        <GripVertical className="size-4" />
      </button>
      <PostRow
        target={t}
        className="flex-1 pl-2"
        showStatus={false}
        when={
          <>
            {dates.day(t.scheduledAt!)}, <When target={t} />
          </>
        }
        trailing={
          <>
            <StatusBadge target={t} className="mr-1 max-md:hidden" />
            <RescheduleButton target={t} />
          </>
        }
      />
    </li>
  );
}
