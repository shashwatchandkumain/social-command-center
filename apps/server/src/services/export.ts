import { compareWithUsual, PLATFORM_NAME, type InstagramMetadata, type Metrics, type Platform } from '@scc/shared';
import { DateTime } from 'luxon';
import type { App } from '../context.ts';
import { serial, xlsx, type Cell, type Sheet } from '../lib/xlsx.ts';
import { usualViewsOf } from './insights.ts';
import { toMetrics } from './metrics.ts';
import { displayTitle, isHeld, type TargetRow } from './targets.ts';
import { getSettings } from './users.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Day-by-day rows add up fast, and a post does most of its growing early. */
const GROWTH = { postsFromLastDays: 120, daysPerPost: 30 };

const NUMBERS: Array<[title: string, key: keyof Metrics]> = [
  ['Views', 'views'],
  ['Reach', 'reach'],
  ['Impressions', 'impressions'],
  ['Likes', 'likes'],
  ['Comments', 'comments'],
  ['Shares', 'shares'],
  ['Saves', 'saves'],
  ['Followers gained', 'followers'],
  ['Profile visits', 'profileVisits'],
  ['Watch time (minutes)', 'watchMinutes'],
];
const RESULT = { up: 'Hit', same: 'Usual', down: 'Flop' };
const KIND: Record<string, string> = { REELS: 'Reel', IMAGE: 'Photo', STORIES: 'Story' };
const round = (n: number, digits = 1) => Number(n.toFixed(digits));
const numbers = (m: Metrics): Cell[] => NUMBERS.map(([, key]) => m[key] && round(m[key]));
const numberColumns = NUMBERS.map(([title]) => ({ title, width: 12 }));

interface PostRow extends TargetRow {
  postTitle: string;
  accountLabel: string;
  metrics: Record<string, number> | null;
  metricsAt: Date | null;
}

/** Everything known about the accounts and their posts, as one workbook. A number a platform never gave stays an empty cell. */
export async function exportWorkbook(app: App, userId: string): Promise<{ file: Buffer; name: string }> {
  const { sql } = app;
  const now = app.now();
  const { timezone } = await getSettings(sql, userId);
  const [accounts, targets, days, growth, usual] = await Promise.all([
    sql`select id, platform, label, username, status, followers_count::int as followers, analytics_note, last_synced_at from scc.social_accounts where user_id = ${userId} order by platform desc, slot`,
    sql`
      select t.*, p.title as post_title, a.label as account_label, n.metrics, n.captured_at as metrics_at
      from scc.post_targets t
      join scc.posts p on p.id = t.post_id
      join scc.social_accounts a on a.id = t.account_id
      left join lateral (select s.metrics, s.captured_at from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1) n on t.status = 'published'
      where t.user_id = ${userId} and t.status not in ('draft', 'cancelled')
      order by coalesce(t.published_at, t.scheduled_at) desc, t.id`,
    sql`
      select s.metric_date::text as date, s.metrics, a.label, a.platform from scc.analytics_snapshots s join scc.social_accounts a on a.id = s.account_id
      where s.user_id = ${userId} and s.target_id is null order by s.metric_date desc, a.platform desc, a.slot`,
    sql`
      select s.target_id, s.metric_date::text as date, s.metric_date - (t.published_at at time zone 'UTC')::date as age, s.metrics
      from scc.analytics_snapshots s join scc.post_targets t on t.id = s.target_id
      where s.user_id = ${userId} and t.status = 'published' and t.published_at > ${new Date(now.getTime() - GROWTH.postsFromLastDays * DAY)}
        and s.metric_date <= (t.published_at at time zone 'UTC')::date + ${GROWTH.daysPerPost}::int
      order by t.published_at desc, t.id, s.metric_date`,
    usualViewsOf(app, userId),
  ]);

  const local = (d: Date) => DateTime.fromJSDate(d, { zone: timezone }).setLocale('en');
  /** Date, weekday and time of day, as the user's own clock showed them. */
  const when = (d: Date | null): Cell[] => {
    if (!d) return [null, null, null];
    const at = local(d);
    return [serial(Date.UTC(at.year, at.month - 1, at.day)), at.toFormat('cccc'), (at.hour * 60 + at.minute) / 1440];
  };
  const stamp = (d: Date | null) => d && local(d).toFormat('yyyy-MM-dd HH:mm');
  const whenColumns = (word: string): Sheet['columns'] => [
    { title: `${word} on`, width: 12, as: 'date' },
    { title: 'Weekday', width: 11 },
    { title: `${word} at`, width: 11, as: 'time' },
  ];

  const all = targets as unknown as PostRow[];
  const posted = all.filter((t) => t.status === 'published');
  const name = (t: PostRow) => displayTitle(t, t.postTitle);
  const byId = new Map(posted.map((t) => [t.id, t]));
  // Newest first, so the post before is the next one of the same account further down.
  const older = new Map<string, Date>();
  const before = new Map<string, Date>();
  for (const t of posted.toReversed()) {
    const previous = older.get(t.accountId);
    if (previous) before.set(t.id, previous);
    older.set(t.accountId, t.publishedAt!);
  }

  const posts: Sheet = {
    name: 'Posts',
    columns: [
      { title: 'Account', width: 20 },
      { title: 'Platform', width: 11 },
      { title: 'Title', width: 48 },
      ...whenColumns('Posted'),
      { title: 'Kind', width: 10 },
      { title: 'Length (seconds)', width: 10 },
      { title: 'Result', width: 12 },
      { title: 'Times usual views', width: 12 },
      ...numberColumns,
      { title: 'Average watched (seconds)', width: 14 },
      { title: 'Average watched (%)', width: 14 },
      { title: 'Likes per 1000 views', width: 13 },
      { title: 'Hours since previous post', width: 14 },
      { title: 'Planned for', width: 17 },
      { title: 'Numbers from', width: 17 },
      { title: 'Caption', width: 60 },
      { title: 'Tags', width: 30 },
      { title: 'Link', width: 44 },
      { title: 'Post ID', width: 38 },
    ],
    rows: posted.map((t) => {
      const m = toMetrics(t.metrics ?? {});
      const compared = compareWithUsual(m.views, usual.get(t.accountId), t.publishedAt, now);
      const previous = before.get(t.id);
      const planned = t.plan?.scheduledAt ? new Date(t.plan.scheduledAt) : t.scheduledAt;
      const early = now.getTime() - t.publishedAt!.getTime() < 3 * DAY;
      return [
        t.accountLabel,
        PLATFORM_NAME[t.platform],
        name(t),
        ...when(t.publishedAt),
        t.details.kind ?? (t.platform === 'youtube' ? 'Video' : KIND[(t.metadata as Partial<InstagramMetadata>).mediaType ?? ''] ?? null),
        t.details.seconds ?? null,
        compared ? RESULT[compared.tone] : early ? 'Too early' : null,
        compared && round(compared.ratio, 2),
        ...numbers(m),
        m.avgViewSeconds && round(m.avgViewSeconds),
        m.avgViewPercent && round(m.avgViewPercent),
        m.views && m.likes !== null ? round((m.likes / m.views) * 1000) : null,
        previous ? round((t.publishedAt!.getTime() - previous.getTime()) / HOUR) : null,
        stamp(planned),
        stamp(t.metricsAt),
        t.caption,
        (t.details.tags ?? []).join(', '),
        t.publishedUrl,
        t.id,
      ];
    }),
  };

  const upcoming: Sheet = {
    name: 'Not posted yet',
    columns: [{ title: 'Account', width: 20 }, { title: 'Platform', width: 11 }, { title: 'Title', width: 48 }, ...whenColumns('Planned'), { title: 'Status', width: 18 }, { title: 'Problem', width: 40 }, { title: 'Caption', width: 60 }],
    rows: all
      .filter((t) => t.status !== 'published')
      .toReversed()
      .map((t) => [
        t.accountLabel,
        PLATFORM_NAME[t.platform],
        name(t),
        ...when(t.scheduledAt),
        isHeld(t) ? 'Set on YouTube' : { scheduled: 'Planned', failed: 'Failed' }[t.status as string] ?? 'Being uploaded',
        t.errorMessage,
        t.caption,
      ]),
  };

  const dayColumn: Sheet['columns'][number] = { title: 'Date', width: 12, as: 'date' };
  const file = xlsx([
    { name: 'About', columns: [{ title: 'About this file', width: 30 }, { title: `Saved ${stamp(now)} (${timezone})`, width: 110 }], rows: about(timezone), filter: false },
    {
      name: 'Accounts',
      columns: ['Account', 'Platform', 'Username', 'Followers now', 'Usual views per post', 'Posts in this file', 'Last updated', 'Connection', 'Note'].map((title, i) => ({ title, width: i === 8 ? 60 : 20 })),
      rows: accounts.map((a) => [
        a.label,
        PLATFORM_NAME[a.platform as Platform],
        a.username,
        a.followers,
        usual.get(a.id) ?? null,
        posted.filter((t) => t.accountId === a.id).length,
        stamp(a.lastSyncedAt),
        a.status === 'connected' ? 'Connected' : 'Needs reconnecting',
        a.analyticsNote,
      ]),
    },
    posts,
    {
      name: 'Post growth',
      columns: [{ title: 'Post ID', width: 38 }, { title: 'Title', width: 48 }, { title: 'Account', width: 20 }, dayColumn, { title: 'Days since posting', width: 12 }, ...numberColumns],
      rows: growth.flatMap((g) => {
        const t = byId.get(g.targetId);
        return t ? [[t.id, name(t), t.accountLabel, serial(Date.parse(g.date)), g.age, ...numbers(toMetrics(g.metrics))]] : [];
      }),
    },
    {
      name: 'Account days',
      columns: [dayColumn, { title: 'Account', width: 20 }, { title: 'Platform', width: 11 }, ...numberColumns, { title: 'Followers in total', width: 12 }],
      rows: days.map((d) => [serial(Date.parse(d.date)), d.label, PLATFORM_NAME[d.platform as Platform], ...numbers(toMetrics(d.metrics)), d.metrics.followersTotal ?? null]),
    },
    upcoming,
  ]);
  return { file, name: `social-data-${local(now).toFormat('yyyy-MM-dd')}.xlsx` };
}

/** Lets anyone who is handed the file read it correctly without knowing this app. */
const about = (timezone: string): Cell[][] => [
  ['Posts', 'One row for each published post, newest first, with its numbers so far.'],
  ['Post growth', `The totals of each post as they stood on each day we read them. Only posts from the last ${GROWTH.postsFromLastDays} days, and their first ${GROWTH.daysPerPost} days. It starts when the account was connected.`],
  ['Account days', 'What each account got on one day, from all its posts together, old ones included.'],
  ['Not posted yet', 'Plans, videos set to go out on YouTube, and posts that failed.'],
  ['Times', `Posting dates and times are in ${timezone}. The dates in Post growth and Account days are the platforms' own days.`],
  ['Empty cell', 'The platform gave no number. It does not mean zero.'],
  ['Usual views per post', 'The middle value of the account’s latest 20 posts that are at least 3 days old. It needs 5 such posts.'],
  ['Result', 'Hit: 1.25 times the usual views or more. Usual: between 0.75 and 1.25 times. Flop: 0.75 times or less. Too early: posted less than 3 days ago.'],
  ['Result of old posts', 'They are compared with what the account gets now, so a post from when the account was smaller can say Flop although it did well then.'],
  ['Reach', 'Instagram only: how many accounts saw it.'],
  ['Impressions', 'YouTube only: how often the thumbnail was shown. Known only for videos posted after the channel was connected.'],
  ['Followers gained', 'Subscribers on YouTube. Instagram does not say this for Reels.'],
  ['Average watched', 'YouTube sends this, shares, watch time and subscribers two to three days after posting. For Reels only the seconds are known.'],
  ['Kind and length', 'YouTube does not say which videos are Shorts, so look at the length. Instagram does not give a length.'],
];
