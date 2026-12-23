import type { PostDto, TargetDto } from '@scc/shared';
import { moveToDate, PLATFORM_NAME, zonedToUtcIso } from '@scc/shared';
import { Ban, CalendarClock, CircleCheck, Copy, CopyPlus, Ellipsis, ExternalLink, Eye, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { create } from 'zustand';
import { Button } from '@/components/ui/button.tsx';
import { Field, Input } from '@/components/ui/fields.tsx';
import { Confirm, Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/overlays.tsx';
import { api } from '@/lib/api.ts';
import { useDates } from '@/lib/format.ts';
import { useAction } from '@/lib/queries.ts';
import { useOpenPost } from './sheet-link.ts';
import { can } from './status.tsx';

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
    success: (t) => (t.status === 'draft' ? `Draft moved to ${dates.full(t.scheduledAt!)}.` : `Scheduled for ${dates.full(t.scheduledAt!)}.`),
  });
};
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
  const navigate = useNavigate();
  const retry = useRetry();
  const duplicate = useDuplicate();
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
          <MenuItem onSelect={() => void navigate(`/compose/${target.postId}?account=${target.accountId}`)}>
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
        {target.publishedUrl && (
          <MenuItem asChild>
            <a href={target.publishedUrl} target="_blank" rel="noreferrer">
              <ExternalLink /> Open on {PLATFORM_NAME[target.platform]}
            </a>
          </MenuItem>
        )}
        <MenuItem disabled={!target.caption} onSelect={() => void copyText(target.caption, 'Caption')}>
          <Copy /> Copy caption
        </MenuItem>
        <MenuItem onSelect={() => duplicate.mutate(target.postId)}>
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
  const remove = useAction((t: TargetDto) => api.del<{ note: string | null }>(`/targets/${t.id}`), { success: (r) => r.note ?? 'Post deleted.' });
  const publish = useAction((t: TargetDto) => api.post<TargetDto>(`/targets/${t.id}/publish-now`), { success: 'Publishing now. You can leave this page.' });
  if (!target) return null;
  const name = <b className="font-medium text-text">“{target.title}”</b>;
  const onOpenChange = (open: boolean) => !open && close();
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
        title={`Delete this post from ${target.accountLabel}?`}
        body={
          <>
            {name} and its text are removed for this account. The file stays in your media library. This cannot be undone.
            {uploaded && ' The video is already on YouTube as Private and stays there until you delete it in YouTube Studio.'}
          </>
        }
        action="Delete"
        danger
        onConfirm={() => remove.mutateAsync(target).then(() => view(null))}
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
  const mark = useAction((v: { id: string; url: string }) => api.post<TargetDto>(`/targets/${v.id}/mark-posted`, { url: v.url }), { success: 'Marked as posted.' });
  const name = PLATFORM_NAME[target.platform];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Mark as posted"
      description={`Post it on ${target.accountLabel}, then paste the link so this post points to the real thing.`}
      footer={
        <Button variant="primary" type="submit" form="mark-posted" loading={mark.isPending} disabled={!url.trim()}>
          Mark as posted
        </Button>
      }
    >
      <form
        id="mark-posted"
        onSubmit={(e) => {
          e.preventDefault();
          mark.mutate({ id: target.id, url: url.trim() }, { onSuccess: () => onOpenChange(false) });
        }}
      >
        <Field label={`${name} link`} error={mark.error?.message}>
          {(ids) => <Input {...ids} type="url" inputMode="url" autoComplete="off" placeholder={target.platform === 'youtube' ? 'https://www.youtube.com/watch?v=…' : 'https://www.instagram.com/reel/…'} value={url} onChange={(e) => setUrl(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}
