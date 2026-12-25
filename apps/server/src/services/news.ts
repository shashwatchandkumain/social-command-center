import { MILESTONES, PLATFORM_NAME, type Metrics } from '@scc/shared';
import { DateTime } from 'luxon';
import type { App } from '../context.ts';
import { notify } from './activity.ts';
import type { AccountRow } from './accounts.ts';
import { getResults, usualViewsOf } from './insights.ts';
import { displayTitle } from './targets.ts';

const DAY = 86_400_000;
const short = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Right after an account's numbers came in: has a post taken off, or a round number been passed? */
export async function announceGoodNews(app: App, account: AccountRow, followers: number | null): Promise<void> {
  const { sql } = app;
  const about = { userId: account.userId, accountId: account.id };
  const before = account.followersCount;
  const passed = before === null || followers === null ? undefined : MILESTONES.findLast((m) => before < m && followers >= m);
  if (passed)
    await notify(sql, {
      ...about,
      type: 'milestone',
      title: `${account.label} has ${passed.toLocaleString('en-IN')} ${account.platform === 'youtube' ? 'subscribers' : 'followers'}`,
      body: `You passed ${passed.toLocaleString('en-IN')} on ${PLATFORM_NAME[account.platform]}. Well done.`,
      dedupeKey: `milestone:${account.id}:${passed}`,
    });

  const usual = (await usualViewsOf(app, account.userId)).get(account.id);
  if (!usual) return;
  const rows = await sql`
    select t.id, t.platform, t.title, t.caption, p.title as post_title, n.views
    from scc.post_targets t join scc.posts p on p.id = t.post_id
    cross join lateral (select (s.metrics ->> 'views')::int as views from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1) n
    where t.account_id = ${account.id} and t.status = 'published' and t.published_at > ${new Date(app.now().getTime() - 7 * DAY)} and n.views >= ${Math.ceil(2 * usual)}`;
  for (const t of rows) {
    const level = [10, 5, 2].find((x) => t.views >= x * usual)!;
    await notify(sql, {
      ...about,
      targetId: t.id,
      type: 'post_hit',
      title: `“${displayTitle({ platform: t.platform, title: t.title, caption: t.caption }, t.postTitle)}” is taking off`,
      body: `${short(t.views)} views on ${account.label} so far. Your usual is ${short(usual)}. Answer the comments while it moves, and think about a part 2.`,
      dedupeKey: `hit:${t.id}:${level}`,
    });
  }
}

/** Monday morning in the user's own timezone: the last seven full days in two lines. */
export async function sendRecaps(app: App): Promise<void> {
  const { sql } = app;
  const now = app.now();
  const due = await sql`
    select s.user_id, s.timezone, (${now}::timestamptz at time zone s.timezone)::date::text as monday from scc.user_settings s
    where extract(isodow from ${now}::timestamptz at time zone s.timezone) = 1 and extract(hour from ${now}::timestamptz at time zone s.timezone) between 9 and 20
      and coalesce((s.notification_prefs ->> 'weekly_recap')::boolean, true)
      and exists (select 1 from scc.social_accounts a where a.user_id = s.user_id and a.status <> 'disconnected')
      and not exists (
        select 1 from scc.notifications n
        where n.user_id = s.user_id and n.dedupe_key = 'recap:' || (${now}::timestamptz at time zone s.timezone)::date::text
      )`;
  for (const u of due) {
    const text = await recap(app, u.userId, DateTime.fromISO(u.monday, { zone: u.timezone }).toJSDate());
    await notify(sql, { userId: u.userId, type: 'weekly_recap', ...text, dedupeKey: `recap:${u.monday}` });
  }
}

async function recap(app: App, userId: string, monday: Date): Promise<{ title: string; body: string }> {
  const [{ accounts }, posts] = await Promise.all([
    getResults(app, userId, 7),
    app.sql`
      select t.platform, t.title, t.caption, p.title as post_title, n.views
      from scc.post_targets t join scc.posts p on p.id = t.post_id
      left join lateral (select (s.metrics ->> 'views')::int as views from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1) n on true
      where t.user_id = ${userId} and t.status = 'published' and t.published_at >= ${new Date(monday.getTime() - 7 * DAY)} and t.published_at < ${monday}
      order by n.views desc nulls last`,
  ]);
  const counted = accounts.filter((a) => a.now.views !== null);
  const sum = (list: typeof accounts, key: keyof Metrics, from: 'now' | 'before') => list.reduce((n, a) => n + (a[from]?.[key] ?? 0), 0);
  const views = counted.length ? sum(counted, 'views', 'now') : null;
  const followers = accounts.some((a) => a.now.followers !== null) ? sum(accounts, 'followers', 'now') : null;
  // Compared only when every account has the week before on record.
  const earlier = counted.length && counted.every((a) => a.before?.views != null) ? sum(counted, 'views', 'before') : 0;
  const change = views !== null && earlier > 0 ? Math.round((views / earlier - 1) * 100) : null;
  const best = posts.find((p) => p.views);
  const known = [views !== null && `${short(views)} views`, followers !== null && `${followers >= 0 ? '+' : '−'}${short(Math.abs(followers))} followers`].filter(Boolean);
  return {
    title: known.length ? `Your week: ${known.join(', ')}` : 'Your week',
    body: [
      change !== null && (Math.abs(change) < 3 ? 'About as many views as the week before.' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'fewer'} views than the week before.`),
      posts.length ? `You posted ${posts.length} ${posts.length === 1 ? 'time' : 'times'}.` : 'You did not post anything. A new week starts today.',
      best && `Best: “${displayTitle({ platform: best.platform, title: best.title, caption: best.caption }, best.postTitle)}” with ${short(best.views)} views.`,
    ]
      .filter(Boolean)
      .join(' '),
  };
}
