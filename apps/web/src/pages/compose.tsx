import type { AccountDto, MediaDto, PostDto, TargetDto } from '@scc/shared';
import { PLATFORM_NAME } from '@scc/shared';
import { CalendarClock, Check, Clock, FileText, Lock, Send, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { AccountAvatar, ConnectionStatus } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Checkbox, Segmented } from '@/components/ui/fields.tsx';
import { LoadError, Notice, PageHeader, Skeleton } from '@/components/ui/misc.tsx';
import { Dialog } from '@/components/ui/overlays.tsx';
import { AccountEditor } from '@/features/compose/account-editor.tsx';
import { MediaStep } from '@/features/compose/media-step.tsx';
import { Preview } from '@/features/compose/preview.tsx';
import { fingerprint, issuesFor, lockedTargets, newStudio, studioFrom, timeFor, toTargets, type AccountDraft, type Action, type Studio } from '@/features/compose/state.ts';
import { DateTimeFields } from '@/features/posts/actions.tsx';
import { StatusBadge } from '@/features/posts/status.tsx';
import { api, ApiError, messageOf } from '@/lib/api.ts';
import { cn } from '@/lib/cn.ts';
import { plural, useDates } from '@/lib/format.ts';
import { refreshSchedule, useAccounts, useMe, usePost } from '@/lib/queries.ts';
import { startUpload, useUploads } from '@/lib/uploads.ts';

export default function ComposePage() {
  const { postId } = useParams();
  const [params] = useSearchParams();
  const { data: me } = useMe();
  const { data: accounts, error: accountsError } = useAccounts();
  const { data: post, error: postError, refetch } = usePost(postId ?? null);
  const mediaId = params.get('media');
  const [media, setMedia] = useState<MediaDto | null | undefined>(mediaId ? undefined : null);
  useEffect(() => {
    if (mediaId) api.get<MediaDto>(`/media/${mediaId}`).then(setMedia, () => (toast.error('That file is no longer in your library.'), setMedia(null)));
  }, [mediaId]);

  const error = postError ?? accountsError;
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!me || !accounts || (postId && !post) || media === undefined)
    return (
      <div className="space-y-4" role="status" aria-label="Loading">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-44 w-full max-w-3xl" />
        <Skeleton className="h-80 w-full max-w-3xl" />
      </div>
    );
  const initial = post ? studioFrom(post, me.settings, accounts) : newStudio(me.settings, accounts, params, media);
  return <StudioForm key={post?.id ?? 'new'} initial={initial} post={post ?? null} accounts={accounts} startOn={params.get('account')} />;
}

function StudioForm({ initial, post, accounts, startOn }: { initial: Studio; post: PostDto | null; accounts: AccountDto[]; startOn: string | null }) {
  const dates = useDates();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const [studio, setStudio] = useState(initial);
  const [saved] = useState(() => fingerprint(initial));
  const [tab, setTab] = useState(startOn && initial.selected.includes(startOn) ? startOn : (initial.selected[0] ?? null));
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [strict, setStrict] = useState(false);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const token = useRef(crypto.randomUUID());
  const leaving = useRef(false);
  const upload = useUploads((s) => s.uploads.find((u) => u.id === uploadId));

  const patch = useCallback((p: Partial<Studio>) => setStudio((s) => ({ ...s, ...p })), []);
  const patchDraft = useCallback((id: string, p: Partial<AccountDraft>) => setStudio((s) => ({ ...s, drafts: { ...s.drafts, [id]: { ...s.drafts[id]!, ...p } } })), []);
  const setMedia = useCallback(
    (media: MediaDto | null) =>
      setStudio((s) => {
        const image = media && media.kind !== 'video';
        // A video cannot be an image post and the other way round, so the type follows the file.
        const drafts = Object.fromEntries(Object.entries(s.drafts).map(([id, d]) => [id, media && d.mediaType !== 'STORIES' ? { ...d, mediaType: image ? ('IMAGE' as const) : ('REELS' as const) } : d]));
        return { ...s, media, drafts };
      }),
    [],
  );

  // Size and length are known before the last byte arrives, so the checks can start early.
  const asset = upload?.asset ?? null;
  useEffect(() => {
    if (asset) setMedia(asset);
  }, [asset, setMedia]);

  const locked = post ? lockedTargets(post) : [];
  const available = accounts.filter((a) => !locked.some((t) => t.accountId === a.id));
  const chosen = available.filter((a) => studio.selected.includes(a.id));
  const active = chosen.find((a) => a.id === tab) ?? chosen[0] ?? null;
  const issues = useMemo(() => new Map(chosen.map((a) => [a.id, issuesFor(studio, a, dates.timezone)])), [studio, chosen, dates.timezone]);
  /** Missing pieces are only pointed out once someone tries to continue. Everything else shows at once. */
  const visible = (id: string) =>
    (issues.get(id) ?? []).filter((i) => strict || i.severity === 'warning' || !((i.field === 'media' && !studio.media) || (i.field === 'title' && !studio.drafts[id]!.title.trim())));
  const errorsOf = (id: string) => (issues.get(id) ?? []).filter((i) => i.severity === 'error');
  const blocked = chosen.some((a) => errorsOf(a.id).length > 0);
  const uploading = studio.media?.status === 'uploading' || Boolean(upload && upload.status !== 'done');
  const dirty = fingerprint(studio) !== saved || Boolean(upload && upload.status !== 'done');

  /** Saving this one as a draft would take it out of the queue, so that is never offered as a way of just saving. */
  const isScheduled = post?.targets.some((t) => t.status === 'scheduled') ?? false;
  const blocker = useBlocker(useCallback(({ currentLocation, nextLocation }) => !leaving.current && dirty && currentLocation.pathname !== nextLocation.pathname, [dirty]));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => !leaving.current && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function toggle(a: AccountDto) {
    const on = studio.selected.includes(a.id);
    patch({ selected: on ? studio.selected.filter((x) => x !== a.id) : [...studio.selected, a.id] });
    if (!on) setTab(a.id);
  }
  const textOf = (from: string, to: string): Partial<AccountDraft> => {
    const [d, target] = [studio.drafts[from]!, accounts.find((a) => a.id === to)!];
    const words = d.tags.length ? d.tags : d.hashtags;
    return target.platform === 'youtube'
      ? { title: d.title || d.caption.split('\n')[0]!.slice(0, 100), caption: d.caption, tags: words }
      : { caption: d.caption || d.title, hashtags: words.map((w) => w.replace(/[^\p{L}\p{M}\p{N}_]/gu, '')).filter(Boolean).slice(0, 30) };
  };

  function openReview() {
    setStrict(true);
    if (!chosen.length) return void toast.error('Choose at least one account.');
    const bad = chosen.find((a) => errorsOf(a.id).length);
    if (bad) {
      setTab(bad.id);
      const first = errorsOf(bad.id)[0]!;
      document.getElementById(first.field === 'media' && !studio.media ? 'step-media' : first.field === 'time' ? 'step-schedule' : 'step-content')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return void toast.error(`${bad.label}: ${first.message}`);
    }
    setReview(true);
  }

  async function submit(action: Action): Promise<boolean> {
    setBusy(action);
    const body = { action, title: '', mediaAssetId: studio.media?.id ?? null, targets: toTargets({ ...studio, action }, accounts, dates.timezone) };
    try {
      const result = post ? await api.put<PostDto>(`/posts/${post.id}`, body) : await api.post<PostDto>('/posts', { ...body, clientToken: token.current });
      leaving.current = true;
      void refreshSchedule();
      if (action === 'draft') toast.success('Draft saved.');
      else if (action === 'publish_now') toast.success(`Publishing to ${plural(chosen.length, 'account')}. You can close this page.`);
      else toast.success(`${plural(chosen.length, 'post')} scheduled.`, { description: 'The server publishes on time, even with your computer off.' });
      if (blocker.state === 'blocked') blocker.proceed();
      else if (action === 'draft') await navigate('/drafts');
      else await navigate(result.targets.length === 1 ? `/queue?post=${result.targets[0]!.id}` : '/queue');
      return true;
    } catch (err) {
      const targets = err instanceof ApiError ? (err.details as { targets?: Array<{ accountId: string }>; accountId?: string } | undefined) : undefined;
      const id = targets?.targets?.[0]?.accountId ?? targets?.accountId;
      if (id) setTab(id);
      setStrict(true);
      setReview(false);
      toast.error(messageOf(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const when = (id: string) => {
    if (studio.action === 'publish_now') return 'Right away';
    const at = timeFor(studio, id, dates.timezone);
    return at ? `${dates.day(at)}, ${dates.time(at)}` : 'No time chosen';
  };
  const finalLabel = studio.action === 'publish_now' ? 'Publish now' : post && post.targets.some((t) => t.status === 'scheduled') ? 'Update schedule' : 'Schedule';
  if (post?.source === 'imported') return <LoadError error={new Error('This post was made outside this app, so it can only be changed on the platform.')} />;

  return (
    <>
      <PageHeader title={post ? 'Edit post' : 'Create post'} sub="One file, separate text for every account." />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,760px)_minmax(280px,1fr)] xl:gap-10">
        <div className="min-w-0 space-y-8">
          <Step n={1} title="Media" id="step-media">
            {locked.length > 0 ? (
              <Notice tone="info" icon={<Lock />}>
                Part of this post is already on its platform with {studio.media?.fileName ?? 'this file'}, so the file cannot change. Duplicate the post to use another one.
              </Notice>
            ) : (
              <MediaStep
                media={studio.media}
                upload={upload}
                error={strict && !studio.media && !upload ? 'Choose a file to publish.' : undefined}
                onFile={(file) => {
                  setUploadId(startUpload(file).id);
                  patch({ media: null });
                }}
                onPick={(m) => {
                  setUploadId(null);
                  setMedia(m);
                }}
                onRemove={() => {
                  setUploadId(null);
                  setMedia(null);
                }}
              />
            )}
          </Step>

          <Step
            n={2}
            title="Accounts"
            id="step-accounts"
            aside={
              <>
                <Button variant="ghost" size="xs" disabled={chosen.length === available.length} onClick={() => patch({ selected: available.map((a) => a.id) })}>
                  Select all
                </Button>
                <Button variant="ghost" size="xs" disabled={!chosen.length} onClick={() => patch({ selected: [] })}>
                  Clear
                </Button>
              </>
            }
          >
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {available.map((a) => {
                const on = studio.selected.includes(a.id);
                return (
                  <li key={a.id}>
                    <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors hover:border-line-strong', on ? 'border-text/45 bg-raised' : 'bg-surface')}>
                      <AccountAvatar account={a} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{a.label}</span>
                        {a.status === 'connected' ? <span className="block truncate text-xs text-faint">{a.username ?? a.name}</span> : <ConnectionStatus status={a.status} />}
                      </span>
                      <Checkbox checked={on} onCheckedChange={() => toggle(a)} aria-label={`Post to ${a.label}`} />
                    </label>
                  </li>
                );
              })}
              {locked.map((t) => (
                <LockedAccount key={t.id} target={t} />
              ))}
            </ul>
          </Step>

          <Step n={3} title="Text and settings" id="step-content">
            {active ? (
              <div className="rounded-xl border bg-surface">
                <div role="tablist" aria-label="Account" className="no-scrollbar flex overflow-x-auto border-b">
                  {chosen.map((a) => {
                    const bad = visible(a.id).some((i) => i.severity === 'error');
                    return (
                      <button
                        key={a.id}
                        role="tab"
                        aria-selected={a.id === active.id}
                        onClick={() => setTab(a.id)}
                        className={cn('relative flex h-12 shrink-0 items-center gap-2.5 px-4 text-[13px] text-muted hover:text-text', a.id === active.id && 'font-medium text-text after:absolute after:inset-x-3 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-text')}
                      >
                        <AccountAvatar account={a} size={22} />
                        {a.label}
                        {bad && <TriangleAlert className="size-3.5 text-bad" aria-label="Needs changes" />}
                      </button>
                    );
                  })}
                </div>
                <div className="p-4 sm:p-5">
                  <AccountEditor
                    key={active.id}
                    account={active}
                    draft={studio.drafts[active.id]!}
                    media={studio.media}
                    issues={visible(active.id)}
                    others={chosen.filter((a) => a.id !== active.id)}
                    onChange={(p) => patchDraft(active.id, p)}
                    onCopyFrom={(id) => patchDraft(active.id, textOf(id, active.id))}
                    onApplyTo={(ids) => {
                      ids.forEach((id) => patchDraft(id, textOf(active.id, id)));
                      toast.success(`Text copied to ${plural(ids.length, 'account')}.`);
                    }}
                  />
                </div>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-8 text-center text-[13px] text-muted">Choose accounts above. Each one gets its own title, caption and settings.</p>
            )}
          </Step>

          <Step n={4} title="When" id="step-schedule">
            <div className="rounded-xl border bg-surface p-4 sm:p-5">
              <Segmented
                label="When to publish"
                value={studio.action === 'publish_now' ? 'publish_now' : 'schedule'}
                onChange={(action) => patch({ action })}
                options={[{ value: 'schedule', label: <><CalendarClock /> Schedule</> }, { value: 'publish_now', label: <><Send /> Publish now</> }]}
              />
              {studio.action === 'schedule' ? (
                <div className="mt-4 space-y-4">
                  <DateTimeFields value={studio.when} onChange={(w) => patch({ when: w })} error={chosen.some((a) => !studio.drafts[a.id]!.ownTime && errorsOf(a.id).some((i) => i.field === 'time')) ? 'This time has already passed. Choose a later one.' : undefined} />
                  {chosen.length > 1 && (
                    <ul className="divide-y rounded-lg border">
                      {chosen.map((a) => (
                        <OwnTime key={a.id} account={a} own={studio.drafts[a.id]!.ownTime} shared={studio.when} label={when(a.id)} error={studio.drafts[a.id]!.ownTime ? errorsOf(a.id).find((i) => i.field === 'time')?.message : undefined} onChange={(ownTime) => patchDraft(a.id, { ownTime })} />
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-[13px] text-muted">Starts as soon as you confirm. YouTube and Instagram may need a few minutes to process the file.</p>
              )}
            </div>
          </Step>
        </div>

        <aside className="hidden xl:sticky xl:top-[76px] xl:block" aria-label="Preview">
          {active ? (
            <>
              <h2 className="mb-3 text-xs text-faint">Preview on {active.label}</h2>
              <Preview account={active} draft={studio.drafts[active.id]!} media={studio.media} picture={studio.media?.posterUrl ?? upload?.previewUrl ?? null} when={when(active.id)} />
            </>
          ) : null}
        </aside>
      </div>

      <div className="sticky bottom-0 z-20 -mx-4 mt-8 border-t bg-bg/95 px-4 py-3 backdrop-blur-md max-lg:bottom-[calc(62px+env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <p className="mr-auto min-w-0 truncate text-[13px] text-muted max-sm:hidden">
            {chosen.length ? (
              <>
                {plural(chosen.length, 'account')}
                {studio.action === 'schedule' && (new Set(chosen.map((a) => when(a.id))).size === 1 ? `, ${when(chosen[0]!.id)} ${dates.zone}` : ', different times')}
              </>
            ) : (
              'No accounts chosen'
            )}
            {uploading && <span className="text-busy"> · file still uploading</span>}
          </p>
          <Button className="max-sm:flex-1" loading={busy === 'draft'} disabled={busy !== null} onClick={() => void submit('draft')}>
            <FileText /> {isScheduled ? 'Move to drafts' : 'Save draft'}
          </Button>
          <Button variant="primary" className="max-sm:flex-1" onClick={openReview} disabled={busy !== null || uploading} title={uploading ? 'Wait for the upload to finish' : undefined}>
            {strict && blocked && <TriangleAlert />}
            {uploading ? 'Uploading…' : `Review and ${studio.action === 'publish_now' ? 'publish' : 'schedule'}`}
          </Button>
        </div>
      </div>

      <Dialog
        open={review}
        onOpenChange={setReview}
        title={studio.action === 'publish_now' ? `Publish to ${plural(chosen.length, 'account')} now?` : 'Check and schedule'}
        description={studio.media?.fileName}
        className="sm:w-[min(620px,calc(100vw-32px))]"
        footer={
          <>
            <Button onClick={() => setReview(false)}>Keep editing</Button>
            <Button variant="primary" loading={busy !== null} onClick={() => void submit(studio.action)}>
              {studio.action === 'publish_now' ? <Send /> : <Check />} {finalLabel}
            </Button>
          </>
        }
      >
        <ul className="divide-y rounded-lg border">
          {chosen.map((a) => {
            const d = studio.drafts[a.id]!;
            const picture = d.cover?.posterUrl ?? d.cover?.url ?? studio.media?.posterUrl;
            const warnings = (issues.get(a.id) ?? []).filter((i) => i.severity === 'warning');
            return (
              <li key={a.id} className="flex gap-3 p-3">
                <span className="h-14 w-20 shrink-0 overflow-hidden rounded-md border bg-raised">{picture && <img src={picture} alt="" className="size-full object-cover" />}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-xs text-muted">
                    <AccountAvatar account={a} size={18} /> {a.label}
                  </p>
                  <p className="mt-1 line-clamp-2 text-[13px] font-medium break-words">{a.platform === 'youtube' ? d.title || 'No title' : d.caption.split('\n')[0] || (d.mediaType === 'STORIES' ? 'Story' : 'No caption')}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-faint tnum">
                    <span className="inline-flex items-center gap-1 text-text">
                      <Clock className="size-3" /> {when(a.id)} {studio.action === 'schedule' && dates.zone}
                    </span>
                    <span>{d.publishMethod === 'manual' ? 'Reminder only' : a.platform === 'youtube' ? { public: 'Public', unlisted: 'Unlisted', private: 'Private' }[d.privacyStatus] : { REELS: 'Reel', IMAGE: 'Image post', STORIES: 'Story' }[d.mediaType]}</span>
                    {a.platform === 'youtube' && d.madeForKids && <span>Made for kids</span>}
                  </p>
                  {warnings.map((w) => (
                    <p key={w.message} className="mt-1 text-xs text-busy">
                      {w.message}
                    </p>
                  ))}
                  {a.status !== 'connected' && d.publishMethod === 'auto' && <p className="mt-1 text-xs text-bad">Reconnect {a.label} before this time, or it will fail.</p>}
                </div>
              </li>
            );
          })}
        </ul>
        {studio.action === 'schedule' && me && chosen.some((a) => a.platform === 'youtube' && studio.drafts[a.id]!.privacyStatus === 'public' && studio.drafts[a.id]!.publishMethod === 'auto') && me.settings.youtubeLeadMinutes > 0 && (
          <p className="mt-3 text-xs leading-relaxed text-faint">
            {PLATFORM_NAME.youtube} videos are uploaded as Private {me.settings.youtubeLeadMinutes} minutes early, and {PLATFORM_NAME.youtube} makes them public at the exact time.
          </p>
        )}
      </Dialog>

      <Dialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.reset?.()}
        title={isScheduled ? 'Leave without saving?' : 'Save this post first?'}
        description="You have changes that are not saved."
        className="sm:w-[min(420px,calc(100vw-32px))]"
        footer={
          <>
            <Button variant="danger" onClick={() => blocker.proceed?.()}>
              Discard{isScheduled && ' changes'}
            </Button>
            {isScheduled ? (
              <Button variant="primary" onClick={() => blocker.reset?.()}>
                Keep editing
              </Button>
            ) : (
              <Button variant="primary" loading={busy === 'draft'} onClick={() => void submit('draft')}>
                Save draft
              </Button>
            )}
          </>
        }
      >
        <p className="text-[13px] text-muted">{isScheduled ? 'The post stays scheduled as it was before your changes.' : 'Files already in your library stay there either way.'}</p>
      </Dialog>
    </>
  );
}

function Step(props: { n: number; title: string; id: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={props.id} aria-labelledby={`${props.id}-title`} className="scroll-mt-20">
      <div className="mb-3 flex min-h-7 items-center gap-2.5">
        <span className="grid size-5 place-items-center rounded-full border border-line-strong text-2xs text-muted">{props.n}</span>
        <h2 id={`${props.id}-title`} className="mr-auto text-sm font-semibold tracking-tight">{props.title}</h2>
        {props.aside}
      </div>
      {props.children}
    </section>
  );
}

function LockedAccount({ target }: { target: TargetDto }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border bg-surface p-3 opacity-80">
      <AccountAvatar account={{ platform: target.platform, slot: target.accountSlot, label: target.accountLabel, avatarUrl: target.accountAvatarUrl }} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{target.accountLabel}</span>
        <StatusBadge target={target} />
      </span>
      <Lock className="size-4 text-faint" aria-label="Can no longer be edited" />
    </li>
  );
}

function OwnTime(props: { account: AccountDto; own: AccountDraft['ownTime']; shared: { date: string; time: string }; label: string; error?: string; onChange: (v: AccountDraft['ownTime']) => void }) {
  return (
    <li className="px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <AccountAvatar account={props.account} size={22} />
        <span className="min-w-0 flex-1 truncate text-[13px]">{props.account.label}</span>
        <span className="text-xs text-muted tnum">{props.label}</span>
        <Button variant="ghost" size="xs" onClick={() => props.onChange(props.own ? null : props.shared)}>
          {props.own ? 'Use shared time' : 'Change'}
        </Button>
      </div>
      {props.own && (
        <div className="mt-2 pb-1">
          <DateTimeFields value={props.own} onChange={props.onChange} error={props.error} />
        </div>
      )}
    </li>
  );
}
