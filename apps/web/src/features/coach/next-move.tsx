import type { AccountDto } from '@scc/shared';
import { Bell, CopyPlus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { usePush } from '@/lib/push.ts';
import { times, useCarry, useCoach } from './data.ts';

const HIDDEN = 'scc-hidden-tips';
function hidden(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/** One thing worth doing now, above the calendar. Never more than one, and never again once it is waved away. */
export function NextMove({ accounts }: { accounts: AccountDto[] }) {
  const [gone, setGone] = useState(hidden);
  const push = usePush();
  const plan = useCarry();
  const { data } = useCoach();
  const hide = (key: string) => {
    const next = [...gone, key].slice(-200);
    setGone(next);
    localStorage.setItem(HIDDEN, JSON.stringify(next));
  };
  const label = (id: string) => accounts.find((a) => a.id === id)?.label;

  if (push.state === 'off' && !gone.includes('push'))
    return (
      <Strip icon={<Bell />} onHide={() => hide('push')} action={<Button size="xs" loading={push.busy} onClick={() => void push.turnOn()}>Turn on</Button>}>
        Get reminders and good news on this device.
      </Strip>
    );
  const next = data?.carry.find((c) => !gone.includes(`${c.id}:${c.toAccountId}`));
  if (!next) return null;
  return (
    <Strip icon={<CopyPlus />} onHide={() => hide(`${next.id}:${next.toAccountId}`)} action={<Button size="xs" onClick={() => plan(next)}>Plan it</Button>}>
      <b className="font-medium text-text">“{next.title}”</b> got {times(next.ratio)} your usual views on {label(next.accountId)}. It is not on {label(next.toAccountId)} yet.
    </Strip>
  );
}

const Strip = ({ icon, children, action, onHide }: { icon: ReactNode; children: ReactNode; action: ReactNode; onHide: () => void }) => (
  <aside className="mb-5 flex items-center gap-3 rounded-xl bg-surface py-2 pr-2 pl-4 text-[13px] text-muted [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-faint" aria-label="Suggestion">
    {icon}
    <p className="line-clamp-2 max-sm:line-clamp-3 min-w-0 flex-1 leading-snug">{children}</p>
    {action}
    <Button variant="ghost" size="iconSm" aria-label="Hide this" onClick={onHide}>
      <X />
    </Button>
  </aside>
);
