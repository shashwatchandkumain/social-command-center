import type { MarkPosted, PostDto, TargetDto } from '@scc/shared';
import { moveToDate, PLATFORM_NAME, youtubeStudioUrl, zonedToUtcIso } from '@scc/shared';
import { Ban, CalendarClock, ChartColumn, CircleCheck, Copy, CopyPlus, Ellipsis, ExternalLink, Eye, Link2, Pencil, RotateCcw, Send, Trash2, Undo2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { create } from 'zustand';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input } from '@/components/ui/fields.tsx';
import { Confirm, Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { api } from '@/lib/api.ts';
import { useEditPost, usePlan } from '@/features/plan/open.tsx';
import { cn } from '@/lib/cn.ts';
import { useDates } from '@/lib/format.ts';
import { queryClient, useAction, useTargets } from '@/lib/queries.ts';
import { useOpenPost } from './sheet-link.ts';
import { can } from './status.tsx';
import { PostThumb } from './thumb.tsx';

type Kind = 'reschedule' | 'cancel' | 'delete' | 'publish' | 'posted';
interface DialogState {
  kind: Kind | null;
  target: TargetDto | null;
  open: (kind: Kind, target: TargetDto) => void;
  close: () => void;
}
/** One set of dialogs for the whole app, opened from any row, card, calendar entry or panel. */
export const usePostDialog = create<DialogState>((set) => ({
  kind: null,
  target: null,
  open: (kind, target) => set({ kind, target }),
  close: () => set({ kind: null }),
}));

export const useRetry = () => useAction((t: TargetDto) => api.post<TargetDto>(`/targets/${t.id}/retry`), { success: 'Trying again now.' });
export const useReopen = () => useAction((t: TargetDto) => api.post<TargetDto>(`/targets/${t.id}/reopen`), { success: 'Back on the calendar as planned.' });
/** Ticks a plan off. One tap is enough, so it offers a way back. */
export function useMarkPosted() {
  const reopen = useReopen();
  return useAction(({ target, ...body }: { target: TargetDto } & MarkPosted) => api.post<TargetDto>(`/targets/${target.id}/mark-posted`, body), {
    expected: ({ target: t }) => ({ id: t.id, change: { status: 'published', publishedVia: 'manual', awaitingManualPost: false, publishedAt: t.publishedAt ?? (t.scheduledAt && Date.parse(t.scheduledAt) < Date.now() ? t.scheduledAt : new Date().toISOString()) } }),
    onSuccess: (_, { target }) => void toast.success('Marked as posted.', target.publishMethod === 'manual' && target.status === 'scheduled' ? { action: { label: 'Undo', onClick: () => reopen.mutate(target) } } : {}),
  });
}
export function useDuplicate() {
  const navigate = useNavigate();
  return useAction((postId: string) => api.post<PostDto>(`/posts/${postId}/duplicate`), {
    success: 'Copied to a new draft.',
    onSuccess: (post) => void navigate(`/compose/${post.id}`),
  });
}
export const useReschedule = () => {
  const dates = useDates();
  return useAction(({ id, at }: { id: string; at: string }) => api.post<TargetDto>(`/targets/${id}/reschedule`, { scheduledAt: at }), {
    expected: ({ id, at }) => ({ id, change: { scheduledAt: at, awaitingManualPost: false } }),
    success: (t) => (t.status === 'draft' ? `Draft moved to ${dates.full(t.scheduledAt!)}.` : `Set for ${dates.full(t.scheduledAt!)}.`),
  });
};
/** Only for videos whose YouTube id is known. */
export const studioUrl = (t: TargetDto) => (t.platform === 'youtube' && t.platformPostId ? youtubeStudioUrl(t.platformPostId, t.status === 'published') : null);

export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it instead.');
  }
}

export function PostMenu({ target, showView = true, className }: { target: TargetDto; showView?: boolean; className?: string }) {
  const open = usePostDialog((s) => s.open);
  const view = useOpenPost();
  const edit = useEditPost();
  const plan = usePlan((s) => s.open);
  const retry = useRetry();
  const reopen = useReopen();
  const duplicate = useDuplicate();
  const studio = studioUrl(target);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" size="iconSm" aria-label={`Actions for ${target.title}`} className={className} onClick={(e) => e.stopPropagation()}>
          <Ellipsis />
        </Button>
      </MenuTrigger>
      <MenuContent onClick={(e) => e.stopPropagation()}>
        {showView && (
          <MenuItem onSelect={() => view(target.id)}>
            <Eye /> View details
          </MenuItem>
        )}
        {can.edit(target) && (
          <MenuItem onSelect={() => edit(target)}>
            <Pencil /> Edit
          </MenuItem>
        )}
        {can.retry(target) && (
          <MenuItem onSelect={() => retry.mutate(target)}>
            <RotateCcw /> Retry now
          </MenuItem>
        )}
        {can.reschedule(target) && (
          <MenuItem onSelect={() => open('reschedule', target)}>
            <CalendarClock /> {target.scheduledAt ? 'Reschedule' : 'Set a time'}
          </MenuItem>
        )}
        {can.publishNow(target) && (
          <MenuItem onSelect={() => open('publish', target)}>
            <Send /> Publish now
          </MenuItem>
        )}
        {can.markPosted(target) && (
          <MenuItem onSelect={() => open('posted', target)}>
            <CircleCheck /> Mark as posted
          </MenuItem>
        )}
        {can.addLink(target) && (
          <MenuItem onSelect={() => open('posted', target)}>
            <Link2 /> Add its link
          </MenuItem>
        )}
        {can.reopen(target) && (
          <MenuItem onSelect={() => reopen.mutate(target)}>
            <Undo2 /> {target.platformPostId ? 'Not this post, separate' : 'Not posted, put back'}
          </MenuItem>
        )}
        {target.publishedUrl && (
          <MenuItem asChild>
            <a href={target.publishedUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open on {PLATFORM_NAME[target.platform]}
            </a>
          </MenuItem>
        )}
        {studio && (
          <MenuItem asChild>
            <a href={studio} target="_blank" rel="noreferrer">
              <ChartColumn /> Open in YouTube Studio
            </a>
          </MenuItem>
        )}
        <MenuItem disabled={!target.caption} onSelect={() => void copyText(target.caption, 'Caption')}>
          <Copy /> Copy caption
        </MenuItem>
        <MenuItem onSelect={() => (target.publishMethod === 'manual' ? plan({ title: target.title, notes: target.caption, accounts: [target.accountId] }) : duplicate.mutate(target.postId))}>
          <CopyPlus /> Duplicate
        </MenuItem>
        {(can.cancel(target) || can.delete(target)) && <MenuSeparator />}
        {can.cancel(target) && (
          <MenuItem onSelect={() => open('cancel', target)}>
            <Ban /> Cancel post
          </MenuItem>
        )}
        {can.delete(target) && (
          <MenuItem danger onSelect={() => open('delete', target)}>
            <Trash2 /> Delete
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}

export function PostDialogs() {
  const { kind, target, close } = usePostDialog();
  const view = useOpenPost();
  const cancel = useAction((t: TargetDto) => api.post<{ note: string | null }>(`/targets/${t.id}/cancel`), { success: (r) => r.note ?? 'Post cancelled.' });
  const remove = useAction((t: TargetDto) => api.del<{ note: string | null }>(`/targets/${t.id}`), {
    expected: (t) => ({ id: t.id, change: null }),
    success: (r) => r.note ?? 'Post deleted.',
    onSuccess: (_, t) => {
      view(null);
      for (const key of ['target', 'logs']) queryClient.removeQueries({ queryKey: [key, t.id] });
    },
  });
  const publish = useAction((t: TargetDto) => api.post<TargetDto>(`/targets/${t.id}/publish-now`), { success: 'Publishing now. You can leave this page.' });
  if (!target) return null;
  const name = <b className="font-medium text-text">“{target.title}”</b>;
  const onOpenChange = (open: boolean) => !open && close();
  const planned = target.publishMethod === 'manual';
  const uploaded = target.handedOff && target.platform === 'youtube';
  return (
    <>
      <RescheduleDialog key={`${target.id}:${kind}`} target={target} open={kind === 'reschedule'} onOpenChange={onOpenChange} />
      <MarkPostedDialog key={`${target.id}:${kind}:posted`} target={target} open={kind === 'posted'} onOpenChange={onOpenChange} />
      <Confirm
        open={kind === 'publish'}
        onOpenChange={onOpenChange}
        title={`Publish to ${target.accountLabel} now?`}
        body={<>{name} goes to {PLATFORM_NAME[target.platform]} right away instead of its planned time. Other accounts keep their own times.</>}
        action="Publish now"
        onConfirm={() => publish.mutateAsync(target)}
      />
      <Confirm
        open={kind === 'cancel'}
        onOpenChange={onOpenChange}
        title={`Cancel this post on ${target.accountLabel}?`}
        body={
          <>
            {name} will not be published. The text and file stay here, so you can schedule it again.
            {uploaded && ' The video is already on YouTube as Private and stays there until you delete it in YouTube Studio.'}
          </>
        }
        action="Cancel post"
        danger
        onConfirm={() => cancel.mutateAsync(target)}
      />
      <Confirm
        open={kind === 'delete'}
        onOpenChange={onOpenChange}
        title={planned ? `Take this off ${target.accountLabel}’s calendar?` : `Delete this post from ${target.accountLabel}?`}
        body={
          <>
            {name} and its text are removed for this account.{target.mediaAssetId && ' The file stays in your media library.'} This cannot be undone.
            {uploaded && ' The video is already on YouTube as Private and stays there until you delete it in YouTube Studio.'}
          </>
        }
        action="Delete"
        danger
        // It is off the list right away. If the server refuses, it comes back with the reason.
        onConfirm={() => remove.mutate(target)}
      />
    </>
  );
}

function RescheduleDialog({ target, open, onOpenChange }: { target: TargetDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const dates = useDates();
  const reschedule = useReschedule();
  const start = target.scheduledAt && Date.parse(target.scheduledAt) > Date.now() ? target.scheduledAt : new Date(Date.now() + 3_600_000).toISOString();
  const [when, setWhen] = useState(() => dates.parts(start));
  const at = when.date && when.time ? zonedToUtcIso(when.date, when.time, dates.timezone) : null;
  const past = at !== null && Date.parse(at) < Date.now();
  const shift = (days: number) => {
    const base = at ?? start;
    const day = DateTime.fromISO(base, { zone: dates.timezone }).plus({ days }).toFormat('yyyy-MM-dd');
    setWhen(dates.parts(moveToDate(base, day, dates.timezone)!));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={target.scheduledAt ? 'Reschedule' : 'Set a time'}
      description={`${target.title} on ${target.accountLabel}`}
      className="sm:w-[min(420px,calc(100vw-32px))]"
      footer={
        <Button
          variant="primary"
          disabled={!at || past}
          loading={reschedule.isPending}
          onClick={() => at && reschedule.mutate({ id: target.id, at }, { onSuccess: () => onOpenChange(false) })}
        >
          {target.status === 'draft' ? 'Save time' : 'Reschedule'}
        </Button>
      }
    >
      <DateTimeFields value={when} onChange={setWhen} error={past ? 'That time has already passed.' : undefined} />
      <div className="mt-3 flex flex-wrap gap-1.5">
        {([['+1 day', 1], ['+2 days', 2], ['+1 week', 7]] as const).map(([label, days]) => (
          <Button key={label} size="xs" onClick={() => shift(days)}>
            {label}
          </Button>
        ))}
      </div>
      {at && !past && <p className="mt-4 text-[13px] text-muted">{dates.full(at)} {dates.zone}</p>}
    </Dialog>
  );
}

export function DateTimeFields(props: { value: { date: string; time: string }; onChange: (v: { date: string; time: string }) => void; error?: string; compact?: boolean }) {
  const dates = useDates();
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date">{(ids) => <Input {...ids} type="date" min={dates.today()} value={props.value.date} onChange={(e) => props.onChange({ ...props.value, date: e.target.value })} />}</Field>
        <Field label="Time" aside={dates.zone}>
          {(ids) => <Input {...ids} type="time" value={props.value.time} onChange={(e) => props.onChange({ ...props.value, time: e.target.value })} />}
        </Field>
      </div>
      {props.error && (
        <p role="alert" className="mt-1.5 text-xs text-bad">
          {props.error}
        </p>
      )}
    </div>
  );
}

function MarkPostedDialog({ target, open, onOpenChange }: { target: TargetDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [url, setUrl] = useState('');
  const [matchId, setMatchId] = useState<string | null>(null);
  const dates = useDates();
  const mark = useMarkPosted();
  const linking = target.status === 'published';
  const { data } = useTargets({ accountId: [target.accountId], status: ['published'], sort: 'published_desc', limit: 20 }, open);
  // Only posts found on the account that no plan has claimed yet.
  const found = (data?.items ?? []).filter((t) => t.accountId === target.accountId && t.source === 'imported').slice(0, 4);
  const answer = matchId ? { matchId } : url.trim() ? { url: url.trim() } : {};
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={linking ? 'Which post was it?' : 'Mark as posted'}
      description={`${target.title} on ${target.accountLabel}`}
      footer={
        <Button variant="primary" type="submit" form="mark-posted" loading={mark.isPending} disabled={linking && !matchId && !url.trim()}>
          {linking ? 'Save' : 'Mark as posted'}
        </Button>
      }
    >
      <form
        id="mark-posted"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          mark.mutate({ target, ...answer }, { onSuccess: () => onOpenChange(false) });
        }}
      >
        {found.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium">Choose the real post to see its numbers here</legend>
            <ul className="overflow-hidden rounded-lg bg-fill">
              {found.map((t) => (
                <li key={t.id}>
                  <button type="button" role="radio" aria-checked={matchId === t.id} onClick={() => setMatchId(matchId === t.id ? null : t.id)} className={cn('flex w-full items-center gap-3 px-3 py-2 text-left', matchId === t.id ? 'bg-fill-strong' : 'hover:bg-hover')}>
                    <PostThumb target={t} className="h-12 w-[27px]" showPlatform={false} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{t.title}</span>
                      <span className="block text-xs text-faint">
                        {dates.day(t.publishedAt!)}, {dates.time(t.publishedAt!)}
                      </span>
                    </span>
                    {matchId === t.id && <CircleCheck className="size-4 shrink-0 text-good" />}
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {!matchId && (
          <Field label={found.length ? 'Or paste its link' : 'Link'} aside={linking ? undefined : 'Optional'} error={mark.error?.message}>
            {(ids) => <Input {...ids} type="url" inputMode="url" autoComplete="off" placeholder={target.platform === 'youtube' ? 'https://www.youtube.com/watch?v=…' : 'https://www.instagram.com/reel/…'} value={url} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
        )}
      </form>
    </Dialog>
  );
}
