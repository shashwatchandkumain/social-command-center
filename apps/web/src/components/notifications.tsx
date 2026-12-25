import type { NotificationDto, NotificationType } from '@scc/shared';
import { Bell, ChartColumn, CheckCheck, CircleCheck, Clock, Flame, Hand, LoaderCircle, Timer, TriangleAlert, Trophy, Unplug } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useOpenPost } from '@/features/posts/sheet-link.ts';
import { api } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { ago } from '@/lib/format.ts';
import { queryClient, useNotifications } from '@/lib/queries.ts';
import { Button } from './ui/button.tsx';
import { Empty } from './ui/misc.tsx';
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from './ui/overlays.tsx';

const ICON: Record<NotificationType, ReactNode> = {
  post_approaching: <Clock className="text-info" />,
  post_published: <CircleCheck className="text-good" />,
  post_failed: <TriangleAlert className="text-bad" />,
  post_processing: <LoaderCircle className="text-busy" />,
  job_delayed: <Timer className="text-busy" />,
  account_reauth: <Unplug className="text-bad" />,
  manual_reminder: <Hand className="text-busy" />,
  post_hit: <Flame className="text-busy" />,
  milestone: <Trophy className="text-good" />,
  weekly_recap: <ChartColumn className="text-info" />,
};

async function markRead(ids?: string[]) {
  // Reading again later is harmless, so a hiccup here needs no message.
  await api.post('/notifications/read', { ids }).catch(() => undefined);
  await queryClient.invalidateQueries({ queryKey: ['notifications'] });
}

export function NotificationBell() {
  const { data } = useNotifications();
  const navigate = useNavigate();
  const openPost = useOpenPost();
  useLiveToasts(data?.items);
  const unread = data?.unread ?? 0;
  // The number on the icon of the installed app.
  useEffect(() => void navigator.setAppBadge?.(unread).catch(() => undefined), [unread]);

  const visit = (n: NotificationDto) => {
    if (!n.readAt) void markRead([n.id]);
    if (n.targetId && n.postId) openPost(n.targetId);
    else if (n.type === 'weekly_recap') void navigate('/analytics');
    else if (n.accountId) void navigate(n.type === 'milestone' ? `/channels/${n.accountId}` : '/accounts');
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="iconSm" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-on-primary ">{unread > 99 ? '99+' : unread}</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(560px,80dvh)] w-[min(380px,calc(100vw-24px))] flex-col p-0">
        <div className="flex h-12 shrink-0 items-center justify-between pr-2 pl-4 pt-1">
          <h2 className="text-[15px] font-semibold">Notifications</h2>
          <Button variant="ghost" size="xs" disabled={!unread} onClick={() => void markRead()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        {data?.items.length ? (
          <ul className="min-h-0 overflow-y-auto p-1">
            {data.items.map((n) => (
              <li key={n.id}>
                <PopoverClose asChild>
                  <button className="flex w-full gap-3 rounded-md px-3 py-2.5 text-left hover:bg-hover" onClick={() => visit(n)}>
                    <span className="mt-0.5 [&_svg]:size-4">{ICON[n.type]}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[13px] leading-snug break-words', n.readAt ? 'text-muted' : 'font-medium')}>{n.title}</span>
                      {n.body && <span className="mt-0.5 block text-xs leading-relaxed text-faint">{n.body}</span>}
                      <span className="mt-1 block text-2xs text-faint">{ago(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-focus" aria-label="Unread" />}
                  </button>
                </PopoverClose>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={<Bell />} title="Nothing yet" className="py-10">
            Published posts, failures and reminders show up here.
          </Empty>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Results that arrive while the app is open also appear as a toast. */
function useLiveToasts(items: NotificationDto[] | undefined) {
  const seen = useRef<Set<string> | null>(null);
  const openPost = useOpenPost();
  useEffect(() => {
    if (!items) return;
    if (seen.current)
      for (const n of items) {
        if (seen.current.has(n.id) || n.readAt || !['post_published', 'post_failed', 'manual_reminder', 'account_reauth', 'post_hit', 'milestone'].includes(n.type)) continue;
        const show = ['post_published', 'milestone', 'post_hit'].includes(n.type) ? toast.success : n.type === 'post_failed' ? toast.error : toast;
        show(n.title, {
          id: n.type === 'account_reauth' ? `account-${n.accountId}` : n.id,
          description: n.body,
          ...(n.targetId && n.postId ? { action: { label: 'View', onClick: () => openPost(n.targetId) } } : {}),
        });
      }
    seen.current = new Set(items.map((n) => n.id));
  }, [items, openPost]);
}
