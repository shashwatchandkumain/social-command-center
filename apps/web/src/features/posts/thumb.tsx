import type { TargetDto } from '@scc/shared';
import { Film, Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { cn } from '@/lib/cn.ts';
import { duration } from '@/lib/format.ts';

export function Picture({ url, kind, className }: { url: string | null; kind: string | null; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return url && broken !== url ? (
    <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(url)} className={cn('size-full object-cover', className)} />
  ) : (
    <span className={cn('grid size-full place-items-center text-faint', className)}>{kind === 'image' ? <ImageIcon className="size-4" /> : <Film className="size-4" />}</span>
  );
}

export function PostThumb({ target, className, showPlatform = true }: { target: TargetDto; className?: string; showPlatform?: boolean }) {
  // A plan has no picture yet, so its platform stands in for one.
  if (!target.thumbnailUrl && !target.mediaKind)
    return (
      <span className={cn('grid h-11 w-[72px] shrink-0 place-items-center rounded-md border border-dashed', className)}>
        <PlatformIcon platform={target.platform} slot={target.accountSlot} className="size-5" />
      </span>
    );
  return (
    <span className={cn('relative block h-11 w-[72px] shrink-0 overflow-hidden rounded-md border bg-raised', className)}>
      <Picture url={target.thumbnailUrl} kind={target.mediaKind} />
      {showPlatform && (
        <span className="absolute top-1 left-1 grid place-items-center rounded-[5px] bg-surface p-0.5">
          <PlatformIcon platform={target.platform} slot={target.accountSlot} className="size-3" />
        </span>
      )}
      {target.mediaDurationSeconds !== null && (
        <span className="absolute right-1 bottom-1 rounded-[4px] bg-black/75 px-1 text-[10px] leading-4 text-white tnum">{duration(target.mediaDurationSeconds)}</span>
      )}
    </span>
  );
}
