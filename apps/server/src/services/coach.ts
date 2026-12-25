import { MILESTONES, type CoachDto, type JudgedPostDto, type Platform } from '@scc/shared';
import { DateTime } from 'luxon';
import type { App } from '../context.ts';
import { findingsOf, gridOf, judge, reasonsFor, timingOf, type Judged, type Sample } from '../lib/patterns.ts';
import { soundsLike } from './imports.ts';
import { usualViewsOf } from './insights.ts';
import { toMetrics } from './metrics.ts';
import { displayTitle } from './targets.ts';
import { getSettings } from './users.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Younger posts are still collecting views. */
const SETTLED = 3 * DAY;
const RECENT = 60 * DAY;
const CARRY_FROM = 120 * DAY;
const WEEKS = 26;

interface Row {
  id: string;
  postId: string;
  accountId: string;
  platform: Platform;
  title: string;
  postTitle: string;
  caption: string;
  status: string;
  moment: Date;
  thumbnailUrl: string | null;
  details: { kind?: string; seconds?: number };
  metrics: Record<string, number> | null;
}
interface Account {
  id: string;
  platform: Platform;
  label: string;
  username: string | null;
  followers: number | null;
}

/** What works for each account, read from its own posts and nothing else. */
export async function getCoach(app: App, userId: string): Promise<CoachDto> {
  const { sql } = app;
  const now = app.now().getTime();
  const { timezone } = await getSettings(sql, userId);
  const [accounts, rows, daily, usual] = await Promise.all([
    sql`select id, platform, label, username, followers_count::int as followers from scc.social_accounts where user_id = ${userId} order by platform desc, slot`,
    sql`
      select t.id, t.post_id, t.account_id, t.platform, t.title, p.title as post_title, t.caption, t.status, coalesce(t.published_at, t.scheduled_at) as moment,
             t.platform_thumbnail_url as thumbnail_url, t.details, n.metrics
      from scc.post_targets t join scc.posts p on p.id = t.post_id
      left join lateral (select s.metrics from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1) n on t.status = 'published'
      where t.user_id = ${userId} and t.status in ('published', 'scheduled', 'uploading', 'processing')
        and coalesce(t.published_at, t.scheduled_at) > ${new Date(now - 365 * DAY)}
      order by coalesce(t.published_at, t.scheduled_at) desc limit 3000`,
    sql`
      select account_id, metric_date::text as date, (metrics ->> 'followers')::int as n from scc.analytics_snapshots
      where user_id = ${userId} and target_id is null and metrics ->> 'followers' is not null and metric_date > ${new Date(now - 40 * DAY)}::date
      order by metric_date desc`,
    usualViewsOf(app, userId),
  ]);
  const all = rows as unknown as Row[];
  const out: CoachDto = { accounts: [], carry: [] };
  const good = new Map<string, JudgedPostDto[]>();

  for (const a of accounts as unknown as Account[]) {
    const published = all.filter((r) => r.accountId === a.id && r.status === 'published');
    const samples = published.filter((r) => r.metrics?.views !== undefined && now - r.moment.getTime() >= SETTLED).map(toSample);
    const judged = judge(samples, timezone);
    const findings = findingsOf(judged);
    const views = usual.get(a.id) ?? null;
    const pictures = new Map(published.map((r) => [r.id, r.thumbnailUrl]));
    const describe = (p: Judged, hit: boolean): JudgedPostDto => ({
      id: p.id,
      title: p.title,
      caption: p.caption,
      platform: p.platform,
      accountId: a.id,
      thumbnailUrl: pictures.get(p.id) ?? null,
      publishedAt: p.publishedAt.toISOString(),
      views: p.views,
      ratio: p.views / views!,
      ...reasonsFor(p, judged, findings, hit),
    });
    const settled = views ? judged.filter((p) => now - p.publishedAt.getTime() < CARRY_FROM).sort((x, y) => y.views - x.views) : [];
    const recent = settled.filter((p) => now - p.publishedAt.getTime() < RECENT);
    // The same limits as the badge on every post.
    good.set(a.id, settled.filter((p) => p.views >= 1.25 * views!).slice(0, 15).map((p) => describe(p, true)));
    out.accounts.push({
      accountId: a.id,
      judged: judged.length,
      usualViews: views,
      timing: timingOf(judged),
      grid: gridOf(judged),
      findings: findings.map(({ key, text, lift, posts }) => ({ key, text, lift, posts })),
      hits: recent.filter((p) => p.views >= 1.5 * views!).slice(0, 4).map((p) => describe(p, true)),
      flops: recent.filter((p) => p.views <= 0.5 * views!).toReversed().slice(0, 4).map((p) => describe(p, false)),
      rhythm: rhythmOf(published.map((r) => r.moment), app.now(), timezone),
      goal: goalOf(a.followers, daily.filter((d) => d.accountId === a.id).map((d) => ({ date: d.date as string, n: d.n as number })), app.now()),
    });
  }

  for (const from of accounts as unknown as Account[]) {
    const to = sisterOf(from, accounts as unknown as Account[]);
    if (!to) continue;
    const there = all.filter((r) => r.accountId === to.id);
    for (const post of good.get(from.id)!) {
      const postId = all.find((r) => r.id === post.id)!.postId;
      if (!there.some((r) => r.postId === postId || samePost(post, r))) out.carry.push({ ...post, toAccountId: to.id });
    }
  }
  out.carry = out.carry.sort((a, b) => b.ratio - a.ratio).slice(0, 8);
  return out;
}

const toSample = (r: Row): Sample => ({
  id: r.id,
  platform: r.platform,
  title: displayTitle(r, r.postTitle),
  caption: r.caption,
  publishedAt: r.moment,
  views: r.metrics!.views!,
  kind: r.details.kind ?? null,
  seconds: r.details.seconds ?? null,
  metrics: toMetrics(r.metrics!),
});

/** When unsure, a post counts as already there. Suggesting the same video twice is worse than missing one. */
function samePost(post: JudgedPostDto, other: Row): boolean {
  const theirs = `${other.title} ${other.caption}`;
  return soundsLike(post.title, theirs) || soundsLike(other.title || other.caption.slice(0, 120), `${post.title} ${post.caption}`) || Math.abs(Date.parse(post.publishedAt) - other.moment.getTime()) < 12 * HOUR;
}

const plain = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '').replace(/(official|channel|yt|tv)$/, '');
/** The account of the same name on the other platform. */
export function sisterOf<T extends Pick<Account, 'platform' | 'label' | 'username'>>(a: T, accounts: T[]): T | null {
  const names = (x: T) => [x.label, x.username ?? ''].map(plain).filter((s) => s.length >= 4);
  const others = accounts.filter((o) => o.platform !== a.platform && names(o).some((x) => names(a).some((y) => x === y || (Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x))))));
  return others.length === 1 ? others[0]! : null;
}

function rhythmOf(moments: Date[], now: Date, zone: string) {
  const today = DateTime.fromJSDate(now, { zone }).startOf('day');
  const first = today.startOf('week').minus({ weeks: WEEKS - 1 });
  const days: Record<string, number> = {};
  const weeks = new Set<number>();
  let total = 0;
  for (const m of moments) {
    const day = DateTime.fromJSDate(m, { zone }).startOf('day');
    weeks.add(Math.round(today.startOf('week').diff(day.startOf('week'), 'weeks').weeks));
    if (day < first) continue;
    const key = day.toISODate()!;
    days[key] = (days[key] ?? 0) + 1;
    if (day > today.minus({ weeks: 8 })) total++;
  }
  // A week that has only begun does not end a streak.
  let [streakWeeks, w] = [weeks.has(0) ? 1 : 0, 1];
  while (weeks.has(w)) [streakWeeks, w] = [streakWeeks + 1, w + 1];
  return { days, streakWeeks, perWeek: Math.round((total / 8) * 10) / 10 };
}

/** When the next round number comes, if the last four weeks go on like this. */
export function goalOf(followers: number | null, daily: Array<{ date: string; n: number }>, now: Date): CoachDto['accounts'][number]['goal'] {
  const target = followers === null ? undefined : MILESTONES.find((m) => m > followers);
  const days = daily.slice(0, 28);
  if (followers === null || !target || days.length < 14) return null;
  const perDay = days.reduce((sum, d) => sum + d.n, 0) / days.length;
  const left = perDay > 0 ? (target - followers) / perDay : Infinity;
  return { followers, target, perDay, date: left <= 730 ? new Date(now.getTime() + left * DAY).toISOString().slice(0, 10) : null };
}
