import { X } from 'lucide-react';
import { AlertDialog, Dialog as D, DropdownMenu, Popover as P, Tooltip as T } from 'radix-ui';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';
import { Button } from './button.tsx';

const scrim = 'fixed inset-0 z-50 bg-black/60 animate-fade';
const pop = 'z-50 rounded-lg bg-raised shadow-pop animate-in outline-none';

export function Dialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Something has been typed, so a click next to the dialog does not throw it away. */
  keep?: boolean;
}) {
  return (
    <D.Root open={props.open} onOpenChange={props.onOpenChange}>
      <D.Portal>
        <D.Overlay className={scrim} />
        <D.Content
          onInteractOutside={(e) => props.keep && e.preventDefault()}
          {...(props.description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed z-50 flex flex-col bg-surface shadow-pop outline-none [--under:var(--surface)]',
            'max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:rounded-t-2xl max-sm:animate-sheet-up',
            'sm:top-1/2 sm:left-1/2 sm:max-h-[86dvh] sm:w-[min(540px,calc(100vw-32px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:animate-fade',
            props.className,
          )}
        >
          <header className="flex items-start gap-3 px-6 pt-6 pb-4 max-sm:px-5">
            <div className="min-w-0 flex-1">
              <D.Title className="text-lg leading-6 font-semibold wide">{props.title}</D.Title>
              {props.description && <D.Description className="mt-1 text-[13px] text-muted">{props.description}</D.Description>}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="iconSm" aria-label="Close" className="-mt-1 -mr-2">
                <X />
              </Button>
            </D.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6 max-sm:px-5">{props.children}</div>
          {props.footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-6 py-4 max-sm:px-5 max-sm:[&>button]:h-11 max-sm:[&>button]:flex-1 pb-[max(14px,env(safe-area-inset-bottom))]">{props.footer}</footer>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** A panel from the right on large screens and from the bottom on phones. */
export function Sheet(props: { open: boolean; onOpenChange: (open: boolean) => void; title: string; children: ReactNode; className?: string }) {
  return (
    <D.Root open={props.open} onOpenChange={props.onOpenChange}>
      <D.Portal>
        <D.Overlay className={scrim} />
        <D.Content
          aria-describedby={undefined}
          className={cn(
            'fixed z-50 flex flex-col bg-surface shadow-pop outline-none [--under:var(--surface)]',
            'max-sm:inset-x-0 max-sm:bottom-0 max-sm:h-[90dvh] max-sm:rounded-t-2xl max-sm:animate-sheet-up',
            'sm:inset-y-0 sm:right-0 sm:w-[min(480px,100vw)] sm:animate-sheet',
            props.className,
          )}
        >
          <D.Title className="sr-only">{props.title}</D.Title>
          {props.children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export const SheetClose = D.Close;

export function Confirm(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: ReactNode;
  action: string;
  danger?: boolean;
  onConfirm: () => unknown;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={scrim} />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-surface p-6 shadow-pop outline-none animate-fade">
          <AlertDialog.Title className="text-lg leading-6 font-semibold wide">{props.title}</AlertDialog.Title>
          <AlertDialog.Description asChild>
            <div className="mt-2 text-[13px] leading-relaxed text-muted">{props.body}</div>
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>{props.danger ? 'Keep it' : 'Not yet'}</Button>
            </AlertDialog.Cancel>
            <Button
              variant={props.danger ? 'danger' : 'primary'}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await props.onConfirm();
                  props.onOpenChange(false);
                } catch {
                  // The action has already shown its own error.
                } finally {
                  setBusy(false);
                }
              }}
            >
              {props.action}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export function MenuContent({ className, ...props }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content sideOffset={6} align="end" collisionPadding={12} className={cn(pop, 'max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] min-w-44 overflow-y-auto p-1', className)} {...props} />
    </DropdownMenu.Portal>
  );
}
export function MenuItem({ className, danger, ...props }: ComponentProps<typeof DropdownMenu.Item> & { danger?: boolean }) {
  return (
    <DropdownMenu.Item
      className={cn(
        'flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-40 data-highlighted:bg-hover [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-faint',
        danger && 'text-bad [&_svg]:text-bad',
        className,
      )}
      {...props}
    />
  );
}
export const MenuLabel = ({ className, ...props }: ComponentProps<typeof DropdownMenu.Label>) => <DropdownMenu.Label className={cn('px-2.5 pt-2 pb-1 text-xs text-faint', className)} {...props} />;
export const MenuSeparator = () => <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />;

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;
export function PopoverContent({ className, ...props }: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content sideOffset={6} collisionPadding={12} className={cn(pop, 'p-3', className)} {...props} />
    </P.Portal>
  );
}

export function Tip({ label, side = 'top', children }: { label: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} collisionPadding={8} className="z-[60] max-w-64 rounded-md bg-raised px-2.5 py-1.5 text-xs text-text shadow-pop animate-in">
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
export const TipProvider = T.Provider;
