import { postKey, type PlanDto, type Platform, type VideoDetails } from '@scc/shared';
import type { Db } from '../db.ts';
import { cancelJobs, schedulePublish } from '../jobs/queue.ts';
import type { HistoryItem } from '../platforms/types.ts';
import { cluesOf, uploadWords, videoOf } from '../lib/same-video.ts';
import { writeLog } from './activity.ts';

/**
 * Posts made outside this app, and how they meet the user's own plans. A post found on the platform
 * either takes the place of the plan it fulfils, or stands on the calendar by itself.
 */

export interface AccountRef {
  id: string;
  userId: string;
  platform: Platform;
}

const HOUR = 3_600_000;
/** People post around the time they planned: a little early, or late the same day. */
const EARLY = 3 * HOUR;
const LATE = 24 * HOUR;
/** When the words agree as well, the days may differ. */
const ALIKE = 72 * HOUR;

interface Plan extends Omit<PlanDto, 'scheduledAt'> {
  id: string;
  ideaId: string | null;
  status: 'scheduled' | 'published';
  scheduledAt: Date | null;
  publishedAt: Date | null;
  publishedUrl: string | null;
}

const words = (text: string) => new Set(text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);

/** Most of the plan's words are in the post. */
export function soundsLike(plan: string, post: string): boolean {
  const [a, b] = [words(plan), words(post)];
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared >= 2 && shared / a.size >= 0.6;
}

/** How well a post fits a plan, lower being better, or null when it cannot be the same one. */
function fit(plan: Plan, item: HistoryItem, platform: Platform): number | null {
  // A link the user gave settles it either way.
  if (plan.publishedUrl) {
    const key = postKey(platform, plan.publishedUrl);
    return key !== null && item.url !== null && key === postKey(platform, item.url) ? -Infinity : null;
  }
  // Already ticked off by the user, so it cannot be one that is still waiting.
  if (plan.status === 'published' && item.scheduled) return null;
  const [off] = [plan.scheduledAt, plan.publishedAt]
    .filter((d) => d !== null)
    .map((d) => item.publishedAt.getTime() - d.getTime())
    .sort((a, b) => Math.abs(a) - Math.abs(b)) as [number];
  const alike = soundsLike(plan.title || plan.caption, `${item.title} ${item.caption}`);
  if (alike && Math.abs(off) <= ALIKE) return Math.abs(off) - ALIKE;
  return off >= -EARLY && off <= LATE ? Math.abs(off) : null;
}

/** Pairs new posts with open plans, best fit first. Each plan and each post is used once. */
export async function matchPlans(sql: Db, account: AccountRef, items: HistoryItem[]): Promise<Map<string, string>> {
  const pairs = new Map<string, string>();
  if (!items.length) return pairs;
  const plans = (await sql`
    select t.id, p.idea_id, t.status, t.caption, t.scheduled_at, t.published_at, t.published_url, coalesce(nullif(t.title, ''), p.title) as title
    from scc.post_targets t join scc.posts p on p.id = t.post_id
    where t.account_id = ${account.id} and t.platform_post_id is null and p.source = 'app'
      and (t.status = 'published' or (t.status = 'scheduled' and t.publish_method = 'manual'))
    for update of t`) as unknown as Plan[];
  const videos = plans.some((p) => p.ideaId)
    ? (await sql`select id, title, details from scc.ideas where user_id = ${account.userId} and (series <> '' or stage = 'ready')`).map((v) => ({ id: v.id as string, clues: cluesOf(v.title, v.details as VideoDetails) }))
    : [];
  const options = items
    .flatMap((item) => {
      // Around the planned time, a post that clearly shows another video does not fulfil the plan.
      const shown = videoOf(videos, uploadWords(item))?.id;
      return plans.map((plan) => ({ item, plan, score: plan.ideaId && shown && shown !== plan.ideaId ? null : fit(plan, item, account.platform) }));
    })
    .filter((o): o is typeof o & { score: number } => o.score !== null)
    .sort((a, b) => a.score - b.score);
  const taken = new Set<string>();
  for (const { item, plan } of options) {
    if (taken.has(plan.id) || pairs.has(item.platformPostId)) continue;
    taken.add(plan.id);
    pairs.set(item.platformPostId, plan.id);
  }
  return pairs;
}

/** The real post takes the plan's place. What was planned is kept beside it. */
export async function fulfilPlan(sql: Db, account: AccountRef, targetId: string, item: HistoryItem): Promise<void> {
  await cancelJobs(sql, { targetId });
  await sql`
    update scc.post_targets t set
      plan = coalesce(t.plan, jsonb_build_object('title', coalesce(nullif(t.title, ''), p.title), 'caption', t.caption, 'scheduledAt', t.scheduled_at)),
      title = ${item.title}, caption = ${item.caption}, platform_post_id = ${item.platformPostId}, published_url = ${item.url},
      platform_thumbnail_url = ${item.thumbnailUrl}, published_via = 'imported', publish_method = 'manual', reminded_at = null,
      status = ${item.scheduled ? 'scheduled' : 'published'},
      published_at = ${item.scheduled ? null : item.publishedAt},
      scheduled_at = ${item.scheduled ? item.publishedAt : sql`t.scheduled_at`}
    from scc.posts p where p.id = t.post_id and t.id = ${targetId}`;
  await writeLog(sql, {
    userId: account.userId,
    accountId: account.id,
    targetId,
    event: 'plan_matched',
    message: item.scheduled ? 'Found it scheduled in YouTube Studio.' : `Found the live post “${item.title}”.`,
  });
}

/** Returns the new row for each platform id. */
export async function importPosts(sql: Db, account: AccountRef, items: HistoryItem[]): Promise<Map<string, string>> {
  if (!items.length) return new Map();
  const rows = await sql`
    with item as materialized (
      select gen_random_uuid() as post_id, x.* from jsonb_to_recordset(${JSON.stringify(items.map(toRow))}::text::jsonb)
        as x(platform_post_id text, title text, caption text, url text, thumbnail text, moment timestamptz, scheduled boolean, details jsonb)
    ), post as (
      insert into scc.posts (id, user_id, title, source, created_at)
      select post_id, ${account.userId}, title, 'imported', least(moment, now()) from item
    )
    insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, publish_method, status, published_via, published_at, scheduled_at, platform_post_id, published_url, platform_thumbnail_url, details)
    select post_id, ${account.userId}, ${account.id}, ${account.platform}, title, caption, 'manual',
           case when scheduled then 'scheduled' else 'published' end, 'imported',
           case when not scheduled then moment end, case when scheduled then moment end, platform_post_id, url, thumbnail, details
    from item
    returning id, platform_post_id`;
  return new Map(rows.map((r) => [r.platformPostId as string, r.id as string]));
}

export const toRow = (i: HistoryItem) => ({
  platform_post_id: i.platformPostId,
  title: i.title,
  caption: i.caption,
  url: i.url,
  thumbnail: i.thumbnailUrl,
  moment: i.publishedAt.toISOString(),
  scheduled: i.scheduled ?? false,
  details: i.details,
});

/** The app may have imported a post before learning that it is one of ours. Keep ours, with the numbers, and drop the copy. */
export async function absorbImported(sql: Db, accountId: string, platformPostId: string, keepId: string): Promise<void> {
  const [copy] = await sql`
    select t.id, t.post_id from scc.post_targets t join scc.posts p on p.id = t.post_id
    where p.source = 'imported' and t.account_id = ${accountId} and t.platform_post_id = ${platformPostId} and t.id <> ${keepId}`;
  if (!copy) return;
  await sql`
    update scc.analytics_snapshots s set target_id = ${keepId} where s.target_id = ${copy.id}
      and not exists (select 1 from scc.analytics_snapshots k where k.target_id = ${keepId} and k.metric_date = s.metric_date)`;
  await sql`delete from scc.posts where id = ${copy.postId}`;
}

/** Puts a plan back as it was before a post took its place. Its reminder is set again. */
export async function restorePlan(sql: Db, userId: string, targetId: string, now: Date): Promise<void> {
  const [t] = await sql`
    update scc.post_targets t set
      title = coalesce(plan ->> 'title', title), caption = coalesce(plan ->> 'caption', caption),
      scheduled_at = coalesce((plan ->> 'scheduledAt')::timestamptz, scheduled_at, ${now}), plan = null, status = 'scheduled', reminded_at = null,
      published_via = null, published_at = null, published_url = null, platform_post_id = null, platform_thumbnail_url = null, details = '{}'
    where id = ${targetId} returning scheduled_at`;
  await schedulePublish(sql, userId, targetId, t!.scheduledAt > now ? t!.scheduledAt : now);
}

/**
 * Forgets posts that are no longer waiting on the platform: deleted there, or their release time was
 * taken away. A plan that one of them had replaced comes back.
 */
export async function dropHeld(sql: Db, account: AccountRef, stillThere: string[], now: Date): Promise<void> {
  const gone = await sql`
    select t.id, t.post_id, p.source from scc.post_targets t join scc.posts p on p.id = t.post_id
    where t.account_id = ${account.id} and t.status = 'scheduled' and t.platform_post_id is not null and not t.platform_post_id = any(${stillThere}::text[])`;
  for (const t of gone) {
    if (t.source === 'imported') await sql`delete from scc.posts where id = ${t.postId}`;
    else await restorePlan(sql, account.userId, t.id, now);
  }
}
