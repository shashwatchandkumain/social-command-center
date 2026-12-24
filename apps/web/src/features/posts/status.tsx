import type { TargetDto, TargetStatus } from '@scc/shared';
import { Ban, CalendarCheck2, CircleCheck, Clock, Hand, LoaderCircle, PencilLine, TriangleAlert, Upload } from 'lucide-react';
import type { ReactNode } from 'react';
import { isOpen } from '@/features/plan/state.ts';
import { cn } from '@/lib/cn.ts';

export const STATUS_LABEL: Record<TargetStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  uploading: 'Uploading',
  processing: 'Processing',
  published: 'Published',
  failed: 'Failed',
  cancelled: 'Cancelled',
};
export const STATUS_ICON: Record<TargetStatus, ReactNode> = {
  draft: <PencilLine />,
  scheduled: <Clock />,
  uploading: <Upload />,
  processing: <LoaderCircle className="animate-spin" />,
  published: <CircleCheck />,
  failed: <TriangleAlert />,
  cancelled: <Ban />,
};
export const STATUS_TEXT: Record<TargetStatus, string> = {
  draft: 'text-faint',
  scheduled: 'text-info',
  uploading: 'text-busy',
  processing: 'text-busy',
  published: 'text-good',
  failed: 'text-bad',
  cancelled: 'text-faint',
};

/** Scheduled in YouTube Studio, so YouTube publishes it and not this app. */
export const isHeld = (t: Pick<TargetDto, 'status' | 'platformPostId'>) => t.status === 'scheduled' && t.platformPostId !== null;

type Shown = Pick<TargetDto, 'status' | 'handedOff' | 'awaitingManualPost' | 'progress' | 'errorMessage' | 'publishMethod' | 'scheduledAt' | 'platformPostId'>;
export function describeStatus(t: Shown): { label: string; icon: ReactNode; tone: string } {
  if (t.awaitingManualPost) return { label: Date.now() - Date.parse(t.scheduledAt!) > 86_400_000 ? 'Not posted yet' : 'Time to post', icon: <Hand />, tone: 'text-busy' };
  if (isHeld(t)) return { label: 'Set on YouTube', icon: <CalendarCheck2 />, tone: 'text-info' };
  // The platform already has the file and will release it on time, so to a person it is simply scheduled.
  if (t.handedOff) return { label: 'Scheduled, uploaded', icon: <CalendarCheck2 />, tone: 'text-info' };
  if (t.status === 'uploading' && t.progress !== null) return { label: `Uploading ${t.progress}%`, icon: <Upload />, tone: 'text-busy' };
  if (t.status === 'scheduled' && t.errorMessage) return { label: 'Retrying', icon: <Clock />, tone: 'text-busy' };
  if (t.status === 'scheduled' && t.publishMethod === 'manual') return { label: 'Planned', icon: <Clock />, tone: 'text-info' };
  return { label: STATUS_LABEL[t.status], icon: STATUS_ICON[t.status], tone: STATUS_TEXT[t.status] };
}

/** Always an icon and a word, never colour alone. */
export function StatusBadge({ target, className }: { target: Shown; className?: string }) {
  const { label, icon, tone } = describeStatus(target);
  return (
    <span className={cn('inline-flex items-center gap-1.5 align-middle text-xs font-medium whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0', tone, className)}>
      {icon}
      {label}
    </span>
  );
}

const isBusy = (t: TargetDto) => (t.status === 'uploading' || t.status === 'processing') && !t.handedOff;
/** What the server will allow, so the interface never offers something that would be refused. */
export const can = {
  edit: (t: TargetDto) => t.source === 'app' && isOpen(t),
  reschedule: (t: TargetDto) => can.edit(t) || t.handedOff,
  /** A plan has nothing to stop, so it is only ever deleted. */
  cancel: (t: TargetDto) => !isHeld(t) && t.publishMethod === 'auto' && (t.status === 'scheduled' || t.handedOff),
  retry: (t: TargetDto) => t.status === 'failed' && t.retryable,
  publishNow: (t: TargetDto) => can.edit(t) && t.status !== 'failed' && t.publishMethod === 'auto' && t.mediaAssetId !== null && t.accountStatus === 'connected',
  markPosted: (t: TargetDto) => t.source === 'app' && !isBusy(t) && !t.handedOff && (t.status === 'failed' || (t.publishMethod === 'manual' && t.status === 'scheduled')),
  /** Ticked off without a link, so there is nothing to open and no numbers yet. */
  addLink: (t: TargetDto) => t.source === 'app' && t.status === 'published' && !t.platformPostId && !t.publishedUrl,
  reopen: (t: TargetDto) => t.plan !== null && t.publishMethod === 'manual' && (t.status === 'published' || isHeld(t)),
  delete: (t: TargetDto) => t.source === 'app' && t.status !== 'published' && !isBusy(t) && !isHeld(t),
};

/** The moment a post belongs to: when it went out, or when it will. */
export const momentOf = (t: Pick<TargetDto, 'publishedAt' | 'scheduledAt'>) => t.publishedAt ?? t.scheduledAt;
