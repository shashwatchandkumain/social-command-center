import type { AccountDto, MediaDto, UserSettings } from '@scc/shared';
import { parseHashtags } from '@scc/shared';
import { ArrowDown, ArrowUp, CalendarRange, Images, Trash2, Upload as UploadIcon } from 'lucide-react';
import { DateTime } from 'luxon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { AccountAvatar } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/fields.tsx';
import { Card, CardHeader, LoadError, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Confirm } from '@/components/ui/overlays.tsx';
import { UploadBar, uploadLine } from '@/components/upload-tray.tsx';
import { MediaPicker } from '@/features/compose/media-picker.tsx';
import { emptyDraft, issuesFor, toTargets, type Studio } from '@/features/compose/state.ts';
import { TagInput } from '@/features/compose/tag-input.tsx';
import { defaultWhen } from '@/features/plan/state.ts';
import { Picture } from '@/features/posts/thumb.tsx';
import { api, ApiError, messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { plural, useDates } from '@/lib/format.ts';
import { refreshSchedule, useAccounts, useMe, useSystem } from '@/lib/queries.ts';
import { fileProblem, removeUpload, startUpload, useUploads } from '@/lib/uploads.ts';

interface Item {
  key: string;
  uploadId: string | null;
  media: MediaDto | null;
  title: string;
  caption: string;
  date: string;
  time: string;
}
const MAX = 50;
/** "night_walk-mumbai (1).mp4" → "night walk mumbai" */
const titleFrom = (name: string) => name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').replace(/\s*\(\d+\)\s*$/, '').replace(/[<>]/g, '').trim().slice(0, 100);

export default function BulkPage() {
  const { data: me } = useMe();
  const { data: accounts, error, refetch } = useAccounts();
  if (error && !accounts) return <LoadError error={error} retry={() => void refetch()} />;
  if (!me || !accounts) return <Skeleton className="h-[60dvh] w-full rounded-xl" />;
  return <Bulk settings={me.settings} accounts={accounts} />;
}

function Bulk({ settings, accounts }: { settings: UserSettings; accounts: AccountDto[] }) {
  const dates = useDates();
  const navigate = useNavigate();
  const { data: system } = useSystem();
  const uploads = useUploads((s) => s.uploads);
  const [selected, setSelected] = useState<string[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [words, setWords] = useState<string[]>([]);
  const [start, setStart] = useState(() => defaultWhen(settings));
  const [every, setEvery] = useState('1');
  const [library, setLibrary] = useState(false);
  const [strict, setStrict] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const token = useRef(crypto.randomUUID());
  const leaving = useRef(false);

  const slot = (i: number): { date: string; time: string } => {
    const at = DateTime.fromISO(`${start.date}T${start.time}`);
    const next = every === 'weekdays' ? weekday(at, i) : at.plus(every.endsWith('h') ? { hours: Number(every.slice(0, -1)) * i } : { days: Number(every) * i });
    return { date: next.toFormat('yyyy-MM-dd'), time: next.toFormat('HH:mm') };
  };
  const patch = (key: string, p: Partial<Item>) => setItems((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const add = (fresh: Array<Pick<Item, 'uploadId' | 'media'> & { name: string }>) =>
    setItems((list) => [...list, ...fresh.slice(0, MAX - list.length).map((f, i) => ({ key: crypto.randomUUID(), uploadId: f.uploadId, media: f.media, title: titleFrom(f.name), caption: '', ...slot(list.length + i) }))]);
  const spread = () => setItems((list) => list.map((x, i) => ({ ...x, ...slot(i) })));

  const take = (files: FileList | null) => {
    const good = [...(files ?? [])].filter((f) => {
      const problem = fileProblem(f, 'any', system?.storage.maxUploadBytes);
      if (problem) toast.error(problem);
      return !problem;
    });
    if (items.length + good.length > MAX) toast.info(`Up to ${MAX} posts at once. The rest were left out.`);
    add(good.slice(0, MAX - items.length).map((f) => ({ uploadId: startUpload(f).id, media: null, name: f.name })));
  };
  useEffect(() => {
    // A finished upload hands its file over to the row that started it.
    setItems((list) => {
      let changed = false;
      const next = list.map((x) => {
        const asset = x.uploadId ? uploads.find((u) => u.id === x.uploadId)?.asset : null;
        if (!asset || asset === x.media) return x;
        changed = true;
        return { ...x, media: asset };
      });
      return changed ? next : list;
    });
  }, [uploads]);

  const chosen = accounts.filter((a) => selected.includes(a.id));
  const studioFor = useCallback(
    (x: Item): Studio => ({
      media: x.media,
      selected,
      when: { date: x.date, time: x.time },
      action: 'schedule',
      drafts: Object.fromEntries(accounts.map((a) => [a.id, { ...emptyDraft(settings, a, x.media), title: x.title, caption: x.caption, tags: words, hashtags: words.map((w) => w.replace(/[^\p{L}\p{M}\p{N}_]/gu, '')).filter(Boolean) }])),
    }),
    [accounts, selected, settings, words],
  );
  const problems = useMemo(
    () =>
      new Map(
        items.map((x) => {
          const studio = studioFor(x);
          return [x.key, [...new Set(chosen.flatMap((a) => issuesFor(studio, a, dates.timezone).filter((i) => i.severity === 'error').map((i) => (i.field === 'time' ? i.message : `${a.label}: ${i.message}`))))]] as const;
        }),
      ),
    [items, chosen, studioFor, dates.timezone],
  );
  const pending = items.some((x) => x.media?.status !== 'ready');
  const dirty = items.length > 0;
  const blocker = useBlocker(useCallback(({ currentLocation, nextLocation }) => !leaving.current && dirty && currentLocation.pathname !== nextLocation.pathname, [dirty]));

  const review = () => {
    setStrict(true);
    if (!chosen.length) return void toast.error('Choose at least one account.');
    const bad = items.findIndex((x) => problems.get(x.key)!.length > 0);
    if (bad >= 0) {
      document.getElementById(`bulk-${items[bad]!.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return void toast.error(`Post ${bad + 1}: ${problems.get(items[bad]!.key)![0]}`);
    }
    setConfirm(true);
  };
  const submit = async () => {
    try {
      const { created } = await api.post<{ created: number }>('/posts/bulk', {
        clientToken: token.current,
        items: items.map((x) => ({ title: x.title, mediaAssetId: x.media!.id, targets: toTargets(studioFor(x), accounts, dates.timezone) })),
      });
      leaving.current = true;
      void refreshSchedule();
      toast.success(`${plural(created, 'post')} scheduled on ${plural(chosen.length, 'account')}.`);
      await navigate('/');
    } catch (err) {
      const index = err instanceof ApiError ? (err.details as { index?: number } | undefined)?.index : undefined;
      if (index !== undefined) document.getElementById(`bulk-${items[index]!.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setConfirm(false);
      toast.error(messageOf(err));
      throw err;
    }
  };
  const swap = (i: number, j: number) =>
    setItems((list) => {
      // The posts trade places, the times stay.
      const [a, b] = [list[i]!, list[j]!];
      return list.map((x, k) => (k === i ? { ...b, date: a.date, time: a.time } : k === j ? { ...a, date: b.date, time: b.time } : x));
    });

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        take(e.dataTransfer.files);
      }}
    >
      <PageHeader title="Bulk schedule" sub={`Add many files, choose accounts once, and spread them over the days ahead. Times in ${dates.zone}.`} />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <div className="space-y-4 xl:sticky xl:top-[76px]">
          <Card>
            <CardHeader title="Accounts" />
            <ul className="px-2 pb-2">
              {accounts.map((a) => (
                <li key={a.id}>
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-hover">
                    <AccountAvatar account={a} size={28} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">
                      {a.label}
                      {a.status !== 'connected' && <span className="block text-xs text-faint">{a.status === 'disconnected' ? 'Reminder only' : 'Needs reconnecting'}</span>}
                    </span>
                    <Checkbox aria-label={a.label} checked={selected.includes(a.id)} onCheckedChange={(on) => setSelected((s) => (on ? [...s, a.id] : s.filter((x) => x !== a.id)))} />
                  </label>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Spread over time" />
            <div className="space-y-3 px-4 pb-4">
              <div className="grid grid-cols-2 gap-2">
                <Field label="First post">{(ids) => <Input {...ids} type="date" min={dates.today()} value={start.date} onChange={(e) => e.target.value && setStart({ ...start, date: e.target.value })} />}</Field>
                <Field label="Time">{(ids) => <Input {...ids} type="time" value={start.time} onChange={(e) => e.target.value && setStart({ ...start, time: e.target.value })} />}</Field>
              </div>
              <Field label="Then one post every">
                {(ids) => (
                  <Select
                    {...ids}
                    value={every}
                    onChange={setEvery}
                    options={[
                      { value: '4h', label: '4 hours' },
                      { value: '8h', label: '8 hours' },
                      { value: '12h', label: '12 hours' },
                      { value: '1', label: 'Day' },
                      { value: 'weekdays', label: 'Weekday (Mon to Fri)' },
                      { value: '2', label: '2 days' },
                      { value: '3', label: '3 days' },
                      { value: '7', label: 'Week' },
                    ]}
                  />
                )}
              </Field>
              <Button className="w-full" disabled={!items.length} onClick={spread}>
                <CalendarRange /> Apply to {plural(items.length, 'post')}
              </Button>
            </div>
          </Card>
          <Card>
            <CardHeader title="Tags for every post" hint="Tags on YouTube, hashtags on Instagram" />
            <div className="px-4 pb-4">
              <TagInput value={words} onChange={setWords} parse={parseHashtags} splitOnSpace placeholder="Add tags" />
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-3">
          <Card className="flex flex-wrap items-center gap-2 border-dashed p-4">
            <p className="mr-auto text-[13px] text-muted">{items.length ? `${plural(items.length, 'post')} of up to ${MAX}` : 'Drop videos or images here to begin.'}</p>
            <Button size="sm" onClick={() => setLibrary(true)} disabled={items.length >= MAX}>
              <Images /> From library
            </Button>
            <Button size="sm" variant="primary" onClick={() => input.current?.click()} disabled={items.length >= MAX || (system && !system.storage.configured)}>
              <UploadIcon /> Choose files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,video/mpeg,image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label="Upload files"
              onChange={(e) => {
                take(e.target.files);
                e.target.value = '';
              }}
            />
          </Card>
          <ol className="space-y-3">
            {items.map((x, i) => {
              const upload = uploads.find((u) => u.id === x.uploadId);
              const uploading = upload && upload.status !== 'done';
              const errors = strict ? problems.get(x.key)! : [];
              return (
                <li key={x.key} id={`bulk-${x.key}`} className={cn('rounded-xl bg-surface p-3', errors.length > 0 && 'shadow-[inset_0_0_0_1.5px_var(--bad)]')}>
                  <div className="flex gap-3">
                    <div className="w-24 shrink-0 sm:w-32">
                      <div className="aspect-video overflow-hidden rounded-lg border bg-raised">
                        <Picture url={x.media?.posterUrl ?? upload?.previewUrl ?? null} kind={x.media?.kind ?? 'video'} className="object-contain" />
                      </div>
                      {uploading && (
                        <>
                          <UploadBar upload={upload} className="mt-2" />
                          <p className={cn('mt-1 text-2xs', upload.status === 'failed' ? 'text-bad' : 'text-faint')}>{uploadLine(upload)}</p>
                        </>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Input aria-label={`Title of post ${i + 1}`} placeholder="Title (YouTube)" value={x.title} onChange={(e) => patch(x.key, { title: e.target.value })} />
                      <Textarea aria-label={`Caption of post ${i + 1}`} placeholder="Description and caption" className="min-h-16" value={x.caption} onChange={(e) => patch(x.key, { caption: e.target.value })} />
                      <div className="flex flex-wrap items-center gap-2">
                        <Input aria-label={`Date of post ${i + 1}`} type="date" min={dates.today()} className="h-8 w-[142px]" value={x.date} onChange={(e) => patch(x.key, { date: e.target.value })} />
                        <Input aria-label={`Time of post ${i + 1}`} type="time" className="h-8 w-[118px]" value={x.time} onChange={(e) => patch(x.key, { time: e.target.value })} />
                        <span className="text-xs text-faint">{x.date && DateTime.fromISO(x.date).toFormat('cccc')}</span>
                        <span className="ml-auto flex">
                          <Button variant="ghost" size="iconSm" aria-label="Move earlier" disabled={i === 0} onClick={() => swap(i, i - 1)}>
                            <ArrowUp />
                          </Button>
                          <Button variant="ghost" size="iconSm" aria-label="Move later" disabled={i === items.length - 1} onClick={() => swap(i, i + 1)}>
                            <ArrowDown />
                          </Button>
                          <Button
                            variant="ghost"
                            size="iconSm"
                            aria-label={`Remove post ${i + 1}`}
                            onClick={() => {
                              if (uploading) removeUpload(upload.id);
                              setItems((l) => l.filter((y) => y.key !== x.key));
                            }}
                          >
                            <Trash2 />
                          </Button>
                        </span>
                      </div>
                      {errors.map((e) => (
                        <p key={e} className="text-xs text-bad">
                          {e}
                        </p>
                      ))}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      {items.length > 0 && (
        <div className="sticky bottom-0 z-20 -mx-4 mt-6 flex items-center justify-end gap-3 border-t bg-bg/95 px-4 py-3 backdrop-blur-md max-lg:bottom-[calc(62px+env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
          <p className="mr-auto text-[13px] text-muted max-sm:hidden">
            {plural(items.length, 'post')} on {plural(chosen.length, 'account')}
          </p>
          <Button variant="primary" disabled={pending} onClick={review} className="max-sm:flex-1">
            {pending ? 'Waiting for uploads…' : `Schedule ${plural(items.length, 'post')}`}
          </Button>
        </div>
      )}
      <MediaPicker open={library} onOpenChange={setLibrary} onPick={(m) => add([{ uploadId: null, media: m, name: m.fileName }])} />
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={`Schedule ${plural(items.length, 'post')}?`}
        body={
          items.length > 0 && (
            <>
              They go out on {chosen.map((a) => a.label).join(', ')} between {DateTime.fromISO([...items].map((x) => x.date).sort()[0]!).toFormat('d LLL')} and {DateTime.fromISO([...items].map((x) => x.date).sort().at(-1)!).toFormat('d LLL yyyy')}. You can still edit each one afterwards.
            </>
          )
        }
        action="Schedule all"
        onConfirm={submit}
      />
      <Confirm open={blocker.state === 'blocked'} onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()} title="Leave without scheduling?" body="The titles and times on this page are not saved. Uploaded files stay in your media library." action="Leave" danger onConfirm={() => blocker.proceed?.()} />
    </div>
  );
}

function weekday(start: DateTime, n: number): DateTime {
  let at = start;
  while (at.weekday > 5) at = at.plus({ days: 1 });
  for (let i = 0; i < n; i++) do at = at.plus({ days: 1 });
  while (at.weekday > 5);
  return at;
}
