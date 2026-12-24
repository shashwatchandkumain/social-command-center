import { AppError } from '../lib/errors.ts';
import type { AnalyticsDto, Metrics, NotificationDto, OverviewDto, PostResultsDto, RecentCaptionDto, ResultsDto, SystemStatusDto } from '@scc/shared';
import { DateTime } from 'luxon';
import type { App } from '../context.ts';
import { redirectUri } from '../context.ts';
import { sumMetrics, toMetrics } from './metrics.ts';
import { getTarget, selectTargets } from './targets.ts';
import { getSettings } from './users.ts';

const plain = <T>(rows: unknown): T => JSON.parse(JSON.stringify(rows)) as T;

export async function getOverview(app: App, userId: string): Promise<OverviewDto> {
  const { sql } = app;
  const { timezone, weekStartsOn } = await getSettings(sql, userId);
  const now = DateTime.fromJSDate(app.now()).setZone(timezone);
  const monthStart = now.startOf('month');
  // Luxon weeks start on Monday; shift by a day for people whose week starts on Sunday.
  const weekStart = weekStartsOn === 1 ? now.startOf('week') : now.plus({ days: 1 }).startOf('week').minus({ days: 1 });
  const firstWeek = weekStart.minus({ weeks: 11 });
  const firstMonth = monthStart.minus({ months: 11 });

  const [[counts], [accounts], upcomingWeek, recentlyPublished, recentFailures, next, daily, monthly, byAccount] = await Promise.all([
    sql`
      select
        (count(*) filter (where status in ('scheduled', 'uploading', 'processing')))::int as scheduled,
        (count(*) filter (where status = 'published' and published_at >= ${monthStart.toJSDate()}))::int as published_this_month,
        (count(*) filter (where status = 'failed'))::int as failed
      from scc.post_targets where user_id = ${userId}`,
    sql`
      select (count(*) filter (where status = 'connected'))::int as connected_accounts, count(*)::int as total_accounts,
        -- A draft may have no accounts chosen yet, so drafts are counted as posts.
        (select count(*)::int from scc.posts p where p.user_id = ${userId} and p.source = 'app'
           and not exists (select 1 from scc.post_targets t where t.post_id = p.id and t.status <> 'draft')) as drafts
      from scc.social_accounts where user_id = ${userId}`,
    selectTargets(
      app,
      sql`t.user_id = ${userId} and coalesce(t.published_at, t.scheduled_at) >= ${now.startOf('day').toJSDate()}
          and coalesce(t.published_at, t.scheduled_at) < ${now.startOf('day').plus({ days: 7 }).toJSDate()} and t.status not in ('cancelled', 'draft')`,
      sql`order by coalesce(t.published_at, t.scheduled_at), a.platform desc, a.slot limit 200`,
    ),
    selectTargets(app, sql`t.user_id = ${userId} and t.status = 'published'`, sql`order by t.published_at desc limit 6`),
    selectTargets(app, sql`t.user_id = ${userId} and t.status = 'failed'`, sql`order by t.updated_at desc limit 5`),
    selectTargets(
      app,
      sql`t.user_id = ${userId} and t.status in ('scheduled', 'uploading', 'processing') and t.scheduled_at >= ${now.toJSDate()}`,
      sql`order by t.scheduled_at, a.platform desc, a.slot limit 1`,
    ),
    sql`
      select (published_at at time zone ${timezone})::date::text as day, platform, count(*)::int as n
      from scc.post_targets where user_id = ${userId} and status = 'published' and published_at >= ${firstWeek.toJSDate()}
      group by 1, 2`,
    sql`
      select to_char(published_at at time zone ${timezone}, 'YYYY-MM') as month, count(*)::int as n
      from scc.post_targets where user_id = ${userId} and status = 'published' and published_at >= ${firstMonth.toJSDate()}
      group by 1`,
    sql`
      select a.id as account_id, (count(t.id) filter (where t.status = 'published'))::int as published,
             (count(t.id) filter (where t.status in ('scheduled', 'uploading', 'processing')))::int as scheduled
      from scc.social_accounts a left join scc.post_targets t on t.account_id = a.id
      where a.user_id = ${userId} group by a.id order by a.platform desc, a.slot`,
  ]);

  const weeks = Array.from({ length: 12 }, (_, i) => ({ weekStart: firstWeek.plus({ weeks: i }).toISODate()!, youtube: 0, instagram: 0 }));
  for (const d of daily) {
    const week = weeks.findLast((w) => w.weekStart <= d.day);
    if (week) week[d.platform as 'youtube' | 'instagram'] += d.n;
  }
  const perMonth = new Map(monthly.map((m) => [m.month as string, m.n as number]));
  return {
    counts: { ...(counts as object), ...(accounts as object) } as OverviewDto['counts'],
    next: next[0] ?? null,
    upcomingWeek,
    recentlyPublished,
    recentFailures,
    publishedByWeek: weeks,
    publishedByMonth: Array.from({ length: 12 }, (_, i) => {
      const month = firstMonth.plus({ months: i }).toFormat('yyyy-MM');
      return { month, count: perMonth.get(month) ?? 0 };
    }),
    byAccount: plain(byAccount),
  };
}

export async function getAnalytics(app: App, userId: string, q: { from: string; to: string; accountId?: string }): Promise<AnalyticsDto> {
  const { sql } = app;
  const [accounts, daily] = await Promise.all([
    sql`
      select id as account_id, platform, analytics_note as note, last_synced_at from scc.social_accounts
      where user_id = ${userId} ${q.accountId ? sql`and id = ${q.accountId}` : sql``} order by platform desc, slot`,
    sql`
      select metric_date::text as date, s.account_id, s.metrics from scc.analytics_snapshots s
      where s.user_id = ${userId} and s.target_id is null and s.metric_date between ${q.from} and ${q.to}
        ${q.accountId ? sql`and s.account_id = ${q.accountId}` : sql``}
      order by s.metric_date`,
  ]);
  return {
    accounts: accounts.map((a) => ({
      accountId: a.accountId,
      platform: a.platform,
      totals: sumMetrics(daily.filter((d) => d.accountId === a.accountId).map((d) => d.metrics)),
      note: a.note,
      lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
    })),
    daily: daily.map((d) => ({ date: d.date, accountId: d.accountId, metrics: toMetrics(d.metrics) })),
  };
}

const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * How each account did over its latest full days, and over as many days before. The platforms report at
 * different speeds, so every account is measured up to the last day it has really reported.
 */
export async function getResults(app: App, userId: string, days: number): Promise<ResultsDto> {
  const { sql } = app;
  const today = app.now().toISOString().slice(0, 10);
  const [accounts, rows, usual] = await Promise.all([
    sql`select id as account_id, platform, analytics_note as note, last_synced_at from scc.social_accounts where user_id = ${userId} order by platform desc, slot`,
    sql`
      select metric_date::text as date, account_id, metrics from scc.analytics_snapshots
      where user_id = ${userId} and target_id is null and metric_date >= ${addDays(today, -2 * days - 10)} and metric_date < ${today}
      order by metric_date`,
    sql`
      select account_id, percentile_cont(0.5) within group (order by views)::float8 as views from (
        select t.account_id, n.views, row_number() over (partition by t.account_id order by t.published_at desc) as i
        from scc.post_targets t
        cross join lateral (select (s.metrics ->> 'views')::float8 as views from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1) n
        where t.user_id = ${userId} and t.status = 'published' and n.views is not null
          -- Newer posts are still collecting views and would pull the figure down.
          and t.published_at < ${app.now()}::timestamptz - interval '3 days'
      ) x where i <= 20 group by account_id having count(*) >= 5`,
  ]);
  const usualViews = new Map(usual.map((u) => [u.accountId, Math.round(u.views)]));
  return {
    days,
    accounts: accounts.map((a) => {
      const mine = rows.filter((r) => r.accountId === a.accountId);
      const reported = mine.filter((r) => r.metrics.views !== undefined);
      const to = (reported.at(-1) ?? mine.at(-1))?.date ?? null;
      const from = to && addDays(to, 1 - days);
      const within = (start: string, end: string) => mine.filter((r) => r.date >= start && r.date <= end).map((r) => r.metrics);
      const beforeFrom = from && addDays(from, -days);
      /** Follower counts and impressions may only have started around the time of connecting. */
      const start = (key: 'followers' | 'impressions') => mine.find((r) => r.metrics[key] !== undefined)?.date ?? null;
      const begun = { followers: start('followers'), impressions: start('impressions') };
      const late = (key: keyof typeof begun) => (from && begun[key] && begun[key] > from ? begun[key] : null);
      let before: Metrics | null = null;
      // A half-recorded earlier period would make any change look like growth.
      if (beforeFrom && reported[0] && reported[0].date <= beforeFrom) {
        before = sumMetrics(within(beforeFrom, addDays(from, -1)));
        for (const key of ['followers', 'impressions'] as const) if (!begun[key] || begun[key] > beforeFrom) before[key] = null;
      }
      return {
        accountId: a.accountId,
        platform: a.platform,
        from,
        to,
        now: sumMetrics(from ? within(from, to!) : []),
        before,
        since: { followers: late('followers'), impressions: late('impressions') },
        usualViews: usualViews.get(a.accountId) ?? null,
        note: a.note,
        lastSyncedAt: a.lastSyncedAt?.toISOString() ?? null,
      };
    }),
  };
}

/** One post: how its totals grew, and what happened to the account's followers around it. */
export async function getPostResults(app: App, userId: string, targetId: string): Promise<PostResultsDto> {
  const { sql } = app;
  const target = await getTarget(app, userId, targetId);
  const history = await sql`select metric_date::text as date, metrics from scc.analytics_snapshots where target_id = ${targetId} order by metric_date`;
  let accountFollowers: PostResultsDto['accountFollowers'] = null;
  if (target.platform === 'instagram' && target.publishedAt && (target.metrics?.followers ?? null) === null) {
    const posted = target.publishedAt.slice(0, 10);
    const totals = await sql`
      select metric_date::text as date, (metrics ->> 'followersTotal')::int as n from scc.analytics_snapshots
      where account_id = ${target.accountId} and target_id is null and metrics ->> 'followersTotal' is not null
        and metric_date between ${addDays(posted, -2)} and ${addDays(posted, 1)} order by metric_date`;
    const before = totals.findLast((t) => t.date < posted);
    const after = totals.findLast((t) => t.date >= posted);
    if (before && after) accountFollowers = { change: after.n - before.n, complete: app.now().toISOString().slice(0, 10) > addDays(posted, 1) };
  }
  return { history: history.map((h) => ({ date: h.date, metrics: toMetrics(h.metrics) })), accountFollowers };
}

/** The answer is kept for a minute, because every open tab asks. */
const storageChecks = new WeakMap<App, { at: number; result: Promise<string | null> }>();
function storageCheck(app: App): Promise<string | null> {
  if (!app.storage) return Promise.resolve(null);
  const last = storageChecks.get(app);
  if (last && Date.now() - last.at < 60_000) return last.result;
  const result = app.storage.check().then(
    () => null,
    (err: unknown) => (err instanceof AppError ? err.message : 'File storage answered with an error. See the server log.'),
  );
  storageChecks.set(app, { at: Date.now(), result });
  return result;
}

export async function getSystemStatus(app: App): Promise<SystemStatusDto> {
  const { config } = app;
  const [beat] = await app.sql`select max(last_seen_at) as at, max(last_seen_at) > now() - interval '3 minutes' as online from scc.worker_heartbeats`;
  return {
    sandbox: config.sandbox,
    worker: { online: Boolean(beat?.online), lastSeenAt: beat?.at?.toISOString() ?? null },
    database: true,
    storage: {
      configured: app.storage !== null,
      missing: config.storageMissing,
      problem: await storageCheck(app),
      maxUploadBytes: config.MAX_UPLOAD_MB * 1024 * 1024,
      publicForInstagram: app.storage?.isPublic ?? false,
    },
    youtube: { configured: app.youtube !== null, missing: app.youtube ? [] : config.youtubeMissing, redirectUri: redirectUri(config, 'youtube') },
    instagram: { configured: app.instagram !== null, missing: app.instagram ? [] : config.instagramMissing, redirectUri: redirectUri(config, 'instagram') },
  };
}

export async function listNotifications(app: App, userId: string): Promise<{ items: NotificationDto[]; unread: number }> {
  const [items, [count]] = await Promise.all([
    app.sql`
      select n.id, n.type, n.title, n.body, n.target_id, t.post_id, n.account_id, n.read_at, n.created_at
      from scc.notifications n left join scc.post_targets t on t.id = n.target_id
      where n.user_id = ${userId} order by n.created_at desc limit 60`,
    app.sql`select count(*)::int as n from scc.notifications where user_id = ${userId} and read_at is null`,
  ]);
  return { items: plain(items), unread: count!.n };
}

/** Captions already used, newest first and without repeats, ready to reuse. */
export async function recentCaptions(app: App, userId: string): Promise<RecentCaptionDto[]> {
  const rows = await app.sql`
    select * from (
      select distinct on (t.caption, t.metadata -> 'hashtags') t.id as target_id, t.platform, a.label as account_label, t.title, t.caption,
             coalesce(t.metadata -> 'hashtags', '[]'::jsonb) as hashtags, t.updated_at as used_at
      from scc.post_targets t join scc.social_accounts a on a.id = t.account_id
      where t.user_id = ${userId} and (t.caption <> '' or jsonb_array_length(coalesce(t.metadata -> 'hashtags', '[]'::jsonb)) > 0)
      order by t.caption, t.metadata -> 'hashtags', t.updated_at desc
    ) x order by used_at desc limit 40`;
  return plain(rows);
}
