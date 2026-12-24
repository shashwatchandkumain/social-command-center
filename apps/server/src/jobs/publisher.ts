import { instagramMetadataSchema, PLATFORM_NAME, youtubeMetadataSchema } from '@scc/shared';
import type { App } from '../context.ts';
import { platformClient } from '../context.ts';
import type { Db } from '../db.ts';
import { AppError } from '../lib/errors.ts';
import { PublishError, type PublishContext, type PublishState, type StepResult } from '../platforms/types.ts';
import { notify, writeLog } from '../services/activity.ts';
import { flagAccount } from '../services/accounts.ts';
import { findMedia } from '../services/media.ts';
import { absorbImported } from '../services/imports.ts';
import { displayTitle, targetColumns, type TargetRow } from '../services/targets.ts';
import { tokenSource } from '../services/tokens.ts';
import { getSettings } from '../services/users.ts';
import { backoff, finishJob, scheduleSync, type Job } from './queue.ts';

/** This worker no longer owns the job: it was cancelled, edited, or taken over. Stop without side effects. */
export class LeaseLostError extends Error {}

const LATE_AFTER = 5 * 60_000;

/**
 * Runs one step of one post. Platform clients save progress as they go, so whatever happens
 * here (a crash, a deploy, a lost connection) the next run continues instead of starting over.
 */
export async function runPublishJob(app: App, job: Job, signal: AbortSignal): Promise<void> {
  const { sql } = app;
  const [row] = await sql`select ${targetColumns(sql)} from scc.post_targets t where t.id = ${job.targetId}`;
  if (!row) return void (await finishJob(sql, job, { status: 'succeeded' }));
  const target = row as unknown as TargetRow;
  if (!['scheduled', 'uploading', 'processing'].includes(target.status)) return void (await finishJob(sql, job, { status: 'succeeded' }));

  const [account] = await sql`select id, user_id, platform, label, status, platform_account_id from scc.social_accounts where id = ${target.accountId}`;
  const [post] = await sql`select title, media_asset_id from scc.posts where id = ${target.postId}`;
  const settings = await getSettings(sql, target.userId);
  const title = displayTitle(target, post?.title);
  const name = PLATFORM_NAME[target.platform];
  const attempt = job.attempts + 1;
  const about = { userId: target.userId, targetId: target.id, accountId: target.accountId };

  const log = (level: 'info' | 'warn' | 'error', event: string, message: string, response?: unknown, httpStatus?: number) =>
    writeLog(sql, { ...about, jobId: job.id, level, event, message, response, httpStatus, attempt });

  /** Every write is tied to the lease, so a worker that lost its job cannot change the post. */
  async function guarded(write: (tx: Db) => Promise<unknown>): Promise<void> {
    await sql.begin(async (tx) => {
      const [held] = await tx`
        select 1 from scc.scheduled_jobs where id = ${job.id} and lease_token = ${job.leaseToken} and status = 'running' for update`;
      if (!held) throw new LeaseLostError();
      await write(tx);
    });
  }

  let state: PublishState = target.publishState;

  const save: PublishContext['save'] = async (patch) => {
    await guarded(async (tx) => {
      if (patch.platformPostId) await absorbImported(tx, target.accountId, patch.platformPostId, target.id);
      await tx`
        update scc.post_targets set
          status = coalesce(${patch.status ?? null}, status),
          publish_state = ${JSON.stringify(patch.state ?? state)}::text::jsonb,
          progress = ${patch.progress === undefined ? tx`progress` : patch.progress},
          platform_post_id = coalesce(${patch.platformPostId ?? null}, platform_post_id),
          warnings = ${patch.warning ? tx`array_append(warnings, ${patch.warning})` : tx`warnings`},
          error_code = null, error_message = null
        where id = ${target.id}`;
      if (patch.status === 'processing')
        await notify(tx, {
          ...about,
          type: 'post_processing',
          title: `${name} is processing “${title}”`,
          body: `For ${account!.label}.`,
          dedupeKey: `processing:${target.id}:${job.id}`,
        });
    });
    if (patch.state) state = patch.state;
  };

  try {
    const now = app.now();
    const lateness = now.getTime() - target.scheduledAt!.getTime();
    // Waiting for an allowance to reset sets an error code, and that wait is not an outage.
    const untouched = target.status === 'scheduled' && !target.errorCode && Object.keys(state).length === 0;

    if (target.publishMethod === 'manual') {
      await guarded(async (tx) => {
        await tx`update scc.post_targets set reminded_at = ${now} where id = ${target.id}`;
        await notify(tx, {
          ...about,
          type: 'manual_reminder',
          title: `Time to post “${title}”`,
          body: `Planned for now on ${account!.label}.`,
          dedupeKey: `manual:${target.id}:${target.scheduledAt!.toISOString()}`,
        });
      });
      await log('info', 'manual_reminder', 'Reminder sent. Waiting for you to post by hand.');
      await finishJob(sql, job, { status: 'succeeded' });
      // Once it is up, the next look at the account ticks it off.
      if (account!.status !== 'disconnected') await scheduleSync(sql, target.userId, target.accountId, new Date(now.getTime() + 20 * 60_000));
      return;
    }

    if (untouched && attempt === 1 && lateness > LATE_AFTER) {
      await notify(sql, {
        ...about,
        type: 'job_delayed',
        title: `“${title}” is running late`,
        body: `It was due ${Math.round(lateness / 60_000)} minutes ago. The scheduler was offline or busy.`,
        dedupeKey: `late:${target.id}:${target.scheduledAt!.toISOString()}`,
      });
      if (lateness > settings.lateGraceHours * 3_600_000)
        throw new PublishError(
          'missed_window',
          `The scheduler was offline at the planned time, and more than ${settings.lateGraceHours} hours have passed. Retry to publish it now, or pick a new time.`,
        );
    }
    if (!account?.platformAccountId || account.status === 'disconnected')
      throw new PublishError('not_connected', `This ${name} account is not connected. Reconnect it, then retry.`);
    const files = await findMedia(sql, target.userId, [post?.mediaAssetId, target.coverAssetId].filter((v): v is string => Boolean(v)));
    const media = files.get(post?.mediaAssetId);
    if (!media && !state.videoId && !state.containerId)
      throw new PublishError('media_missing', 'The file for this post was deleted. Choose another file and schedule it again.');
    if (!app.storage) throw new PublishError('storage_not_configured', 'File storage is not set up on the server, so the file cannot be read.');

    const client = platformClient(app, target.platform);
    const ctx: PublishContext = {
      target: {
        id: target.id,
        platform: target.platform,
        title: target.title || title,
        caption: target.caption,
        metadata: target.platform === 'youtube' ? youtubeMetadataSchema.parse(target.metadata) : instagramMetadataSchema.parse(target.metadata),
        scheduledAt: target.scheduledAt!,
      },
      platformAccountId: account.platformAccountId,
      media: media ?? { storageKey: '', mimeType: '', sizeBytes: 0, durationSeconds: null, width: null, height: null, kind: 'video' },
      cover: target.coverAssetId ? (files.get(target.coverAssetId) ?? null) : null,
      get state() {
        return state;
      },
      storage: app.storage,
      token: tokenSource(app, { id: account.id, userId: account.userId, platform: target.platform }),
      now: app.now,
      signal,
      seal: (plain) => app.vault.encrypt(plain, target.id),
      unseal: (sealed) => app.vault.decrypt(sealed, target.id),
      save,
      log,
    };

    // Steps that only need a moment run back to back. Longer waits go back to the queue.
    let result: StepResult = await client.publish(ctx);
    while (result.kind === 'wait' && result.until.getTime() - app.now().getTime() <= 4_000 && !signal.aborted) {
      await app.sleep(Math.max(0, result.until.getTime() - app.now().getTime()));
      result = await client.publish(ctx);
    }

    if (result.kind === 'wait') {
      // Progress was made, so earlier failures no longer count.
      await finishJob(sql, job, { status: 'pending', runAt: result.until, attempts: 0 });
      return;
    }

    const { platformPostId, url, publishedAt } = result;
    await guarded(async (tx) => {
      await absorbImported(tx, target.accountId, platformPostId, target.id);
      await tx`
        update scc.post_targets set status = 'published', published_via = 'api', published_at = ${publishedAt}, platform_post_id = ${platformPostId},
          published_url = ${url}, progress = 100, publish_state = '{}', error_code = null, error_message = null, retryable = false
        where id = ${target.id}`;
      await notify(tx, {
        ...about,
        type: 'post_published',
        title: `“${title}” is live on ${name}`,
        body: `Published to ${account.label}.`,
        dedupeKey: `published:${target.id}:${platformPostId}`,
      });
      await writeLog(tx, { ...about, jobId: job.id, event: 'published', message: `${name} confirmed the post is live.`, response: { platformPostId, url }, attempt });
    });
    await finishJob(sql, job, { status: 'succeeded' });
  } catch (err) {
    if (err instanceof LeaseLostError) return void app.log.info({ targetId: target.id }, 'Job was changed while running; stopped');
    // Shutting down: put the job back untouched so the next worker resumes it at once.
    if (signal.aborted) return void (await finishJob(sql, job, { status: 'pending', runAt: app.now(), attempts: job.attempts }));
    await handleFailure(err);
  }

  async function handleFailure(raw: unknown): Promise<void> {
    const err =
      raw instanceof PublishError
        ? raw
        : raw instanceof AppError
          ? new PublishError(raw.code, raw.message, { retryable: raw.status >= 500 })
          : new PublishError('internal', 'Something went wrong on our side. Trying again shortly.', { retryable: true, cause: raw });
    if (err.code === 'internal') app.log.error({ err: raw, targetId: target.id }, 'Unexpected publishing error');
    await log('error', err.code, err.message, err.response, err.httpStatus);
    if (err.accountStatus) await flagAccount(app, sql, { id: target.accountId, userId: target.userId, label: account?.label ?? name }, err);

    const now = app.now();
    // A platform allowance running out is a wait, not a fault, so it does not use up attempts.
    const allowance = err.code === 'quota_exceeded' || err.code === 'daily_limit';
    const overdue = now.getTime() - target.scheduledAt!.getTime() > 48 * 3_600_000;
    if (err.retryable && !overdue && (allowance || attempt < job.maxAttempts)) {
      const runAt = err.retryAt ?? backoff(attempt, now);
      const put = await finishJob(sql, job, { status: 'pending', runAt, attempts: allowance ? job.attempts : attempt, error: err.message });
      if (!put) return;
      await sql`update scc.post_targets set error_code = ${err.code}, error_message = ${err.message} where id = ${target.id} and status in ('scheduled', 'uploading', 'processing')`;
      if (runAt.getTime() > target.scheduledAt!.getTime() + LATE_AFTER)
        await notify(sql, {
          ...about,
          type: 'job_delayed',
          title: `“${title}” is delayed`,
          body: `${account?.label ?? name}: ${err.message}`,
          dedupeKey: `delayed:${target.id}:${err.code}:${now.toISOString().slice(0, 10)}`,
        });
      return;
    }

    if (!(await finishJob(sql, job, { status: 'failed', error: err.message }))) return;
    const message = err.retryable ? err.message.replace(/ ?(Trying again[^.]*\.|Retrying…)/, '').trim() || err.message : err.message;
    await sql`
      update scc.post_targets set status = 'failed', error_code = ${err.code}, error_message = ${message}, retryable = ${err.code !== 'media_missing'}, progress = null
      where id = ${target.id}`;
    await notify(sql, {
      ...about,
      type: 'post_failed',
      title: `“${title}” did not publish on ${name}`,
      body: `${account?.label ?? name}: ${message}`,
      dedupeKey: `failed:${target.id}:${job.id}`,
    });
  }
}
