import type { Metrics, Platform } from '@scc/shared';
import type { App } from '../context.ts';
import { platformClient } from '../context.ts';
import type { Db } from '../db.ts';
import { PublishError, type HistoryItem } from '../platforms/types.ts';
import { writeLog } from '../services/activity.ts';
import { flagAccount, getAccount, saveProfile } from '../services/accounts.ts';
import { tokenSource } from '../services/tokens.ts';
import { backoff, finishJob, scheduleSync, type Job } from './queue.ts';

const HOUR = 3_600_000;
const EVERY = 6 * HOUR;
const FIRST_BACKFILL_DAYS = 28;

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Metrics the platform did not return are left out, so "unknown" is never stored as zero. */
const known = (m: Partial<Metrics>) => JSON.stringify(Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null && v !== undefined)));

/**
 * Refreshes one account: profile, recent posts, and insights. It also renews the token, so an
 * expired connection shows up here hours before a scheduled post would have failed on it.
 */
export async function runSyncJob(app: App, job: Job): Promise<void> {
  const { sql } = app;
  const account = await getAccount(sql, job.userId, job.accountId!).catch(() => null);
  if (!account || account.status === 'disconnected') return void (await finishJob(sql, job, { status: 'succeeded' }));
  const client = platformClient(app, account.platform);
  const token = tokenSource(app, account);

  try {
    const profile = await client.profile(token);
    await saveProfile(sql, account.id, profile);
    const history = await client.history(token, profile);
    await saveHistory(app, account, history);
    const note = await syncDaily(app, account, profile.platformAccountId);
    await sql`
      update scc.social_accounts set last_synced_at = ${app.now()}, analytics_note = ${note},
        -- A successful call proves the connection works again.
        status = case when status in ('token_expired', 'reauth_required') then 'connected' else status end,
        status_reason = case when status in ('token_expired', 'reauth_required') then null else status_reason end
      where id = ${account.id}`;
    await finishJob(sql, job, { status: 'succeeded' });
    await scheduleSync(sql, job.userId, account.id, new Date(app.now().getTime() + EVERY));
  } catch (err) {
    const known = err instanceof PublishError ? err : new PublishError('internal', 'Sync failed unexpectedly.', { retryable: true, cause: err });
    if (known.code === 'internal') app.log.error({ err, accountId: account.id }, 'Unexpected sync error');
    await writeLog(sql, { userId: job.userId, accountId: account.id, jobId: job.id, level: 'warn', event: 'sync_failed', message: known.message, httpStatus: known.httpStatus, response: known.response });
    if (known.accountStatus) await flagAccount(app, sql, account, known);
    const attempt = job.attempts + 1;
    if (known.retryable && attempt < job.maxAttempts)
      return void (await finishJob(sql, job, { status: 'pending', runAt: known.retryAt ?? backoff(attempt, app.now()), attempts: attempt, error: known.message }));
    await finishJob(sql, job, { status: 'failed', error: known.message });
    await scheduleSync(sql, job.userId, account.id, new Date(app.now().getTime() + EVERY));
  }
}

interface AccountRef {
  id: string;
  userId: string;
  platform: Platform;
}

/** Adds posts made outside this app, so the calendar shows everything that was really posted. */
async function saveHistory(app: App, account: AccountRef, items: HistoryItem[]): Promise<void> {
  const today = day(app.now());
  await app.sql.begin(async (sql) => {
    // While one of our own posts is mid-flight its id may be unknown, so nothing new is imported yet.
    const [busy] = await sql`select 1 from scc.post_targets where account_id = ${account.id} and status in ('uploading', 'processing') and platform_post_id is null limit 1`;
    for (const item of items) {
      const [existing] = await sql`select t.id, t.status, p.source, t.post_id from scc.post_targets t join scc.posts p on p.id = t.post_id where t.account_id = ${account.id} and t.platform_post_id = ${item.platformPostId}`;
      let targetId = existing?.id as string | undefined;
      if (existing?.source === 'imported') {
        await sql`update scc.posts set title = ${item.title} where id = ${existing.postId}`;
        await sql`update scc.post_targets set title = ${item.title}, caption = ${item.caption}, published_url = ${item.url}, platform_thumbnail_url = ${item.thumbnailUrl} where id = ${targetId!}`;
      } else if (existing?.status === 'published') {
        await sql`update scc.post_targets set published_url = coalesce(published_url, ${item.url}), platform_thumbnail_url = ${item.thumbnailUrl} where id = ${targetId!}`;
      } else if (!existing && !busy) {
        targetId = await importPost(sql, account, item);
      }
      if (targetId && existing?.status !== 'processing') await saveSnapshot(sql, account, targetId, today, item.metrics);
    }
  });
}

async function importPost(sql: Db, account: AccountRef, item: HistoryItem): Promise<string> {
  const [post] = await sql`insert into scc.posts (user_id, title, source, created_at) values (${account.userId}, ${item.title}, 'imported', ${item.publishedAt}) returning id`;
  const [target] = await sql`
    insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, status, published_via, published_at, scheduled_at, platform_post_id, published_url, platform_thumbnail_url)
    values (${post!.id}, ${account.userId}, ${account.id}, ${account.platform}, ${item.title}, ${item.caption}, 'published', 'imported',
            ${item.publishedAt}, null, ${item.platformPostId}, ${item.url}, ${item.thumbnailUrl})
    returning id`;
  return target!.id;
}

async function saveSnapshot(sql: Db, account: AccountRef, targetId: string | null, date: string, metrics: Partial<Metrics>): Promise<void> {
  const json = known(metrics);
  if (json === '{}') return;
  await sql`
    insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics)
    values (${account.userId}, ${account.id}, ${targetId}, ${date}, ${json}::text::jsonb)
    on conflict (account_id, target_id, metric_date) do update set metrics = excluded.metrics, captured_at = now()`;
}

/** Returns a note for the interface when insights are not available. */
async function syncDaily(app: App, account: AccountRef, platformAccountId: string): Promise<string | null> {
  const { sql } = app;
  const [last] = await sql`select max(metric_date)::text as d from scc.analytics_snapshots where account_id = ${account.id} and target_id is null`;
  const now = app.now();
  // Platforms revise recent days, so the last few are always read again.
  const from = last?.d ? new Date(Date.parse(last.d) - 3 * 24 * HOUR) : new Date(now.getTime() - FIRST_BACKFILL_DAYS * 24 * HOUR);
  try {
    const rows = await platformClient(app, account.platform).daily(tokenSource(app, account), platformAccountId, day(from), day(now));
    for (const r of rows) await saveSnapshot(sql, account, null, r.date, r.metrics);
    return null;
  } catch (err) {
    // Insights are optional. Missing permission here must not block publishing.
    if (err instanceof PublishError && !err.retryable && err.code !== 'auth_expired') {
      return account.platform === 'youtube'
        ? 'Daily numbers need the YouTube Analytics API enabled in Google Cloud and its permission granted. Per-video numbers still work.'
        : 'Instagram did not share daily insights for this account. Reconnect and allow insights to see them.';
    }
    throw err;
  }
}
