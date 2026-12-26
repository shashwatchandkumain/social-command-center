import {
  checkTarget,
  EDITABLE_STATUSES,
  instagramMetadataSchema,
  parsePlatformUrl,
  PLATFORM_NAME,
  postKey,
  youtubeMetadataSchema,
  type BulkInput,
  type MarkPosted,
  type PostDto,
  type PostInput,
  type RuleTarget,
  type TargetInput,
  type UserSettings,
} from '@scc/shared';
import type { App } from '../context.ts';
import { platformClient } from '../context.ts';
import type { Db } from '../db.ts';
import { cancelJobs, schedulePublish, scheduleSync } from '../jobs/queue.ts';
import { AppError, conflict, invalid, notFound } from '../lib/errors.ts';
import { CONTAINER_LIFETIME } from '../platforms/instagram.ts';
import { PublishError } from '../platforms/types.ts';
import { writeLog } from './activity.ts';
import { absorbImported, importPosts, restorePlan } from './imports.ts';
import { planVideo } from './ideas.ts';
import { findMedia, getMediaByIds, type MediaRow } from './media.ts';
import { isHeld, lockTarget, selectTargets, targetColumns, type TargetRow } from './targets.ts';
import { tokenSource } from './tokens.ts';
import { getSettings } from './users.ts';

const MINUTE = 60_000;
/** Instagram needs time to process media, so it is handed over early and published on the minute. */
const INSTAGRAM_LEAD = 15 * MINUTE;

/** A target the user may still change. One that already exists on the platform, waiting or failed, is not. */
const isEditable = (t: Pick<TargetRow, 'status' | 'platformPostId'>) =>
  EDITABLE_STATUSES.includes(t.status) && !(['failed', 'scheduled'].includes(t.status) && t.platformPostId);
const IN_STUDIO = 'This video is scheduled in YouTube Studio. You can move it here, but change or remove it there.';

/** When the worker should start, which may be ahead of the moment the post goes live. */
function startTime(
  t: { platform: string; publishMethod: string; metadata: Record<string, unknown> },
  scheduledAt: Date,
  settings: UserSettings,
  now: Date,
): Date {
  let lead = 0;
  if (t.publishMethod === 'auto') {
    if (t.platform === 'instagram') lead = INSTAGRAM_LEAD;
    // Only public videos can be released by YouTube itself, so only they can be uploaded ahead of time.
    else if ((t.metadata.privacyStatus ?? 'public') === 'public') lead = settings.youtubeLeadMinutes * MINUTE;
  }
  return new Date(Math.max(now.getTime(), scheduledAt.getTime() - lead));
}

function assertFuture(at: Date, now: Date): void {
  if (at.getTime() < now.getTime() - MINUTE) throw invalid('time_in_past', 'That time has already passed. Choose a later one.');
}

const asRule = (t: { platform: string; title: string; caption: string; metadata: unknown }): RuleTarget =>
  t.platform === 'youtube'
    ? { platform: 'youtube', title: t.title, caption: t.caption, metadata: youtubeMetadataSchema.parse(t.metadata) }
    : { platform: 'instagram', title: t.title, caption: t.caption, metadata: instagramMetadataSchema.parse(t.metadata) };

interface AccountLite {
  id: string;
  platform: 'youtube' | 'instagram';
  label: string;
  status: string;
  statusReason: string | null;
}

function assertCanPublish(account: AccountLite, now: boolean): void {
  if (account.status === 'connected') return;
  const name = PLATFORM_NAME[account.platform];
  // An expired connection can be fixed before a later post is due. Publishing right now cannot wait.
  if (!now && (account.status === 'token_expired' || account.status === 'reauth_required')) return;
  if (account.status === 'publishing_unavailable') throw invalid('publishing_unavailable', account.statusReason ?? `${account.label} cannot publish.`, { accountId: account.id });
  throw invalid(
    'account_not_connected',
    `${account.label} is not connected to ${name}. Connect it first, or choose “Remind me” to post by hand.`,
    { accountId: account.id },
  );
}

// ── Create and edit ──────────────────────────────────────────────────

async function writePost(app: App, sql: Db, userId: string, input: PostInput, postId: string | null): Promise<string> {
  const now = app.now();
  const drafting = input.action === 'draft';

  if (!drafting && !input.targets.length) throw invalid('no_accounts', 'Choose at least one account.');
  const ids = input.targets.map((t) => t.accountId);
  if (new Set(ids).size !== ids.length) throw invalid('duplicate_account', 'Each account can only be chosen once per post.');

  // Every id below comes from the browser, so each is looked up within this user's own rows.
  const assetIds = [input.mediaAssetId, ...input.targets.map((t) => t.coverAssetId)].filter((v): v is string => v !== null);
  const [settings, accountRows, media] = await Promise.all([
    getSettings(sql, userId),
    sql`select id, platform, label, status, status_reason from scc.social_accounts where user_id = ${userId} and id = any(${ids}::uuid[])`,
    findMedia(sql, userId, [...new Set(assetIds)]),
  ]);
  const accounts = new Map((accountRows as unknown as AccountLite[]).map((a) => [a.id, a]));
  for (const id of assetIds) if (!media.has(id)) throw notFound('File');
  const file = input.mediaAssetId ? media.get(input.mediaAssetId)! : null;

  const title = input.title || input.targets.find((t) => t.title)?.title || input.targets.find((t) => t.caption)?.caption.split('\n')[0]!.slice(0, 120) || file?.fileName || '';

  let existing: TargetRow[] = [];
  if (postId) {
    const [post] = await sql`select id, media_asset_id, source from scc.posts where id = ${postId} and user_id = ${userId} for update`;
    if (!post) throw notFound('Post');
    if (post.source === 'imported') throw conflict('imported', 'This post was made outside this app, so it can only be changed on the platform.');
    existing = (await sql`select ${targetColumns(sql)} from scc.post_targets t where t.post_id = ${postId} for update`) as unknown as TargetRow[];
    if (post.mediaAssetId !== input.mediaAssetId && existing.some((t) => !isEditable(t)))
      throw conflict('media_locked', 'Part of this post is already on its platform with the current file. Duplicate the post to use a different file.');
    await sql`update scc.posts set title = ${title}, media_asset_id = ${input.mediaAssetId} where id = ${postId}`;
    const dropped = existing.filter((t) => isEditable(t) && !accounts.has(t.accountId)).map((t) => t.id);
    if (dropped.length) await sql`delete from scc.post_targets where id = any(${dropped}::uuid[])`;
  } else {
    const [post] = await sql`
      insert into scc.posts (user_id, title, media_asset_id, client_token) values (${userId}, ${title}, ${input.mediaAssetId}, ${input.clientToken ?? null})
      returning id`;
    postId = post!.id as string;
  }

  const problems: Array<{ accountId: string; issues: ReturnType<typeof checkTarget> }> = [];
  const accepted: Array<{ t: TargetInput; scheduledAt: Date | null }> = [];
  for (const t of input.targets) {
    const account = accounts.get(t.accountId);
    if (!account || account.platform !== t.platform) throw notFound('Account');
    const current = existing.find((e) => e.accountId === t.accountId);
    if (current && !isEditable(current)) continue;

    let scheduledAt = t.scheduledAt ? new Date(t.scheduledAt) : null;
    if (!drafting) {
      if (input.action === 'publish_now') scheduledAt = now;
      if (!scheduledAt) throw invalid('time_missing', `Choose a date and time for ${account.label}.`, { accountId: account.id });
      // The text of an overdue plan can still be corrected.
      if (t.publishMethod === 'auto' || current?.status !== 'scheduled' || current.scheduledAt?.getTime() !== scheduledAt.getTime()) assertFuture(scheduledAt, now);
      if (t.publishMethod === 'auto') {
        assertCanPublish(account, input.action === 'publish_now');
        const issues = checkTarget(asRule(t), file, t.coverAssetId ? media.get(t.coverAssetId)! : null).filter((i) => i.severity === 'error');
        if (issues.length) problems.push({ accountId: account.id, issues });
      }
    }
    accepted.push({ t, scheduledAt });
  }
  if (problems.length)
    throw invalid('content_invalid', problems[0]!.issues[0]!.message, { targets: problems });
  if (!drafting && file && file.status !== 'ready') throw invalid('media_not_ready', 'The file is still uploading. Wait for it to finish.');

  if (input.videoId) await planVideo(sql, userId, postId, input.videoId, ids);
  else if (input.videoId === null) await sql`update scc.posts set idea_id = null where id = ${postId}`;

  const saved = postId;
  await Promise.all(
    accepted.map(async ({ t, scheduledAt }) => {
      const id = await upsertTarget(sql, userId, saved, t, drafting ? 'draft' : 'scheduled', scheduledAt);
      if (drafting) await cancelJobs(sql, { targetId: id });
      else await schedulePublish(sql, userId, id, startTime(t, scheduledAt!, settings, now));
    }),
  );
  return postId;
}

async function upsertTarget(sql: Db, userId: string, postId: string, t: TargetInput, status: 'draft' | 'scheduled', at: Date | null): Promise<string> {
  const [row] = await sql`
    insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, metadata, cover_asset_id, publish_method, status, scheduled_at)
    values (${postId}, ${userId}, ${t.accountId}, ${t.platform}, ${t.title}, ${t.caption}, ${JSON.stringify(t.metadata)}::text::jsonb,
            ${t.coverAssetId}, ${t.publishMethod}, ${status}, ${at})
    on conflict (post_id, account_id) do update set
      title = excluded.title, caption = excluded.caption, metadata = excluded.metadata, cover_asset_id = excluded.cover_asset_id,
      publish_method = excluded.publish_method, status = excluded.status, scheduled_at = excluded.scheduled_at,
      publish_state = '{}', progress = null, platform_post_id = null, error_code = null, error_message = null, retryable = false,
      warnings = '{}', reminded_at = null
    returning id`;
  return row!.id as string;
}

export async function createPost(app: App, userId: string, input: PostInput): Promise<PostDto> {
  try {
    const id = await app.sql.begin((sql) => writePost(app, sql, userId, input, null));
    return getPost(app, userId, id);
  } catch (err) {
    // The same submit arrived twice. The first one won, so return its post.
    if ((err as { code?: string }).code === '23505' && input.clientToken) {
      const [seen] = await app.sql`select id from scc.posts where user_id = ${userId} and client_token = ${input.clientToken}`;
      if (seen) return getPost(app, userId, seen.id);
    }
    throw err;
  }
}

export async function updatePost(app: App, userId: string, postId: string, input: PostInput): Promise<PostDto> {
  await app.sql.begin((sql) => writePost(app, sql, userId, input, postId));
  return getPost(app, userId, postId);
}

/** All or nothing: one bad item means none are scheduled, and the error says which one. */
export async function bulkSchedule(app: App, userId: string, input: BulkInput): Promise<{ created: number }> {
  const [seen] = await app.sql`select 1 from scc.posts where user_id = ${userId} and client_token = ${`${input.clientToken}:0`}`;
  if (seen) return { created: input.items.length };
  await app.sql.begin(async (sql) => {
    for (const [i, item] of input.items.entries()) {
      try {
        await writePost(app, sql, userId, { ...item, action: 'schedule', clientToken: `${input.clientToken}:${i}` }, null);
      } catch (err) {
        if (err instanceof AppError)
          throw new AppError(err.status, err.code, `Item ${i + 1}${item.title ? ` (${item.title})` : ''}: ${err.message}`, { index: i });
        throw err;
      }
    }
  });
  return { created: input.items.length };
}

export async function getPost(app: App, userId: string, id: string): Promise<PostDto> {
  const [post] = await getPosts(app, userId, [id]);
  if (!post) throw notFound('Post');
  return post;
}

/** Any number of posts, in the order asked for, with the same three queries. */
async function getPosts(app: App, userId: string, ids: string[]): Promise<PostDto[]> {
  if (!ids.length) return [];
  const [posts, targets] = await Promise.all([
    app.sql`select id, title, source, idea_id, media_asset_id, created_at, updated_at from scc.posts where id = any(${ids}::uuid[]) and user_id = ${userId} order by array_position(${ids}::uuid[], id)`,
    selectTargets(app, app.sql`t.post_id = any(${ids}::uuid[]) and t.user_id = ${userId}`, app.sql`order by a.platform desc, a.slot`),
  ]);
  const files = await getMediaByIds(app, userId, [...posts.map((p) => p.mediaAssetId as string | null), ...targets.map((t) => t.coverAssetId)].filter((v) => v !== null));
  const file = (id: string | null) => (id && files.get(id)) || null;
  return posts.map((p) => ({
    id: p.id,
    title: p.title,
    source: p.source,
    videoId: p.ideaId,
    media: file(p.mediaAssetId),
    targets: targets.filter((t) => t.postId === p.id).map((t) => ({ ...t, cover: file(t.coverAssetId) })),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }));
}

/** Drafts are listed as posts, because a draft may not have an account yet. */
export async function listDrafts(app: App, userId: string): Promise<PostDto[]> {
  const rows = await app.sql`
    select p.id from scc.posts p where p.user_id = ${userId} and p.source = 'app'
      and not exists (select 1 from scc.post_targets t where t.post_id = p.id and t.status <> 'draft')
    order by p.updated_at desc limit 100`;
  return getPosts(app, userId, rows.map((r) => r.id as string));
}

/** Copies content and accounts into a fresh draft. Schedules, results and links are not copied. */
export async function duplicatePost(app: App, userId: string, postId: string): Promise<PostDto> {
  const id = await app.sql.begin(async (sql) => {
    const [copy] = await sql`
      insert into scc.posts (user_id, title, media_asset_id, idea_id)
      select user_id, title, media_asset_id, idea_id from scc.posts where id = ${postId} and user_id = ${userId} returning id`;
    if (!copy) throw notFound('Post');
    await sql`
      insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, metadata, cover_asset_id, publish_method)
      select ${copy.id}, user_id, account_id, platform, title, caption, metadata, cover_asset_id, publish_method
      from scc.post_targets where post_id = ${postId} and user_id = ${userId}`;
    return copy.id as string;
  });
  return getPost(app, userId, id);
}

// ── Actions on one account's copy of a post ──────────────────────────

async function loadFiles(sql: Db, userId: string, t: TargetRow): Promise<{ file: MediaRow | null; cover: MediaRow | null }> {
  const [post] = await sql`select media_asset_id from scc.posts where id = ${t.postId}`;
  const ids = [post?.mediaAssetId, t.coverAssetId].filter((v): v is string => Boolean(v));
  const found = await findMedia(sql, userId, ids);
  return { file: found.get(post?.mediaAssetId) ?? null, cover: t.coverAssetId ? (found.get(t.coverAssetId) ?? null) : null };
}

async function accountOf(sql: Db, t: TargetRow): Promise<AccountLite & { userId: string }> {
  const [a] = await sql`select id, user_id, platform, label, status, status_reason from scc.social_accounts where id = ${t.accountId}`;
  return a as unknown as AccountLite & { userId: string };
}

async function assertReady(sql: Db, userId: string, t: TargetRow, now: boolean): Promise<void> {
  if (t.publishMethod === 'manual') return;
  assertCanPublish(await accountOf(sql, t), now);
  const { file, cover } = await loadFiles(sql, userId, t);
  const problem = checkTarget(asRule(t), file, cover).find((i) => i.severity === 'error');
  if (problem) throw invalid('content_invalid', problem.message, { issues: [problem] });
  if (file && file.status !== 'ready') throw invalid('media_not_ready', 'The file is still uploading. Wait for it to finish.');
}

/** Holds the live job so the worker cannot start it. Refuses if the worker already has. */
async function lockIdleJob(sql: Db, t: TargetRow): Promise<void> {
  const [job] = await sql`select status from scc.scheduled_jobs where target_id = ${t.id} and status in ('pending', 'running') for update`;
  if (job?.status === 'running')
    throw conflict('busy', `This post is being sent to ${PLATFORM_NAME[t.platform]} right now. Try again in a minute.`);
}

/** Tells YouTube about a new release time, or withdraws it. */
async function changeYoutubeRelease(app: App, sql: Db, t: TargetRow, at: Date | null): Promise<void> {
  const account = await accountOf(sql, t);
  platformClient(app, 'youtube'); // Says which setting is missing, if YouTube is not set up any more.
  try {
    await app.youtube!.changeRelease(tokenSource(app, account), t.publishState.videoId ?? t.platformPostId!, at);
  } catch (err) {
    if (err instanceof PublishError) throw new AppError(502, err.code, `YouTube did not accept the change. ${err.message}`);
    throw err;
  }
}

const heldByYoutube = (t: TargetRow, now: Date) =>
  t.platform === 'youtube' && t.status === 'processing' && Boolean(t.publishState.videoId && t.publishState.publishAt) && t.scheduledAt! > now;
const heldByInstagram = (t: TargetRow, now: Date) =>
  t.platform === 'instagram' && t.status === 'processing' && !t.publishState.publishRequestedAt && t.scheduledAt! > now;

export async function rescheduleTarget(app: App, userId: string, id: string, at: Date, tx?: Db): Promise<void> {
  const run = async (sql: Db) => {
    const now = app.now();
    const t = await lockTarget(sql, userId, id);
    assertFuture(at, now);
    const log = () => writeLog(sql, { userId, targetId: id, accountId: t.accountId, event: 'rescheduled', message: `Moved to ${at.toISOString()}.` });
    if (t.status === 'draft') {
      await sql`update scc.post_targets set scheduled_at = ${at} where id = ${id}`;
      return;
    }
    if (isEditable(t)) {
      const [settings] = await Promise.all([getSettings(sql, userId), lockIdleJob(sql, t)]);
      await assertReady(sql, userId, t, false);
      await Promise.all([
        sql`
          update scc.post_targets set status = 'scheduled', scheduled_at = ${at}, publish_state = '{}', progress = null,
            platform_post_id = null, error_code = null, error_message = null, retryable = false, warnings = '{}', reminded_at = null
          where id = ${id}`,
        schedulePublish(sql, userId, id, startTime(t, at, settings, now)),
        log(),
      ]);
      return;
    } else if (isHeld(t)) {
      await changeYoutubeRelease(app, sql, t, at);
      await sql`update scc.post_targets set scheduled_at = ${at} where id = ${id}`;
      await scheduleSync(sql, userId, t.accountId, new Date(at.getTime() + 3 * MINUTE));
    } else if (heldByYoutube(t, now)) {
      await lockIdleJob(sql, t);
      await changeYoutubeRelease(app, sql, t, at);
      const state = JSON.stringify({ ...t.publishState, publishAt: at.toISOString() });
      await sql`update scc.post_targets set scheduled_at = ${at}, publish_state = ${state}::text::jsonb where id = ${id}`;
      // The worker looks straight away, then waits for the new time.
      await schedulePublish(sql, userId, id, now);
    } else if (heldByInstagram(t, now)) {
      await lockIdleJob(sql, t);
      const usable = at.getTime() - Date.parse(t.publishState.containerAt ?? '') < CONTAINER_LIFETIME;
      if (usable) {
        await sql`update scc.post_targets set scheduled_at = ${at} where id = ${id}`;
        await schedulePublish(sql, userId, id, now);
      } else {
        await sql`update scc.post_targets set scheduled_at = ${at}, status = 'scheduled', publish_state = '{}', progress = null where id = ${id}`;
        await schedulePublish(sql, userId, id, startTime(t, at, await getSettings(sql, userId), now));
      }
    } else if (t.status === 'published') {
      throw conflict('already_published', 'This post is already live, so its time cannot change.');
    } else {
      throw conflict('busy', `This post is already with ${PLATFORM_NAME[t.platform]}, so its time cannot change.`);
    }
    await log();
  };
  await (tx ? run(tx) : app.sql.begin(run));
}

export async function cancelTarget(app: App, userId: string, id: string): Promise<{ note: string | null }> {
  return app.sql.begin(async (sql) => {
    const now = app.now();
    const t = await lockTarget(sql, userId, id);
    let note: string | null = null;
    if (isHeld(t)) throw conflict('in_studio', IN_STUDIO);
    if (t.status === 'scheduled') await lockIdleJob(sql, t);
    else if (heldByYoutube(t, now)) {
      await lockIdleJob(sql, t);
      await changeYoutubeRelease(app, sql, t, null);
      note = 'The uploaded video stays on YouTube as Private. Delete it in YouTube Studio if you do not need it.';
    } else if (heldByInstagram(t, now)) await lockIdleJob(sql, t);
    else if (t.status === 'uploading' || t.status === 'processing')
      throw conflict('busy', `This post is already being published on ${PLATFORM_NAME[t.platform]}, so it can no longer be cancelled here.`);
    else throw conflict('not_scheduled', 'Only a scheduled post can be cancelled.');

    await cancelJobs(sql, { targetId: id });
    await sql`
      update scc.post_targets set status = 'cancelled', progress = null, publish_state = '{}', error_code = null, error_message = null, retryable = false,
        warnings = ${note ? [note] : []}::text[]
      where id = ${id}`;
    await writeLog(sql, { userId, targetId: id, accountId: t.accountId, event: 'cancelled', message: note ? `Cancelled. ${note}` : 'Cancelled before publishing.' });
    return { note };
  });
}

/** Continues from wherever the failed attempt stopped. Anything already uploaded is not uploaded again. */
export async function retryTarget(app: App, userId: string, id: string): Promise<void> {
  await app.sql.begin(async (sql) => {
    const t = await lockTarget(sql, userId, id);
    if (t.status !== 'failed') throw conflict('not_failed', 'Only a failed post can be retried.');
    await assertReady(sql, userId, t, true);
    const now = app.now();
    const state = { ...t.publishState };
    if (t.errorCode === 'upload_unconfirmed') {
      // The user has been told to check YouTube Studio first, so this really is a fresh upload.
      delete state.uploadSessionEnc;
      delete state.bytesSent;
    }
    const at = t.scheduledAt && t.scheduledAt > now ? t.scheduledAt : now;
    const started = Boolean(state.videoId || state.containerId);
    if (state.videoId) state.uploadedAt = now.toISOString();
    await sql`
      update scc.post_targets set status = ${started ? 'processing' : 'scheduled'}, scheduled_at = ${at},
        publish_state = ${JSON.stringify(state)}::text::jsonb, error_code = null, error_message = null, retryable = false
      where id = ${id}`;
    await schedulePublish(sql, userId, id, now);
    await writeLog(sql, { userId, targetId: id, accountId: t.accountId, event: 'retry_requested', message: 'Retry requested.' });
  });
}

export async function publishTargetNow(app: App, userId: string, id: string): Promise<void> {
  await app.sql.begin(async (sql) => {
    const t = await lockTarget(sql, userId, id);
    if (!isEditable(t)) throw conflict('busy', `This post is already with ${PLATFORM_NAME[t.platform]}.`);
    await lockIdleJob(sql, t);
    await assertReady(sql, userId, t, true);
    const now = app.now();
    await sql`
      update scc.post_targets set status = 'scheduled', scheduled_at = ${now}, publish_state = '{}', progress = null,
        platform_post_id = null, error_code = null, error_message = null, retryable = false, reminded_at = null where id = ${id}`;
    await schedulePublish(sql, userId, id, now);
  });
}

/**
 * For posts made by hand. The user's word is enough to tick one off; it is shown as "marked by you", not as
 * confirmed by the platform. A link, or a post already found there, ties it to the real one and its numbers.
 */
export async function markPosted(app: App, userId: string, id: string, input: MarkPosted): Promise<void> {
  await app.sql.begin(async (sql) => {
    const now = app.now();
    const t = await lockTarget(sql, userId, id);
    const wordOnly = t.status === 'published' && !t.platformPostId && !t.publishedUrl;
    if (t.status === 'published' && !(wordOnly && (input.url || input.matchId))) throw conflict('already_published', 'This post is already marked as published.');
    if (isHeld(t)) throw conflict('in_studio', 'YouTube publishes this video by itself at the planned time.');
    if (t.status === 'uploading' || t.status === 'processing') throw conflict('busy', 'This post is being published automatically right now.');
    const link = input.url ? parsePlatformUrl(t.platform, input.url) : null;
    if (input.url && !link) throw invalid('bad_url', `Paste the full ${PLATFORM_NAME[t.platform]} link to the post itself.`);
    const key = input.url ? postKey(t.platform, input.url) : null;

    const [real] = await sql`
      select t.id, t.title, t.caption, t.platform_post_id, t.published_url, t.platform_thumbnail_url, t.published_at, t.details
      from scc.post_targets t join scc.posts p on p.id = t.post_id
      where t.user_id = ${userId} and t.account_id = ${t.accountId} and p.source = 'imported' and t.status = 'published'
        and (t.id = ${input.matchId ?? null} or t.platform_post_id = ${key} or position('/' || ${key}::text in t.published_url) > 0)
      limit 1`;
    if (input.matchId && !real) throw notFound('Post');

    await cancelJobs(sql, { targetId: id });
    if (real) await absorbImported(sql, t.accountId, real.platformPostId, id);
    // The plan is the best guess at when it went out, unless the platform says otherwise.
    const at = real?.publishedAt ?? (t.scheduledAt && t.scheduledAt < now ? t.scheduledAt : now);
    const plan = t.publishMethod === 'manual' ? JSON.stringify(t.plan ?? { title: t.title, caption: t.caption, scheduledAt: t.scheduledAt }) : null;
    await sql`
      update scc.post_targets set status = 'published', published_via = ${real ? 'imported' : 'manual'}, published_at = ${at},
        title = ${real?.title ?? t.title}, caption = ${real?.caption ?? t.caption}, platform_thumbnail_url = ${real?.platformThumbnailUrl ?? null},
        published_url = ${real?.publishedUrl ?? link?.url ?? null}, platform_post_id = ${real?.platformPostId ?? link?.postId ?? null}, plan = ${plan}::text::jsonb, details = ${JSON.stringify(real?.details ?? {})}::text::jsonb,
        error_code = null, error_message = null, retryable = false, publish_state = '{}', progress = null
      where id = ${id}`;
    await writeLog(sql, { userId, targetId: id, accountId: t.accountId, event: 'marked_posted', message: 'Marked as posted by you.' });
    // If the account is connected, its next sync finds the real post and brings the numbers.
    if (!real && (await accountOf(sql, t)).status !== 'disconnected') await scheduleSync(sql, userId, t.accountId, now);
  });
}

/** Undoes a tick or a wrong match: the plan returns to the calendar, and the real post stands on its own. */
export async function reopenPlan(app: App, userId: string, id: string): Promise<void> {
  await app.sql.begin(async (sql) => {
    const t = await lockTarget(sql, userId, id);
    if (!t.plan || t.publishMethod !== 'manual' || !(t.status === 'published' || isHeld(t))) throw conflict('not_ticked', 'Only a plan that was ticked off can be put back.');
    await restorePlan(sql, userId, id, app.now());
    if (t.platformPostId) {
      const real = { platformPostId: t.platformPostId, title: t.title, caption: t.caption, url: t.publishedUrl, thumbnailUrl: t.platformThumbnailUrl, details: t.details, metrics: {} };
      const added = await importPosts(sql, { id: t.accountId, userId, platform: t.platform }, [{ ...real, publishedAt: t.publishedAt ?? t.scheduledAt!, scheduled: isHeld(t) }]);
      await sql`update scc.analytics_snapshots set target_id = ${added.get(t.platformPostId)!} where target_id = ${id}`;
    }
    await writeLog(sql, { userId, targetId: id, accountId: t.accountId, event: 'plan_reopened', message: 'Put back on the calendar as planned.' });
  });
}

export async function deleteTarget(app: App, userId: string, id: string): Promise<{ note: string | null }> {
  const [t] = await app.sql`select status, post_id from scc.post_targets where id = ${id} and user_id = ${userId}`;
  if (!t) throw notFound('Post');
  if (t.status === 'published')
    throw conflict('already_published', 'Published posts stay in your history. To take one down, delete it on the platform itself.');
  // Withdraw it from the platform first, when it is already there waiting to go live.
  const note = t.status === 'uploading' || t.status === 'processing' ? (await cancelTarget(app, userId, id)).note : null;
  await app.sql.begin(async (sql) => {
    const locked = await lockTarget(sql, userId, id);
    await lockIdleJob(sql, locked);
    if (isHeld(locked)) throw conflict('in_studio', IN_STUDIO);
    if (!EDITABLE_STATUSES.includes(locked.status)) throw conflict('busy', 'This post just started publishing. Try again in a minute.');
    await sql`delete from scc.post_targets where id = ${id}`;
    await sql`delete from scc.posts p where p.id = ${locked.postId} and not exists (select 1 from scc.post_targets t where t.post_id = p.id)`;
  });
  return { note };
}

export async function deletePost(app: App, userId: string, postId: string): Promise<{ note: string | null }> {
  const [post] = await app.sql`select 1 from scc.posts where id = ${postId} and user_id = ${userId}`;
  if (!post) throw notFound('Post');
  const targets = await app.sql`select id, status from scc.post_targets where post_id = ${postId} and user_id = ${userId}`;
  if (targets.some((t) => t.status === 'published'))
    throw conflict('already_published', 'Part of this post is already live. Delete the unpublished accounts one by one instead.');
  const notes = [];
  for (const t of targets) notes.push((await deleteTarget(app, userId, t.id)).note);
  // A draft with no accounts chosen has no targets to remove.
  await app.sql`delete from scc.posts where id = ${postId} and user_id = ${userId}`;
  return { note: notes.find(Boolean) ?? null };
}

/** The time slots stay where they are; the posts move between them. */
export async function reorderQueue(app: App, userId: string, accountId: string, orderedIds: string[]): Promise<void> {
  await app.sql.begin(async (sql) => {
    const rows = (await sql`
      select ${targetColumns(sql)} from scc.post_targets t
      where t.user_id = ${userId} and t.account_id = ${accountId} and t.id = any(${orderedIds}::uuid[]) and t.status = 'scheduled' and t.platform_post_id is null
      order by t.id for update`) as unknown as TargetRow[];
    if (rows.length !== new Set(orderedIds).size) throw conflict('queue_changed', 'The queue has changed. Refresh and try again.');
    const slots = rows.map((r) => r.scheduledAt!).sort((a, b) => a.getTime() - b.getTime());
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [i, id] of orderedIds.entries()) {
      const slot = slots[i]!;
      if (byId.get(id)!.scheduledAt!.getTime() !== slot.getTime()) await rescheduleTarget(app, userId, id, slot, sql);
    }
  });
}
