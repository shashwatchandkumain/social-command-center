import type { MetricKey, TargetDto } from '@scc/shared';
import { Equal, Eye, Heart, TrendingDown, TrendingUp, UserPlus, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';
import { compact } from '@/lib/format.ts';
import { followerWord, METRIC_LABEL, signed, type Verdict } from './stats.ts';

export function VerdictBadge({ verdict: v, className }: { verdict: Verdict; className?: string }) {
  const Icon = { up: TrendingUp, same: Equal, down: TrendingDown }[v.tone];
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', v.tone === 'up' ? 'text-good' : 'text-muted', className)}>
      <Icon className="size-3.5" aria-hidden /> {v.text}
    </span>
  );
}

/** The numbers of a published post on one short line, where there is no room for columns. */
export function MiniStats({ target: t, className }: { target: TargetDto; className?: string }) {
  const m = t.metrics;
  if (m?.views == null) return null;
  const items = [
    { icon: Eye, label: METRIC_LABEL.views, text: compact(m.views) },
    m.reach !== null && { icon: Users, label: METRIC_LABEL.reach, text: compact(m.reach) },
    m.likes !== null && { icon: Heart, label: METRIC_LABEL.likes, text: compact(m.likes) },
    m.followers !== null && { icon: UserPlus, label: followerWord(t.platform), text: signed(m.followers) },
  ].filter((i) => i !== false);
  return (
    <span className={cn('mt-1 flex gap-3.5 text-xs text-muted', className)}>
      {items.map(({ icon: Icon, label, text }) => (
        <span key={label} title={label} className="inline-flex items-center gap-1">
          <Icon className="size-3.5 text-faint" aria-hidden />
          <span className="sr-only">{label}</span> {text}
        </span>
      ))}
    </span>
  );
}

export type StatTab = { key: MetricKey; label: string; value: string | null; change?: number | null; note?: ReactNode; title?: string };

/** Headline numbers side by side. With `onPick`, each one also chooses what the chart below shows. */
export function StatRow({ items, days, picked, onPick, className }: { items: StatTab[]; days: number; picked?: MetricKey; onPick?: (key: MetricKey) => void; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-1 lg:grid-cols-4', className)} role={onPick ? 'group' : undefined} aria-label={onPick ? 'Shown in the chart' : undefined}>
      {items.map((s) => {
        const body = (
          <>
            <span className="block text-[13px] text-muted">{s.label}</span>
            <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
              {s.value === null ? <span className="text-sm leading-9 text-faint">Not available</span> : <span className="text-[28px] leading-9 font-semibold wide max-sm:text-2xl">{s.value}</span>}
              {s.change != null && Math.abs(s.change) >= 0.005 && <Change value={s.change} days={days} />}
            </span>
            {items.some((i) => i.note) && <span className="mt-1 flex min-h-4 flex-wrap gap-x-3 text-xs text-faint">{s.value !== null && s.note}</span>}
          </>
        );
        const style = 'block min-w-0 rounded-lg px-4 py-3 text-left max-sm:px-3';
        return onPick ? (
          <button key={s.key} title={s.title} aria-pressed={picked === s.key} onClick={() => onPick(s.key)} className={cn(style, 'transition-colors', picked === s.key ? 'bg-fill' : 'hover:bg-hover')}>
            {body}
          </button>
        ) : (
          <div key={s.key} title={s.title} className={style}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function Change({ value, days }: { value: number; days: number }) {
  const up = value >= 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', up ? 'text-good' : 'text-muted')} title={`Compared with the ${days} days before`}>
      <Icon className="size-3.5" aria-label={up ? 'Up' : 'Down'} /> {Math.round(Math.abs(value) * 100)}%
    </span>
  );
}
