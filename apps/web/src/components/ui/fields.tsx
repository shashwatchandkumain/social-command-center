import { Check, ChevronDown } from 'lucide-react';
import { Checkbox as C, Select as S, Switch as W, ToggleGroup } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';

const field =
  'w-full rounded-md border border-line-strong bg-bg px-3 text-[13px] text-text transition-colors placeholder:text-faint hover:border-faint/60 focus:border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/30 disabled:opacity-50 aria-invalid:border-bad max-sm:text-base';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(field, 'h-9', className)} {...props} />;
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => (
  <textarea className={cn(field, 'field-sizing-content min-h-24 resize-y py-2 leading-relaxed', className)} {...props} />
);

/** Label, control, help and error, wired together for screen readers. */
export function Field(props: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: (ids: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode;
}) {
  const id = useId();
  const note = props.error ?? props.hint;
  return (
    <div className={cn('min-w-0', props.className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13px] font-medium">
          {props.label}
        </label>
        {props.aside && <span className="text-xs text-faint tnum">{props.aside}</span>}
      </div>
      {props.children({ id, ...(note ? { 'aria-describedby': `${id}-note` } : {}), ...(props.error ? { 'aria-invalid': true as const } : {}) })}
      {note && (
        <p id={`${id}-note`} className={cn('mt-1.5 text-xs', props.error ? 'text-bad' : 'text-faint')} role={props.error ? 'alert' : undefined}>
          {note}
        </p>
      )}
    </div>
  );
}

export interface Option {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
}
export function Select(props: {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  className?: string;
  id?: string;
  size?: 'sm' | 'md';
  'aria-label'?: string;
  'aria-describedby'?: string;
  disabled?: boolean;
}) {
  return (
    <S.Root value={props.value} onValueChange={props.onChange} disabled={props.disabled}>
      <S.Trigger
        id={props.id}
        aria-label={props['aria-label']}
        aria-describedby={props['aria-describedby']}
        className={cn(field, 'flex items-center justify-between gap-2 text-left [&>span]:truncate', props.size === 'sm' ? 'h-8 px-2.5' : 'h-9', props.className)}
      >
        <S.Value />
        <S.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-faint" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content position="popper" sideOffset={6} collisionPadding={12} className="z-[60] max-h-[min(340px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-line-strong bg-raised shadow-pop animate-in">
          <S.Viewport className="p-1">
            {props.options.map((o) => (
              <S.Item key={o.value} value={o.value} className="relative flex cursor-pointer items-center gap-2 rounded-[5px] py-[7px] pr-8 pl-2.5 text-[13px] outline-none select-none data-highlighted:bg-hover">
                <S.ItemText>
                  <span className="inline-flex items-center gap-2">
                    {o.icon}
                    {o.label}
                  </span>
                </S.ItemText>
                <S.ItemIndicator className="absolute right-2.5">
                  <Check className="size-3.5" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}

export function Switch({ className, ...props }: ComponentProps<typeof W.Root>) {
  return (
    <W.Root className={cn('relative h-5 w-9 shrink-0 cursor-pointer rounded-full bg-line-strong transition-colors data-[state=checked]:bg-good disabled:cursor-not-allowed disabled:opacity-50', className)} {...props}>
      <W.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform duration-150 data-[state=checked]:translate-x-[18px]" />
    </W.Root>
  );
}
export function SwitchRow(props: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-[13px] font-medium">{props.label}</span>
        {props.hint && <span className="mt-0.5 block text-xs text-faint">{props.hint}</span>}
      </label>
      <Switch id={id} checked={props.checked} onCheckedChange={props.onChange} disabled={props.disabled} className="mt-0.5" />
    </div>
  );
}

export function Checkbox({ className, ...props }: ComponentProps<typeof C.Root>) {
  return (
    <C.Root className={cn('grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-[5px] border border-line-strong bg-bg transition-colors hover:border-faint data-[state=checked]:border-primary data-[state=checked]:bg-primary', className)} {...props}>
      <C.Indicator>
        <Check className="size-3 stroke-[3] text-on-primary" />
      </C.Indicator>
    </C.Root>
  );
}

/** One choice from a few, always visible. */
export function Segmented<V extends string>(props: {
  value: V;
  onChange: (v: V) => void;
  options: Array<{ value: V; label: ReactNode; title?: string }>;
  label: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={props.value}
      onValueChange={(v) => v && props.onChange(v as V)}
      aria-label={props.label}
      className={cn('inline-flex rounded-md border border-line bg-bg p-0.5', props.className)}
    >
      {props.options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          title={o.title}
          aria-label={o.title}
          className={cn(
            'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium whitespace-nowrap text-muted transition-colors hover:text-text data-[state=on]:bg-raised data-[state=on]:text-text data-[state=on]:shadow-[0_0_0_1px_var(--line-strong)] [&_svg]:size-4',
            props.size === 'sm' ? 'h-[26px]' : 'h-[30px]',
          )}
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
