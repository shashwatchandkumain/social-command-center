import { Check, ListFilter, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/overlays.tsx';
import { CalendarView, type StatusGroup } from '@/features/calendar/calendar-view.tsx';
import { STATUS_ICON, STATUS_TEXT } from '@/features/posts/status.tsx';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { useAccounts } from '@/lib/queries.ts';

const GROUPS: Array<{ value: StatusGroup; label: string }> = [
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Draft' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function CalendarPage() {
  const { data: accounts, error, refetch } = useAccounts();
  const dates = useDates();
  const [hidden, setHidden] = useState<string[]>([]);
  const [groups, setGroups] = useState<StatusGroup[]>(['scheduled', 'published', 'draft', 'failed']);
  if (error && !accounts) return <LoadError error={error} retry={() => void refetch()} />;
  if (!accounts) return <Skeleton className="h-[70dvh] w-full rounded-xl" />;
  const changed = groups.length !== 4 || groups.includes('cancelled');

  return (
    <>
      <PageHeader
        title="Content Calendar"
        sub={`All times in ${dates.zone}`}
        actions={
          <Button asChild variant="primary">
            <Link to="/compose">
              <Plus /> Create post
            </Link>
          </Button>
        }
      />
      <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Accounts shown">
        {accounts.map((a) => {
          const on = !hidden.includes(a.id);
          return (
            <button
              key={a.id}
              aria-pressed={on}
              onClick={() => setHidden(toggle(hidden, a.id))}
              className={cn('flex h-9 shrink-0 items-center gap-2 rounded-full border py-1 pr-3 pl-1.5 text-xs font-medium transition-colors', on ? 'border-line-strong bg-raised' : 'border-line text-faint opacity-60 hover:opacity-100')}
            >
              <AccountAvatar account={a} size={24} />
              {a.label}
            </button>
          );
        })}
      </div>
      <CalendarView
        accounts={accounts}
        visible={accounts.filter((a) => !hidden.includes(a.id)).map((a) => a.id)}
        groups={groups}
        filters={
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" className={cn(changed && 'border-focus/60')}>
                <ListFilter /> Status
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-48 p-1">
              {GROUPS.map((g) => (
                <button key={g.value} role="checkbox" aria-checked={groups.includes(g.value)} onClick={() => setGroups(toggle(groups, g.value))} className="flex w-full items-center gap-2.5 rounded-[5px] px-2.5 py-2 text-left text-[13px] hover:bg-hover">
                  <span className={cn('[&_svg]:size-4', STATUS_TEXT[g.value])}>{STATUS_ICON[g.value]}</span>
                  <span className="flex-1">{g.label}</span>
                  {groups.includes(g.value) && <Check className="size-3.5" />}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        }
      />
    </>
  );
}
