import type { TargetDto } from '@scc/shared';
import { ExternalLink, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Tip } from '@/components/ui/overlays.tsx';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { MiniStats } from '@/features/results/parts.tsx';
import { PostMenu, useRetry } from './actions.tsx';
import { useOpenPost } from './sheet-link.ts';
import { can, momentOf, StatusBadge } from './status.tsx';
import { PostThumb } from './thumb.tsx';

/** One post on one account, as a compact line. The whole line opens the details. */
export function PostRow({ target: t, when, showStatus = true, showAccount = true, trailing, className }: { target: TargetDto; when?: ReactNode; showStatus?: boolean; showAccount?: boolean; trailing?: ReactNode; className?: string }) {
  const open = useOpenPost();
  const dates = useDates();
  const retry = useRetry();
  const at = momentOf(t);
  return (
    <div className={cn('group relative flex items-center gap-4 px-5 py-2.5 transition-colors hover:bg-hover max-sm:gap-3 max-sm:px-4', className)}>
      <PostThumb target={t} />
      <div className="min-w-0 flex-1">
        <button className="block max-w-full truncate text-left text-[13px] font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
          {t.title}
        </button>
        <p className="mt-0.5 truncate text-xs text-faint">
          {when ?? (at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time set')}
          {showAccount && (
            <>
              <span className="mx-1.5">·</span>
              {t.accountLabel}
            </>
          )}
        </p>
        <MiniStats target={t} />
        {t.status === 'failed' && t.errorMessage && <p className="mt-1 line-clamp-2 text-xs text-bad">{t.errorMessage}</p>}
      </div>
      {showStatus && <StatusBadge target={t} className="max-sm:[&]:text-[0px] max-sm:[&_svg]:size-4" />}
      <div className="relative z-10 flex items-center gap-1">
        {trailing}
        {can.retry(t) && (
          <Button size="xs" loading={retry.isPending} onClick={() => retry.mutate(t)}>
            <RotateCcw /> Retry
          </Button>
        )}
        {t.publishedUrl && (
          <Tip label="Open the live post">
            <Button asChild variant="ghost" size="iconSm">
              <a href={t.publishedUrl} target="_blank" rel="noreferrer" aria-label={`Open ${t.title}`}>
                <ExternalLink />
              </a>
            </Button>
          </Tip>
        )}
        <PostMenu target={t} />
      </div>
    </div>
  );
}
