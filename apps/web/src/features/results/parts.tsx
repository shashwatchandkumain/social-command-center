import type { TargetDto } from '@scc/shared';
import { Equal, Eye, Heart, TrendingDown, TrendingUp, UserPlus, Users } from 'lucide-react';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { PostThumb } from '@/features/posts/thumb.tsx';
import { cn } from '@/lib/cn.ts';
import { compact, useDates } from '@/lib/format.ts';
import { followerWord, mainStats, METRIC_LABEL, signed, verdict, type Verdict } from './stats.ts';

export function VerdictBadge({ verdict: v, className }: { verdict: Verdict; className?: string }) {
  const Icon = { up: TrendingUp, same: Equal, down: TrendingDown }[v.tone];
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', v.tone === 'up' ? 'text-good' : 'text-muted', className)}>
      <Icon className="size-3.5" aria-hidden /> {v.text}
    </span>
  );
}

/** The numbers of a published post on one short line, for lists that are about something else. */
export function MiniStats({ target: t }: { target: TargetDto }) {
  const m = t.metrics;
  if (m?.views == null) return null;
  const items = [
    { icon: Eye, label: METRIC_LABEL.views, text: compact(m.views) },
    m.reach !== null && { icon: Users, label: METRIC_LABEL.reach, text: compact(m.reach) },
    m.likes !== null && { icon: Heart, label: METRIC_LABEL.likes, text: compact(m.likes) },
    m.followers !== null && { icon: UserPlus, label: followerWord(t.platform), text: signed(m.followers) },
  ].filter((i) => i !== false);
  return (
    <span className="mt-1 flex gap-3.5 text-xs text-muted tnum">
      {items.map(({ icon: Icon, label, text }) => (
        <span key={label} title={label} className="inline-flex items-center gap-1">
          <Icon className="size-3.5 text-faint" aria-hidden />
          <span className="sr-only">{label}</span> {text}
        </span>
      ))}
    </span>
  );
}

/** One post with its main numbers. The whole line opens everything else. */
export function ResultRow({ target: t, usualViews }: { target: TargetDto; usualViews: number | null | undefined }) {
  const open = useOpenPost();
  const dates = useDates();
  const v = verdict(t, usualViews);
  return (
    <li className="relative px-4 py-3.5 transition-colors hover:bg-hover/60 lg:flex lg:items-center lg:gap-6">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <PostThumb target={t} className="h-14 w-[92px]" />
        <div className="min-w-0">
          <button className="line-clamp-2 text-left text-sm leading-snug font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
            {t.title}
          </button>
          <p className="mt-0.5 truncate text-xs text-faint">
            {dates.day(t.publishedAt!)}
            <span className="mx-1.5">·</span>
            {t.accountLabel}
          </p>
          {v && v.tone === 'up' && <VerdictBadge verdict={v} className="mt-0.5" />}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-[1fr_1.25fr_0.9fr_1.15fr_1.2fr] gap-1.5 lg:mt-0 lg:gap-1 lg:grid-cols-[repeat(5,84px)] lg:text-right">
        {mainStats(t).map((s) => (
          <div key={s.key} className="flex min-w-0 flex-col-reverse" title={s.text === null ? s.why : undefined}>
            <dt className="truncate text-2xs text-faint">{s.label}</dt>
            <dd className={cn('leading-6 tnum', s.text === null ? 'text-xs text-faint' : 'text-base font-semibold tracking-tight', s.key === 'followers' && s.text?.startsWith('+') && 'text-good')}>
              {s.text ?? (s.why.includes('two to three days') ? 'Not yet' : 'No data')}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
