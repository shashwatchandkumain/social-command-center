import { CircleAlert, RefreshCw } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { Button } from './button.tsx';

export const Card = ({ className, ...props }: ComponentProps<'section'>) => <section className={cn('rounded-xl border bg-surface', className)} {...props} />;
export function CardHeader(props: { title: ReactNode; aside?: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <header className={cn('flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-3 pb-2', props.className)}>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold tracking-tight">{props.title}</h2>
        {props.hint && <p className="text-xs text-faint">{props.hint}</p>}
      </div>
      {props.aside}
    </header>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-md bg-hover', className)} />;
export function SkeletonRows({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn('divide-y', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="h-10 w-16" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-2.5 w-1/4" />
          </div>
          <Skeleton className="h-5 w-20" />
        </div>
      ))}
    </div>
  );
}

export function Empty(props: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', props.className)}>
      <div className="mb-4 grid size-11 place-items-center rounded-xl border bg-raised text-faint [&_svg]:size-5">{props.icon}</div>
      <h3 className="text-sm font-semibold">{props.title}</h3>
      {props.children && <p className="mt-1.5 max-w-sm text-[13px] text-muted">{props.children}</p>}
      {props.action && <div className="mt-5 flex flex-wrap justify-center gap-2">{props.action}</div>}
    </div>
  );
}

export function LoadError({ error, retry, className }: { error: unknown; retry?: () => void; className?: string }) {
  return (
    <Empty
      className={className}
      icon={<CircleAlert className="text-bad" />}
      title="Could not load this"
      action={
        retry && (
          <Button size="sm" onClick={retry}>
            <RefreshCw /> Try again
          </Button>
        )
      }
    >
      {messageOf(error)}
    </Empty>
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-grid min-w-5 place-items-center rounded border border-line-strong bg-bg px-1 font-mono text-2xs text-faint">{children}</kbd>
);

export function PageHeader(props: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{props.title}</h1>
        {props.sub && <p className="mt-0.5 text-[13px] text-muted">{props.sub}</p>}
      </div>
      {props.actions && <div className="flex flex-wrap items-center gap-2">{props.actions}</div>}
    </header>
  );
}

export function Notice(props: { tone: 'info' | 'busy' | 'bad' | 'good'; icon?: ReactNode; children: ReactNode; action?: ReactNode; className?: string }) {
  const tone = { info: 'border-info/25 bg-info-soft [&>svg]:text-info', busy: 'border-busy/25 bg-busy-soft [&>svg]:text-busy', bad: 'border-bad/25 bg-bad-soft [&>svg]:text-bad', good: 'border-good/25 bg-good-soft [&>svg]:text-good' }[props.tone];
  return (
    <div role={props.tone === 'bad' ? 'alert' : undefined} className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0', tone, props.className)}>
      {props.icon ?? <CircleAlert />}
      <div className="min-w-0 flex-1 leading-relaxed">{props.children}</div>
      {props.action}
    </div>
  );
}
