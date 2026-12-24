import type { TargetDto } from '@scc/shared';
import { Eye } from 'lucide-react';
import { useState, type DragEvent, type ReactNode } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { Tip } from '@/components/ui/overlays.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { can, describeStatus, momentOf } from '@/features/posts/status.tsx';
import { Picture, PostThumb } from '@/features/posts/thumb.tsx';
import { MiniStats } from '@/features/results/parts.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, useDates } from '@/lib/format.ts';

export interface DayActions {
  /** Opens everything on one day. */
  openDay: (day: string) => void;
  plan: (day: string, accountId?: string) => void;
  move: (posts: TargetDto[], day: string) => void;
}
export type ByDay = Map<string, TargetDto[]>;

export const viewsOf = (posts: TargetDto[]) => posts.reduce((sum, t) => sum + (t.metrics?.views ?? 0), 0);

export const Views = ({ n, className }: { n: number; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1 text-2xs text-muted tnum', className)} title={`${n.toLocaleString('en-IN')} views`}>
    <Eye className="size-3 text-faint" aria-label="Views" /> {compact(n)}
  </span>
);

/** Upright like the posts themselves. YouTube's sideways previews of upright videos are cropped to the video. */
export function Tile({ target: t, className }: { target: TargetDto; className?: string }) {
  return (
    <span className={cn('relative block h-[57px] w-8 shrink-0 overflow-hidden rounded-[5px] bg-hover', className)}>
      {t.thumbnailUrl || t.mediaKind ? <Picture url={t.thumbnailUrl} kind={t.mediaKind} /> : <span className="block size-full rounded-[5px] border border-dashed border-line-strong" />}
      <span className="absolute bottom-0 left-0 grid place-items-center rounded-tr-[5px] bg-surface p-[2px]">
        <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3" />
      </span>
    </span>
  );
}

/** A published post as nothing but its picture. The words appear on hover and on opening it. */
export function PictureButton({ target: t }: { target: TargetDto }) {
  const open = useOpenPost();
  const dates = useDates();
  const views = t.metrics?.views;
  return (
    <Tip
      label={
        <span className="block">
          <span className="block font-medium">{t.title}</span>
          <span className="mt-0.5 block text-muted">
            {dates.time(momentOf(t)!)}, {t.accountLabel}
            {views != null && `, ${compact(views)} views`}
          </span>
        </span>
      }
    >
      <button aria-label={`${t.title}, ${t.accountLabel}`} onClick={() => open(t.id)} className="rounded-[5px] transition-[filter,scale] hover:scale-105 hover:brightness-110">
        <Tile target={t} />
      </button>
    </Tip>
  );
}

const DRAG = 'application/x-scc-posts';
/** What is being dragged. The browser hides the data itself until the drop. */
let dragged: TargetDto[] = [];

export function dragProps(posts: TargetDto[]) {
  if (!posts.every(can.reschedule)) return {};
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      dragged = posts;
      e.dataTransfer.setData(DRAG, posts.map((t) => t.id).join());
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      dragged = [];
    },
  };
}

/** Lets planned posts be dropped on a day. They keep their time. */
export function useDrop(accept: (posts: TargetDto[]) => boolean, onDrop: (posts: TargetDto[]) => void) {
  const [over, setOver] = useState(false);
  const ok = (e: DragEvent) => e.dataTransfer.types.includes(DRAG) && dragged.length > 0 && accept(dragged);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!ok(e)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!ok(e)) return;
        e.preventDefault();
        onDrop(dragged);
      },
    },
  };
}

/** One post as a full line: in the list, and when a day is opened. */
export function PostLine({ target: t, onOpen, showAccount = true }: { target: TargetDto; onOpen?: () => void; showAccount?: boolean }) {
  const open = useOpenPost();
  const dates = useDates();
  const status = describeStatus(t);
  return (
    <button
      onClick={() => {
        onOpen?.();
        open(t.id);
      }}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-hover/60"
    >
      <span className="w-[62px] shrink-0 text-[13px] text-muted tnum">{dates.time(momentOf(t)!)}</span>
      <PostThumb target={t} showPlatform={false} className="h-[57px] w-8" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[13px] leading-snug font-medium">{t.title}</span>
        {showAccount && (
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-faint">
            <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3.5" />
            <span className="truncate">{t.accountLabel}</span>
          </span>
        )}
        <MiniStats target={t} />
      </span>
      {t.status !== 'published' && (
        <span className={cn('flex shrink-0 items-center gap-1.5 text-xs font-medium [&_svg]:size-3.5', status.tone)}>
          {status.icon}
          <span className="max-sm:sr-only">{status.label}</span>
        </span>
      )}
    </button>
  );
}

export function DayNumber({ children, today, faint }: { children: ReactNode; today: boolean; faint?: boolean }) {
  return <span className={cn('grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs tnum', today ? 'bg-primary font-semibold text-on-primary' : faint ? 'text-faint' : 'text-muted')}>{children}</span>;
}
