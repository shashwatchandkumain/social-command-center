import {
  instagramMetadataSchema,
  youtubeMetadataSchema,
  type Page,
  type PlanDto,
  type Platform,
  type TargetDto,
  type TargetQuery,
  type TargetStatus,
} from '@scc/shared';
import type { PendingQuery, Row } from 'postgres';
import type { App } from '../context.ts';
import type { Db } from '../db.ts';
import { notFound } from '../lib/errors.ts';
import type { PostDetails, PublishState } from '../platforms/types.ts';
import { thumbnailLink } from './media.ts';
import { toMetrics } from './metrics.ts';

export interface TargetRow {
  id: string;
  postId: string;
  userId: string;
  accountId: string;
  platform: Platform;
  title: string;
  caption: string;
  metadata: Record<string, unknown>;
  coverAssetId: string | null;
  publishMethod: 'auto' | 'manual';
  status: TargetStatus;
  scheduledAt: Date | null;
  publishedAt: Date | null;
  publishedVia: 'api' | 'manual' | 'imported' | null;
  platformPostId: string | null;
  publishedUrl: string | null;
  platformThumbnailUrl: string | null;
  progress: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
  warnings: string[];
  remindedAt: Date | null;
  publishState: PublishState;
  plan: PlanDto | null;
  details: PostDetails;
  createdAt: Date;
  updatedAt: Date;
}

export const targetColumns = (sql: Db) => sql`
  t.id, t.post_id, t.user_id, t.account_id, t.platform, t.title, t.caption, t.metadata, t.cover_asset_id, t.publish_method, t.status,
  t.scheduled_at, t.published_at, t.published_via, t.platform_post_id, t.published_url, t.platform_thumbnail_url, t.progress,
  t.error_code, t.error_message, t.retryable, t.warnings, t.reminded_at, t.publish_state, t.plan, t.details, t.created_at, t.updated_at`;

const viewColumns = (sql: Db) => sql`
  ${targetColumns(sql)},
  a.label as account_label, a.username as account_username, a.avatar_url as account_avatar_url, a.slot as account_slot,
  a.status as account_status, p.source, p.idea_id, p.title as post_title, p.media_asset_id,
  m.kind as media_kind, m.duration_seconds::float8 as media_duration, m.poster_key as media_poster, m.storage_key as media_key,
  c.poster_key as cover_poster, c.storage_key as cover_key, j.run_at as next_run_at, coalesce(j.attempts, 0) as attempts,
  n.metrics, n.captured_at as metrics_at`;

const viewFrom = (sql: Db) => sql`
  from scc.post_targets t
  join scc.posts p on p.id = t.post_id
  join scc.social_accounts a on a.id = t.account_id
  left join scc.media_assets m on m.id = p.media_asset_id
  left join scc.media_assets c on c.id = t.cover_asset_id
  left join scc.scheduled_jobs j on j.target_id = t.id and j.status in ('pending', 'running')
  left join lateral (
    select s.metrics, s.captured_at from scc.analytics_snapshots s where s.target_id = t.id order by s.metric_date desc limit 1
  ) n on t.status = 'published'`;

/** Scheduled on the platform itself, for example in YouTube Studio. The platform publishes it, not this app. */
export const isHeld = (t: Pick<TargetRow, 'status' | 'platformPostId'>) => t.status === 'scheduled' && t.platformPostId !== null;

/** What a post is called in lists and messages. Instagram has no titles, so its caption speaks for it. */
export function displayTitle(t: { platform: string; title: string; caption: string }, postTitle?: string | null): string {
  const firstLine = t.caption.trim().split('\n')[0]!.slice(0, 120);
  return t.title || (t.platform === 'instagram' && firstLine) || postTitle || firstLine || 'Untitled post';
}

/** Shaped by viewColumns above. */
type ViewRow = TargetRow & Record<string, any>;

export async function toTargetDto(app: App, r: ViewRow): Promise<TargetDto> {
  const inFlight = r.status === 'uploading' || r.status === 'processing';
  const handedOff =
    isHeld(r) || (r.status === 'processing' && r.scheduledAt !== null && r.scheduledAt > app.now() && Boolean(r.publishState.publishAt || r.publishState.containerId));
  return {
    id: r.id,
    postId: r.postId,
    accountId: r.accountId,
    platform: r.platform,
    accountLabel: r.accountLabel,
    accountUsername: r.accountUsername,
    accountAvatarUrl: r.accountAvatarUrl,
    accountSlot: r.accountSlot,
    accountStatus: r.accountStatus,
    source: r.source,
    videoId: r.ideaId,
    title: displayTitle(r, r.postTitle),
    caption: r.caption,
    metadata: r.platform === 'youtube' ? youtubeMetadataSchema.parse(r.metadata) : instagramMetadataSchema.parse(r.metadata),
    status: r.status,
    publishMethod: r.publishMethod,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    publishedVia: r.publishedVia,
    publishedUrl: r.publishedUrl,
    platformPostId: r.platformPostId,
    mediaAssetId: r.mediaAssetId,
    mediaKind: r.mediaKind,
    mediaDurationSeconds: r.mediaDuration,
    coverAssetId: r.coverAssetId,
    thumbnailUrl:
      (await thumbnailLink(app.storage, r.coverPoster ?? r.coverKey, null)) ??
      (await thumbnailLink(app.storage, r.mediaPoster, r.mediaKind === 'image' ? r.mediaKey : null)) ??
      r.platformThumbnailUrl,
    progress: r.progress,
    handedOff,
    awaitingManualPost: r.publishMethod === 'manual' && r.status === 'scheduled' && !isHeld(r) && r.scheduledAt! <= app.now(),
    plan: r.plan && { ...r.plan, scheduledAt: r.plan.scheduledAt && new Date(r.plan.scheduledAt).toISOString() },
    errorCode: r.errorCode,
    errorMessage: r.errorMessage,
    retryable: r.retryable,
    nextAttemptAt: inFlight || r.errorMessage ? (r.nextRunAt?.toISOString() ?? null) : null,
    attempts: r.attempts,
    warnings: r.warnings,
    metrics: r.metrics ? toMetrics(r.metrics) : null,
    metricsAt: r.metricsAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function selectTargets(app: App, where: PendingQuery<Row[]>, tail: PendingQuery<Row[]>): Promise<TargetDto[]> {
  const { sql } = app;
  const rows = await sql`select ${viewColumns(sql)} ${viewFrom(sql)} where ${where} ${tail}`;
  return Promise.all(rows.map((r) => toTargetDto(app, r as unknown as ViewRow)));
}

export async function listTargets(app: App, userId: string, q: TargetQuery): Promise<Page<TargetDto>> {
  const { sql } = app;
  // One timeline: a post sits at the moment it went out, or else at the moment it is planned for.
  const when = sql`coalesce(t.published_at, t.scheduled_at)`;
  const search = q.search ? `%${q.search.replace(/[%_\\]/g, '\\$&')}%` : null;
  const where = sql`
    t.user_id = ${userId}
    ${q.from ? sql`and ${when} >= ${q.from}` : sql``}
    ${q.to ? sql`and ${when} < ${q.to}` : sql``}
    ${q.platform ? sql`and t.platform = ${q.platform}` : sql``}
    ${q.accountId ? sql`and t.account_id = any(${q.accountId}::uuid[])` : sql``}
    ${q.status ? sql`and t.status = any(${q.status}::text[])` : sql``}
    ${search ? sql`and (t.title ilike ${search} or t.caption ilike ${search} or p.title ilike ${search})` : sql``}`;
  const order = {
    scheduled_asc: sql`${when} asc nulls last`,
    scheduled_desc: sql`${when} desc nulls first`,
    published_desc: sql`t.published_at desc nulls last`,
    updated_desc: sql`t.updated_at desc`,
    views_desc: sql`(n.metrics ->> 'views')::float8 desc nulls last, t.published_at desc`,
    likes_desc: sql`(n.metrics ->> 'likes')::float8 desc nulls last, t.published_at desc`,
    followers_desc: sql`(n.metrics ->> 'followers')::float8 desc nulls last, t.published_at desc`,
  }[q.sort];
  const [items, [count]] = await Promise.all([
    selectTargets(app, where, sql`order by ${order}, a.platform desc, a.slot, t.id limit ${q.limit} offset ${q.offset}`),
    sql`select count(*)::int as n from scc.post_targets t join scc.posts p on p.id = t.post_id where ${where}`,
  ]);
  return { items, total: count!.n };
}

export async function getTarget(app: App, userId: string, id: string): Promise<TargetDto> {
  const [row] = await selectTargets(app, app.sql`t.user_id = ${userId} and t.id = ${id}`, app.sql``);
  if (!row) throw notFound('Post');
  return row;
}

/** Locks the row for the rest of the transaction, so an edit and the worker cannot interleave. */
export async function lockTarget(sql: Db, userId: string, id: string): Promise<TargetRow> {
  const [row] = await sql`select ${targetColumns(sql)} from scc.post_targets t where t.id = ${id} and t.user_id = ${userId} for update`;
  if (!row) throw notFound('Post');
  return row as unknown as TargetRow;
}

export async function targetLogs(app: App, userId: string, id: string) {
  await getTarget(app, userId, id);
  const rows = await app.sql`
    select id::text, level, event, message, http_status, attempt, response, created_at
    from scc.publishing_logs where target_id = ${id} and user_id = ${userId} order by scc.publishing_logs.id desc limit 200`;
  return rows;
}
