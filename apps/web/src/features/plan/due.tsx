import type { TargetDto } from '@scc/shared';
import { CalendarClock, CircleCheck, Hand } from 'lucide-react';
import { useState } from 'react';
import { PlatformIcon } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card } from '@/components/ui/misc.tsx';
import { useMarkPosted, usePostDialog } from '@/features/posts/actions.tsx';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { useDates } from '@/lib/format.ts';

/** Plans whose time has come. One tap says they are posted, or gives them a new time. */
export function Due({ items }: { items: TargetDto[] }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <Card className="mb-4 overflow-hidden border-busy/35" aria-label="Waiting for you">
      <ul className="divide-y">
        {(all ? items : items.slice(0, 3)).map((t) => (
          <DueRow key={t.id} target={t} />
        ))}
      </ul>
      {items.length > 3 && (
        <button className="w-full border-t px-4 py-2 text-left text-xs text-muted hover:text-text" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `${items.length - 3} more waiting`}
        </button>
      )}
    </Card>
  );
}

function DueRow({ target: t }: { target: TargetDto }) {
  const open = useOpenPost();
  const dialog = usePostDialog((s) => s.open);
  const mark = useMarkPosted();
  const dates = useDates();
  return (
    <li className="relative flex items-center gap-3 py-2.5 pr-3 pl-4 hover:bg-hover/60">
      <Hand className="size-4 shrink-0 text-busy" aria-hidden />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
        <button className="block max-w-full min-w-0 truncate text-left text-[13px] font-medium after:absolute after:inset-0" onClick={() => open(t.id)}>
          {t.title}
        </button>
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-faint sm:shrink-0">
          <PlatformIcon platform={t.platform} slot={t.accountSlot} className="size-3.5" />
          <span className="truncate">
            {dates.day(t.scheduledAt!)}, {dates.time(t.scheduledAt!)}, {t.accountLabel}
          </span>
        </p>
      </div>
      <div className="relative z-10 flex shrink-0 gap-1.5">
        <Button size="xs" variant="ghost" onClick={() => dialog('reschedule', t)} aria-label={`Move ${t.title}`}>
          <CalendarClock /> <span className="max-sm:hidden">Move</span>
        </Button>
        <Button size="xs" loading={mark.isPending} onClick={() => mark.mutate({ target: t })}>
          <CircleCheck /> Posted
        </Button>
      </div>
    </li>
  );
}
