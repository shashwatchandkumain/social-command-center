import type { TargetDto } from '@scc/shared';
import { Film, Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { cn } from '@/lib/cn.ts';

export function Picture({ url, kind, className }: { url: string | null; kind: string | null; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return url && broken !== url ? (
    <img src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(url)} className={cn('size-full object-cover', className)} />
  ) : (
    <span className={cn('grid size-full place-items-center text-faint', className)}>{kind === 'image' ? <ImageIcon className="size-4" /> : <Film className="size-4" />}</span>
  );
}

/** Upright like the posts themselves. YouTube's sideways previews of upright videos are cropped to the video. */
export function PostThumb({ target: t, className, showPlatform = true }: { target: TargetDto; className?: string; showPlatform?: boolean }) {
  const box = cn('relative block h-16 w-9 shrink-0 overflow-hidden rounded-md', className);
  // A plan has no picture yet, so its platform stands in for one.
  if (!t.thumbnailUrl && !t.mediaKind)
    return (
      <span className={cn(box, 'grid place-items-center border border-dashed border-line-strong')}>
        <PlatformIcon platform={t.platform} slot={t.accountSlot} />
      </span>
    );
  return (
    <span className={cn(box, 'bg-fill')}>
      <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
      {showPlatform && (
        <span className="absolute bottom-0 left-0 grid place-items-center rounded-tr-md bg-black/70 p-[3px]">
          <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3" />
        </span>
      )}
    </span>
  );
}
