import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn.ts';

const styles = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors duration-100 select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0 [&_svg]:size-4',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-on-primary hover:bg-primary-hover',
        secondary: 'border border-line-strong bg-raised hover:bg-hover',
        ghost: 'text-muted hover:bg-hover hover:text-text',
        danger: 'border border-bad/35 bg-bad-soft text-bad hover:border-bad/70',
      },
      size: { md: 'h-9 px-3.5', sm: 'h-8 px-3', xs: 'h-7 px-2 text-xs [&_svg]:size-3.5', icon: 'size-9', iconSm: 'size-8', lg: 'h-11 px-5 text-sm' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

type Props = ComponentProps<'button'> & VariantProps<typeof styles> & { asChild?: boolean; loading?: boolean };

export function Button({ className, variant, size, asChild, loading, children, disabled, type = 'button', ...props }: Props) {
  if (asChild) return <Slot.Root className={cn(styles({ variant, size }), className)} {...props}>{children}</Slot.Root>;
  return (
    <button type={type} className={cn(styles({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <LoaderCircle className="animate-spin" />}
      {children}
    </button>
  );
}
