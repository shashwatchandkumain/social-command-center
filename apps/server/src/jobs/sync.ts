import { PLATFORM_NAME, type Metrics, type Platform } from '@scc/shared';
import type { App } from '../context.ts';
import { platformClient } from '../context.ts';
import type { Db } from '../db.ts';
import { PublishError, type HistoryItem } from '../platforms/types.ts';
import { notify, writeLog } from '../services/activity.ts';
import { announceGoodNews } from '../services/news.ts';
import { flagAccount, getAccount, saveProfile } from '../services/accounts.ts';
import { dropHeld, fulfilPlan, importPosts, matchPlans, toRow, type AccountRef } from '../services/imports.ts';
import { tokenSource } from '../services/tokens.ts';
import { backoff, finishJob, scheduleSync, type Job } from './queue.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const EVERY = 6 * HOUR;
/** Older posts change slowly, so they are read again once a week. */
const ALL_POSTS_EVERY = 7 * 24 * HOUR;
/** Enough for a comparison with the month before. YouTube sends a year in one answer; Instagram takes one call per day. */
const BACKFILL_DAYS: Record<Platform, number> = { youtube: 365, instagram: 56 };

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Metrics the platform did not return are left out, so "unknown" is never stored as zero. */
const withoutUnknown = (m: Partial<Metrics> & { followersTotal?: number }) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null && v !== undefined));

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
    const profile = await client.profile(token, { id: account.platformAccountId });
    await saveProfile(sql, account.id, profile);
    const all = !account.historyReadAt || app.now().getTime() - account.historyReadAt.getTime() > ALL_POSTS_EVERY;
    const held = await sql`select platform_post_id from scc.post_targets where account_id = ${account.id} and status = 'scheduled' and platform_post_id is not null`;
    await saveHistory(app, account, await client.history(token, profile, { all, held: held.map((t) => t.platformPostId as string) }));
    if (all) await sql`update scc.social_accounts set history_read_at = ${app.now()} where id = ${account.id}`;
    if (account.platform === 'instagram') await saveFollowers(sql, account, day(app.now()), profile.followersCount);
    const reachNote = await syncReach(app, account);
    const note = (await syncDaily(app, account, profile.platformAccountId)) ?? reachNote;
    await sql`
      update scc.social_accounts set last_synced_at = ${app.now()}, analytics_note = ${note},
        -- A successful call proves the connection works again.
        status = case when status in ('token_expired', 'reauth_required') then 'connected' else status end,
        status_reason = case when status in ('token_expired', 'reauth_required') then null else status_reason end
      where id = ${account.id}`;
    await announceGoodNews(app, account, profile.followersCount);
    await finishJob(sql, job, { status: 'succeeded' });
    await scheduleSync(sql, job.userId, account.id, await nextSync(app, account.id));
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

/** Every six hours, and also just after the platform releases a video by itself. */
async function nextSync(app: App, accountId: string): Promise<Date> {
  const now = app.now().getTime();
  const [held] = await app.sql`
    select min(scheduled_at) as at from scc.post_targets
    where account_id = ${accountId} and status = 'scheduled' and platform_post_id is not null and scheduled_at > ${new Date(now - HOUR)}`;
  return new Date(Math.min(now + EVERY, held?.at ? Math.max(held.at.getTime() + 3 * MINUTE, now + 5 * MINUTE) : Infinity));
}

/** Brings the calendar in line with what is really on the platform: live posts, and videos it is going to release. */
async function saveHistory(app: App, account: AccountRef, items: HistoryItem[]): Promise<void> {
  const ids = items.map((i) => i.platformPostId);
  const rows = JSON.stringify(items.map(toRow));
  await app.sql.begin(async (sql) => {
    await dropHeld(sql, account, ids, app.now());
    const found = await sql`select id, platform_post_id, status, published_via from scc.post_targets where account_id = ${account.id} and platform_post_id = any(${ids}::text[]) for update`;
    const known = new Map(found.map((t) => [t.platformPostId as string, t]));
    const item = sql`jsonb_to_recordset(${rows}::text::jsonb) as i(platform_post_id text, title text, caption text, url text, thumbnail text, moment timestamptz, scheduled boolean)`;
    // The platform decides about posts made there. For posts made here, only the link and picture come from it.
    await sql`
      update scc.post_targets t set title = i.title, caption = i.caption, published_url = i.url, platform_thumbnail_url = i.thumbnail,
        status = case when i.scheduled then 'scheduled' else 'published' end,
        scheduled_at = case when i.scheduled then i.moment else t.scheduled_at end,
        published_at = case when i.scheduled then null else coalesce(t.published_at, i.moment) end
      from ${item} where t.account_id = ${account.id} and t.platform_post_id = i.platform_post_id and t.published_via = 'imported'`;
    await sql`
      update scc.posts p set title = i.title from ${item}, scc.post_targets t
      where t.post_id = p.id and p.source = 'imported' and t.account_id = ${account.id} and t.platform_post_id = i.platform_post_id and p.title <> i.title`;
    await sql`
      update scc.post_targets t set published_url = coalesce(t.published_url, i.url), platform_thumbnail_url = i.thumbnail
      from ${item} where t.account_id = ${account.id} and t.platform_post_id = i.platform_post_id and t.status = 'published' and t.published_via <> 'imported'`;
    for (const i of items) {
      const before = known.get(i.platformPostId);
      if (before?.status === 'scheduled' && !i.scheduled) await announce(sql, account, before.id, i);
    }

    // While one of our own posts is mid-flight its id may be unknown, so nothing new is taken in yet.
    const [busy] = await sql`select 1 from scc.post_targets where account_id = ${account.id} and status in ('uploading', 'processing') and platform_post_id is null limit 1`;
    const fresh = busy ? [] : items.filter((i) => !known.has(i.platformPostId));
    const plans = await matchPlans(sql, account, fresh);
    for (const i of fresh) if (plans.has(i.platformPostId)) await fulfilPlan(sql, account, plans.get(i.platformPostId)!, i);
    const added = await importPosts(sql, account, fresh.filter((i) => !plans.has(i.platformPostId)));

    await sql`
      update scc.post_targets t set details = i.details from jsonb_to_recordset(${rows}::text::jsonb) as i(platform_post_id text, details jsonb)
      where t.account_id = ${account.id} and t.platform_post_id = i.platform_post_id and t.details <> i.details`;

    const numbers = items.flatMap((i) => {
      const before = known.get(i.platformPostId);
      const target_id = before?.id ?? plans.get(i.platformPostId) ?? added.get(i.platformPostId);
      const metrics = withoutUnknown(i.metrics);
      return target_id && before?.status !== 'processing' && Object.keys(metrics).length ? [{ target_id, metrics }] : [];
    });
    await sql`
      insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics)
      select ${account.userId}, ${account.id}, n.target_id, ${day(app.now())}, n.metrics
      from jsonb_to_recordset(${JSON.stringify(numbers)}::text::jsonb) as n(target_id uuid, metrics jsonb)
      on conflict (account_id, target_id, metric_date) do update set metrics = analytics_snapshots.metrics || excluded.metrics, captured_at = now()`;
  });
}

async function announce(sql: Db, account: AccountRef, targetId: string, item: HistoryItem): Promise<void> {
  const about = { userId: account.userId, accountId: account.id, targetId };
  await notify(sql, { ...about, type: 'post_published', title: `“${item.title}” is live on ${PLATFORM_NAME[account.platform]}`, dedupeKey: `published:${targetId}:${item.platformPostId}` });
  await writeLog(sql, { ...about, event: 'published', message: `${PLATFORM_NAME[account.platform]} published it.` });
}

async function saveSnapshot(sql: Db, account: AccountRef, targetId: string | null, date: string, metrics: Parameters<typeof withoutUnknown>[0]): Promise<void> {
  const json = JSON.stringify(withoutUnknown(metrics));
  if (json === '{}') return;
  await sql`
    insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics)
    values (${account.userId}, ${account.id}, ${targetId}, ${date}, ${json}::text::jsonb)
    on conflict (account_id, target_id, metric_date) do update set metrics = analytics_snapshots.metrics || excluded.metrics, captured_at = now()`;
}

/** Instagram gives a follower total, not a daily change, so the change is the difference with the last day on record. */
async function saveFollowers(sql: Db, account: AccountRef, today: string, total: number | null): Promise<void> {
  if (total === null) return;
  const [last] = await sql`
    select (metrics ->> 'followersTotal')::int as n from scc.analytics_snapshots
    where account_id = ${account.id} and target_id is null and metric_date < ${today} and metrics ->> 'followersTotal' is not null
    order by metric_date desc limit 1`;
  await saveSnapshot(sql, account, null, today, { followersTotal: total, ...(last ? { followers: total - last.n } : {}) });
}

/** Collects new daily reach files, then gives each video its impressions since it went live. */
async function syncReach(app: App, account: AccountRef): Promise<string | null> {
  const { sql } = app;
  const client = platformClient(app, account.platform);
  if (!client.reachReports) return null;
  const [last] = await sql`select max(report_created_at) as at from scc.reach_reports where account_id = ${account.id}`;
  try {
    for (const r of await client.reachReports(tokenSource(app, account), last?.at ?? null)) {
      await sql`
        insert into scc.reach_reports (account_id, user_id, metric_date, videos, report_created_at)
        values (${account.id}, ${account.userId}, ${r.date}, ${JSON.stringify(r.videos)}::text::jsonb, ${r.createdAt})
        on conflict (account_id, metric_date) do update set videos = excluded.videos, report_created_at = excluded.report_created_at
          where excluded.report_created_at >= reach_reports.report_created_at`;
      await saveSnapshot(sql, account, null, r.date, { impressions: Object.values(r.videos).reduce((a, b) => a + b, 0) });
    }
  } catch (err) {
    if (err instanceof PublishError && !err.retryable && err.code !== 'auth_expired') return 'Impressions need the YouTube Reporting API enabled in Google Cloud. Every other number works without it.';
    throw err;
  }
  // Files only start around the time of connecting. A video gets a total only if no day since it went live is missing.
  await sql`
    update scc.analytics_snapshots s set metrics = s.metrics || jsonb_build_object('impressions', v.shown)
    from (
      select t.id, sum((r.videos ->> t.platform_post_id)::bigint)::bigint as shown
      from scc.post_targets t
      join scc.reach_reports r on r.account_id = t.account_id and r.metric_date >= (t.published_at at time zone 'America/Los_Angeles')::date
      where t.account_id = ${account.id} and t.status = 'published'
      group by t.id, t.published_at
      having count(*) = max(r.metric_date) - (t.published_at at time zone 'America/Los_Angeles')::date + 1
    ) v
    where s.target_id = v.id and s.metric_date = ${day(app.now())} and v.shown is not null`;
  return null;
}

/** Returns a note for the interface when insights are not available. */
async function syncDaily(app: App, account: AccountRef, platformAccountId: string): Promise<string | null> {
  const { sql } = app;
  const [last] = await sql`select max(metric_date)::text as d from scc.analytics_snapshots where account_id = ${account.id} and target_id is null and metrics ->> 'views' is not null`;
  const now = app.now();
  // Platforms revise recent days, so the last few are always read again.
  const from = last?.d ? new Date(Date.parse(last.d) - 3 * 24 * HOUR) : new Date(now.getTime() - BACKFILL_DAYS[account.platform] * 24 * HOUR);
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
