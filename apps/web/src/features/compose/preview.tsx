import { composeInstagramCaption, isYoutubeShort, type AccountDto, type MediaDto } from '@scc/shared';
import { Film, Globe, Link2, Lock } from 'lucide-react';
import { AccountAvatar } from '@/components/platform.tsx';
import { cn } from '@/lib/cn.ts';
import { duration } from '@/lib/format.ts';
import type { AccountDraft } from './state.ts';

/** Roughly what followers will see. No view counts or likes, because there are none yet. */
export function Preview({ account, draft, media, picture, when }: { account: AccountDto; draft: AccountDraft; media: MediaDto | null; picture: string | null; when: string }) {
  const cover = draft.cover?.url ?? draft.cover?.posterUrl ?? null;
  const name = account.name ?? account.label;
  const short = account.platform === 'youtube' && media !== null && isYoutubeShort(media);

  if (account.platform === 'youtube' && !short)
    return (
      <div>
        <div className="relative aspect-video overflow-hidden rounded-xl border bg-black">
          <Media media={media} picture={cover ?? picture} contain />
          {media?.durationSeconds != null && <span className="absolute right-2 bottom-2 rounded bg-black/80 px-1 py-px font-mono text-2xs text-white">{duration(media.durationSeconds)}</span>}
        </div>
        <div className="mt-3 flex gap-3">
          <AccountAvatar account={account} size={34} />
          <div className="min-w-0">
            <p className={cn('line-clamp-2 text-sm leading-snug font-medium break-words', !draft.title && 'text-faint')}>{draft.title || 'Video title'}</p>
            <p className="mt-1 truncate text-xs text-muted">{name}</p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-faint">
              {{ public: <Globe className="size-3" />, unlisted: <Link2 className="size-3" />, private: <Lock className="size-3" /> }[draft.privacyStatus]}
              {when}
            </p>
          </div>
        </div>
        {draft.caption && <p className="mt-3 line-clamp-6 rounded-lg bg-hover p-3 text-xs leading-relaxed break-words whitespace-pre-wrap text-muted">{draft.caption}</p>}
      </div>
    );

  const text = account.platform === 'instagram' ? (draft.mediaType === 'STORIES' ? '' : composeInstagramCaption(draft.caption, draft.hashtags)) : draft.title;
  const square = account.platform === 'instagram' && draft.mediaType === 'IMAGE';
  return (
    <div className="mx-auto w-full max-w-[264px]">
      <div className={cn('relative overflow-hidden rounded-[22px] border border-line-strong bg-black', square ? 'aspect-[4/5]' : 'aspect-[9/16]')}>
        <Media media={media} picture={cover ?? picture} contain={square} />
        {!square && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3.5 pt-14 text-white">
            <p className="flex items-center gap-2 text-xs font-medium">
              <span className="grid size-6 place-items-center rounded-full bg-white/20 text-[10px]">{name.slice(0, 1)}</span>
              {account.username ?? name}
            </p>
            {text && <p className="mt-1.5 line-clamp-3 text-xs leading-snug break-words whitespace-pre-wrap opacity-90">{text}</p>}
          </div>
        )}
      </div>
      {square && text && (
        <p className="mt-2.5 line-clamp-6 text-xs leading-relaxed break-words whitespace-pre-wrap">
          <b className="font-medium">{account.username ?? name}</b> {text}
        </p>
      )}
      <p className="mt-2.5 text-center text-xs text-faint">
        {account.platform === 'youtube' ? 'YouTube treats this as a Short. ' : ''}
        {when}
      </p>
    </div>
  );
}

function Media({ media, picture, contain }: { media: MediaDto | null; picture: string | null; contain?: boolean }) {
  const fit = contain ? 'object-contain' : 'object-cover';
  if (media?.kind === 'video' && media.url && !picture) return <video src={media.url} controls preload="metadata" playsInline className={cn('size-full', fit)} />;
  if (picture) return <img src={picture} alt="" className={cn('size-full', fit)} />;
  return (
    <span className="grid size-full place-items-center text-white/35">
      <Film className="size-6" />
    </span>
  );
}
