import {
  INSTAGRAM_MEDIA_TYPE_LABEL,
  PLATFORM_NAME,
  YOUTUBE_CATEGORIES,
  type InstagramMetadata,
  type LogDto,
  type TargetDto,
  type YoutubeMetadata,
} from '@scc/shared';
import { CalendarClock, CalendarCheck2, ChartColumn, ChevronRight, CircleCheck, Copy, ExternalLink, Link2, Pencil, RotateCcw, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AccountAvatar, handleOf } from '@/components/platform.tsx';
import { Button } from '@/components/ui/button.tsx';
import { LoadError, Notice, Skeleton } from '@/components/ui/misc.tsx';
import { Sheet, SheetClose } from '@/components/ui/overlays.tsx';
import { CopyTexts } from '@/features/ideas/copy-texts.tsx';
import { useIdeas } from '@/features/ideas/data.ts';
import { textsFor } from '@/features/ideas/texts.ts';
import { useEditPost } from '@/features/plan/open.tsx';
import { PostResults } from '@/features/results/post-results.tsx';
import { cn } from '@/lib/cn.ts';
import { countdown, useDates, useNow } from '@/lib/format.ts';
import { usePost, useTarget, useTargetLogs } from '@/lib/queries.ts';
import { copyText, PostMenu, useMarkPosted, usePostDialog, studioUrl, useReopen, useRetry } from './actions.tsx';
import { useOpenPost } from './sheet-link.ts';
import { can, isHeld, StatusBadge } from './status.tsx';
import { Picture } from './thumb.tsx';

export function PostSheet() {
  const [params] = useSearchParams();
  const id = params.get('post');
  const open = useOpenPost();
  const { data, error, refetch } = useTarget(id);
  const target = data?.id === id ? data : undefined;
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && open(null)} title={target?.title ?? 'Post details'}>
      {target ? (
        <Details target={target} />
      ) : error ? (
        <LoadError error={error} retry={() => void refetch()} />
      ) : (
        <div className="space-y-4 p-5" role="status" aria-label="Loading">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="aspect-[9/16] w-28" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
    </Sheet>
  );
}

const UPLOAD_PAGE = { youtube: 'https://www.youtube.com/upload', instagram: 'https://www.instagram.com/' };

function Details({ target: t }: { target: TargetDto }) {
  const dates = useDates();
  const navigate = useNavigate();
  const now = useNow(1000);
  const dialog = usePostDialog((s) => s.open);
  const open = useOpenPost();
  const retry = useRetry();
  const mark = useMarkPosted();
  const edit = useEditPost();
  const { data: post } = usePost(t.postId);
  const platform = PLATFORM_NAME[t.platform];
  const studio = studioUrl(t);
  const { data: ideas } = useIdeas();
  const video = ideas?.find((v) => v.id === t.videoId) ?? ideas?.find((v) => v.uploads.some((u) => u.post?.id === t.id));
  const byHand = t.publishMethod === 'manual' && t.source === 'app' && !t.platformPostId && t.status !== 'published';
  // Once it is out, only what comes after the upload is still of use.
  const texts = video && (byHand || t.status === 'published') ? textsFor(video, t.platform).filter(([label]) => byHand || label === 'Pinned comment') : byHand ? textsFor({ title: t.title, notes: t.caption, details: {} }, t.platform) : [];
  const missing = byHand && video ? (t.platform === 'youtube' ? [!video.details.description && 'description', !video.details.tags && 'tags'] : [!video.details.caption && 'caption']).filter(Boolean) : [];
  const siblings = post?.targets.filter((s) => s.id !== t.id) ?? [];
  const waiting = t.scheduledAt && ['scheduled', 'processing', 'uploading'].includes(t.status) ? Date.parse(t.scheduledAt) - now : null;
  // A long video is sideways. A short one on YouTube is a Short, whose sideways preview has bars left and right.
  const portrait = post?.media?.width && post.media.height ? post.media.height > post.media.width : t.platform === 'instagram' || (t.mediaDurationSeconds ?? 0) <= 180;

  return (
    <>
      <header className="flex items-center gap-3 px-5 pt-4 pb-3 max-sm:px-4">
        <AccountAvatar account={{ platform: t.platform, slot: t.accountSlot, label: t.accountLabel, avatarUrl: t.accountAvatarUrl }} size={34} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{t.accountLabel}</p>
          <p className="truncate text-xs text-faint">{handleOf({ username: t.accountUsername, name: null }) ?? platform}</p>
        </div>
        <PostMenu target={t} showView={false} />
        <SheetClose asChild>
          <Button variant="ghost" size="iconSm" aria-label="Close">
            <X />
          </Button>
        </SheetClose>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-6 px-4 pt-2 pb-6 sm:px-5">
          <div className="flex items-start gap-5">
            <div className={cn('shrink-0 overflow-hidden rounded-lg bg-fill', !t.thumbnailUrl && !t.mediaKind && 'hidden', portrait ? 'aspect-[9/16] w-28' : 'aspect-video w-44')}>
              {post?.media?.url && post.media.kind === 'video' ? (
                <video src={post.media.url} poster={t.thumbnailUrl ?? undefined} controls preload="none" playsInline className="size-full object-cover" />
              ) : (
                <Picture url={t.thumbnailUrl} kind={t.mediaKind} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {t.status !== 'published' && <StatusBadge target={t} className="mb-1.5" />}
              <h2 className="text-lg leading-[1.3] font-semibold wide break-words">{t.title}</h2>
              <p className="mt-2 text-[13px] text-muted">
                {t.publishedAt ? `Posted ${dates.inText(t.publishedAt)}` : t.scheduledAt ? dates.full(t.scheduledAt) : 'No time set'} {(t.publishedAt ?? t.scheduledAt) && dates.zone}
              </p>
              {waiting !== null && waiting > 0 && <p className="mt-0.5 text-xs text-faint tnum">in {countdown(waiting)}</p>}
            </div>
          </div>

          {t.status === 'uploading' && t.progress !== null && (
            <div className="h-1.5 overflow-hidden rounded-full bg-hover" role="progressbar" aria-valuenow={t.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
              <div className="h-full rounded-full bg-busy transition-[width] duration-500" style={{ width: `${t.progress}%` }} />
            </div>
          )}

          {t.errorMessage && (
            <Notice
              tone={t.status === 'failed' ? 'bad' : 'busy'}
              action={
                can.retry(t) && (
                  <Button size="xs" loading={retry.isPending} onClick={() => retry.mutate(t)}>
                    <RotateCcw /> Retry
                  </Button>
                )
              }
            >
              {t.errorMessage}
              {t.nextAttemptAt && t.status !== 'failed' && <span className="block text-xs text-muted">Next try {dates.time(t.nextAttemptAt)}, attempt {t.attempts + 1}.</span>}
              {t.status === 'failed' && ['auth_expired', 'not_connected', 'permission_missing'].includes(t.errorCode ?? '') && (
                <button className="mt-1 block text-xs font-medium underline underline-offset-2" onClick={() => void navigate('/accounts')}>
                  Go to Accounts
                </button>
              )}
            </Notice>
          )}
          {t.awaitingManualPost && (
            <Notice
              tone="busy"
              action={
                <Button size="xs" loading={mark.isPending} onClick={() => mark.mutate({ target: t })}>
                  <CircleCheck /> Posted
                </Button>
              }
            >
              Time to post this on {platform}. {t.accountStatus === 'disconnected' ? 'Tick it off when it is done.' : 'It is ticked off by itself once the post is found on your account.'}
            </Notice>
          )}
          {isHeld(t) && (
            <Notice tone="info" icon={<CalendarCheck2 />}>
              Scheduled in YouTube Studio, so YouTube publishes it by itself. You can move it from here. To change or cancel it, use{' '}
              <a href="https://studio.youtube.com" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                YouTube Studio
              </a>
              .
            </Notice>
          )}
          {t.plan && <PlanNote target={t} />}
          {t.warnings.map((w) => (
            <Notice key={w} tone="busy">
              {w}
            </Notice>
          ))}

          {t.status === 'published' && <PostResults key={t.id} target={t} />}

          {t.publishedUrl ? (
            <div className="flex gap-2">
              <Button asChild className="flex-1">
                <a href={t.publishedUrl} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open on {platform}
                </a>
              </Button>
              {studio && (
                <Button asChild className="flex-1">
                  <a href={studio} target="_blank" rel="noreferrer">
                    <ChartColumn /> YouTube Studio
                  </a>
                </Button>
              )}
            </div>
          ) : can.addLink(t) ? (
            <Button className="w-full" onClick={() => dialog('posted', t)}>
              <Link2 /> Add its link
            </Button>
          ) : (
            (can.edit(t) || can.reschedule(t)) && (
              <div className="flex gap-2">
                {can.edit(t) && (
                  <Button className="flex-1" onClick={() => edit(t)}>
                    <Pencil /> Edit
                  </Button>
                )}
                <Button className="flex-1" onClick={() => dialog('reschedule', t)}>
                  <CalendarClock /> {t.scheduledAt ? 'Reschedule' : 'Set a time'}
                </Button>
              </div>
            )
          )}

          {texts.length > 0 && (
            <Section
              title={byHand ? `Copy to ${platform}` : 'Still to do'}
              aside={
                byHand && (
                  <Button asChild size="xs" variant="ghost">
                    <a href={UPLOAD_PAGE[t.platform]} target="_blank" rel="noreferrer">
                      Open {platform} <ExternalLink />
                    </a>
                  </Button>
                )
              }
            >
              <CopyTexts texts={texts} />
              {missing.length > 0 && (
                <p className="mt-3 text-xs text-faint">
                  No {missing.join(' or ')} saved for this video.{' '}
                  <Link to={`/ideas?video=${video!.id}`} className="underline underline-offset-2 hover:text-text">
                    Add it in Ideas
                  </Link>
                </p>
              )}
            </Section>
          )}
          {!byHand && (
            <Section
              title={t.platform === 'youtube' ? 'Description' : 'Caption'}
              aside={
                t.caption && (
                  <Button variant="ghost" size="xs" onClick={() => void copyText(t.caption, 'Caption')}>
                    <Copy /> Copy
                  </Button>
                )
              }
            >
              <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap text-muted">{t.caption || 'Nothing written.'}</p>
            </Section>
          )}
          <Facts target={t} />

          {siblings.length > 0 && (
            <Section title="Same post on other accounts">
              <ul className="-mx-2">
                {siblings.map((s) => (
                  <li key={s.id}>
                    <button className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-hover" onClick={() => open(s.id)}>
                      <AccountAvatar account={{ platform: s.platform, slot: s.accountSlot, label: s.accountLabel, avatarUrl: s.accountAvatarUrl }} size={26} />
                      <span className="min-w-0 flex-1 truncate text-[13px]">{s.accountLabel}</span>
                      <StatusBadge target={s} />
                      <ChevronRight className="size-4 text-faint" />
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {t.source === 'app' && <Log target={t} />}
        </div>
      </div>
    </>
  );
}

const Section = (props: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <section>
    <div className="mb-1.5 flex min-h-7 items-center justify-between">
      <h3 className="text-sm font-semibold">{props.title}</h3>
      {props.aside}
    </div>
    {props.children}
  </section>
);

/** What was planned, next to what really went out. */
function PlanNote({ target: t }: { target: TargetDto }) {
  const dates = useDates();
  const reopen = useReopen();
  const plan = t.plan!;
  const found = t.platformPostId !== null;
  return (
    <p className="text-[13px] leading-relaxed text-muted">
      Your plan: <span className="text-text">{plan.title || 'Untitled'}</span>
      {plan.scheduledAt && `, ${dates.inText(plan.scheduledAt)}`}.{' '}
      {can.reopen(t) && (
        <button className="underline underline-offset-4 hover:text-text" disabled={reopen.isPending} onClick={() => reopen.mutate(t)}>
          {found ? 'Not the same post? Separate them' : 'Not posted after all? Put it back'}
        </button>
      )}
      {found && plan.caption && plan.caption !== t.caption && (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-faint hover:text-muted">Your notes</summary>
          <span className="mt-1 block text-[13px] break-words whitespace-pre-wrap">{plan.caption}</span>
        </details>
      )}
    </p>
  );
}

function Facts({ target: t }: { target: TargetDto }) {
  const rows: Array<[string, ReactNode]> = [];
  if (t.source === 'imported') {
    if (!isHeld(t)) rows.push(['Source', 'Posted outside this app']);
  } else if (t.publishedVia === 'manual') rows.push(['Confirmed by', t.publishedUrl ? 'You, with a link' : 'You']);
  else if (t.publishedVia) rows.push(['Confirmed by', PLATFORM_NAME[t.platform]]);
  // The settings below only matter when this app does the posting.
  if (t.source === 'app' && t.publishMethod === 'auto') {
    if (t.platform === 'youtube') {
      const m = t.metadata as YoutubeMetadata;
      rows.push(['Visibility', { public: 'Public', unlisted: 'Unlisted', private: 'Private' }[m.privacyStatus]]);
      rows.push(['Category', YOUTUBE_CATEGORIES.find((c) => c.id === m.categoryId)?.name ?? m.categoryId]);
      rows.push(['Made for kids', m.madeForKids ? 'Yes' : 'No'], ['Notify subscribers', m.notifySubscribers ? 'Yes' : 'No']);
      if (m.tags.length) rows.push(['Tags', m.tags.join(', ')]);
    } else {
      const m = t.metadata as InstagramMetadata;
      rows.push(['Type', INSTAGRAM_MEDIA_TYPE_LABEL[m.mediaType]]);
      if (m.hashtags.length) rows.push(['Hashtags', m.hashtags.map((h) => `#${h}`).join(' ')]);
    }
  }
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-faint">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Log({ target }: { target: TargetDto }) {
  const { data } = useTargetLogs(target.id, target.updatedAt);
  const [all, setAll] = useState(false);
  if (!data?.length) return null;
  const shown = all ? data : data.slice(0, 5);
  return (
    <Section title="Activity">
      <ol className="space-y-3 border-l pl-4">
        {shown.map((l) => (
          <LogLine key={l.id} log={l} />
        ))}
      </ol>
      {data.length > 5 && (
        <Button variant="ghost" size="xs" className="mt-2" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${data.length}`}
        </Button>
      )}
    </Section>
  );
}

function LogLine({ log }: { log: LogDto }) {
  const dates = useDates();
  const hasDetails = log.response !== null && log.response !== undefined;
  return (
    <li className="relative text-[13px]">
      <span className={cn('absolute top-1.5 -left-[20.5px] size-2 rounded-full ring-3 ring-surface', { info: 'bg-line-strong', warn: 'bg-busy', error: 'bg-bad' }[log.level])} />
      <p className="leading-snug break-words">{log.message}</p>
      <p className="mt-0.5 text-xs text-faint">
        {dates.short(log.createdAt)}, {dates.time(log.createdAt)}
        {log.attempt ? ` · attempt ${log.attempt}` : ''}
        {log.httpStatus ? ` · HTTP ${log.httpStatus}` : ''}
      </p>
      {hasDetails && (
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-faint hover:text-muted">Platform response</summary>
          <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-fill p-2.5 font-mono text-2xs break-all whitespace-pre-wrap text-muted">{JSON.stringify(log.response, null, 2)}</pre>
        </details>
      )}
    </li>
  );
}
