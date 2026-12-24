import type { AccountDto, AccountStatus, Platform } from '@scc/shared';
import { ACCOUNT_STATUS_LABEL, PLATFORM_NAME } from '@scc/shared';
import { useState } from 'react';
import { cn } from '@/lib/cn.ts';

/** Simple glyphs drawn for this app. Slot two is outlined, so the two accounts of a platform differ without relying on colour. */
export function PlatformIcon({ platform, slot = 1, className }: { platform: Platform; slot?: number; className?: string }) {
  const second = slot % 2 === 0;
  const common = { viewBox: '0 0 20 20', role: 'img', 'aria-label': PLATFORM_NAME[platform] } as const;
  if (platform === 'youtube')
    return (
      <svg {...common} className={cn('size-4 shrink-0 text-youtube', className)}>
        <rect x="1.75" y="4.25" width="16.5" height="11.5" rx="3.6" fill={second ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth="1.5" />
        <path d="M8.4 7.5v5l4.2-2.5z" fill={second ? 'currentColor' : '#fff'} />
      </svg>
    );
  return (
    <svg {...common} className={cn('size-4 shrink-0 text-instagram', className)}>
      <rect x="2.75" y="2.75" width="14.5" height="14.5" rx="4.4" fill={second ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="3.3" fill="none" stroke={second ? 'currentColor' : '#fff'} strokeWidth="1.5" />
      <circle cx="14" cy="6" r="1" fill={second ? 'currentColor' : '#fff'} />
    </svg>
  );
}

export const platformText: Record<Platform, string> = { youtube: 'text-youtube-text', instagram: 'text-instagram-text' };
export const platformEdge: Record<Platform, string> = { youtube: 'border-youtube', instagram: 'border-instagram' };
export const platformBg: Record<Platform, string> = { youtube: 'bg-youtube', instagram: 'bg-instagram' };

/** "@name" the way both platforms write it. */
export const handleOf = (a: Pick<AccountDto, 'username' | 'name'>): string | null => (a.username ? `@${a.username.replace(/^@/, '')}` : a.name);

/** Profile picture with the platform glyph on its corner. Falls back to initials when there is none. */
export function AccountAvatar({ account, size = 32, className }: { account: Pick<AccountDto, 'platform' | 'slot' | 'label' | 'avatarUrl'>; size?: number; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const picture = account.avatarUrl && broken !== account.avatarUrl ? account.avatarUrl : null;
  // At this size initials would hide behind the platform glyph, so the glyph stands alone.
  if (!picture && size < 28)
    return (
      <span className={cn('grid shrink-0 place-items-center', className)} style={{ width: size, height: size }}>
        <PlatformIcon platform={account.platform} slot={account.slot} className="size-[18px]" />
      </span>
    );
  const initials = account.label.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className={cn('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      {picture ? (
        <img src={picture} alt="" referrerPolicy="no-referrer" onError={() => setBroken(picture)} className="size-full rounded-full object-cover" />
      ) : (
        <span className="grid size-full place-items-center rounded-full bg-fill-strong font-medium text-muted" style={{ fontSize: size * 0.34 }}>
          {initials}
        </span>
      )}
      <span className="absolute -right-1 -bottom-1 grid place-items-center rounded-[5px] bg-[var(--under,var(--bg))] p-px">
        <PlatformIcon platform={account.platform} slot={account.slot} className="size-3.5" />
      </span>
    </span>
  );
}

const DOT: Record<AccountStatus, string> = {
  connected: 'bg-good',
  disconnected: 'bg-transparent ring-1 ring-faint ring-inset',
  token_expired: 'bg-bad',
  reauth_required: 'bg-bad',
  publishing_unavailable: 'bg-busy',
};
export const ConnectionStatus = ({ status, className }: { status: AccountStatus; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted', className)}>
    <span className={cn('size-2 rounded-full', DOT[status])} />
    {ACCOUNT_STATUS_LABEL[status]}
  </span>
);
