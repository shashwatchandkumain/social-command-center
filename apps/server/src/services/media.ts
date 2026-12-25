import {
  UPLOAD_MIME_TYPES,
  type MediaDto,
  type MediaKind,
  type MediaQuery,
  type Page,
  type UploadInit,
  type UploadSessionDto,
} from '@scc/shared';
import type { App } from '../context.ts';
import { requireStorage } from '../context.ts';
import type { Db } from '../db.ts';
import { cancelJobs } from '../jobs/queue.ts';
import { conflict, invalid, notFound } from '../lib/errors.ts';
import type { Storage } from '../storage/types.ts';

const MB = 1024 * 1024;
const LINK_TTL = 6 * 60 * 60;
const MAX_POSTER = 3 * MB;

export interface MediaRow {
  id: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  posterKey: string | null;
  status: 'uploading' | 'ready';
  uploadId: string | null;
  partSize: number | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  createdAt: Date;
  usedCount?: number;
  activeCount?: number;
}

const columns = (sql: Db) => sql`
  m.id, m.kind, m.file_name, m.mime_type, m.size_bytes, m.storage_key, m.poster_key, m.status, m.upload_id, m.part_size,
  m.duration_seconds::float8 as duration_seconds, m.width, m.height, m.created_at`;

/** Counts posts that use a file as their media or as a cover. */
const usage = (sql: Db) => sql`
  left join lateral (
    select count(*)::int as used_count,
           (count(*) filter (where t.status in ('scheduled', 'uploading', 'processing')))::int as active_count
    from scc.post_targets t join scc.posts p on p.id = t.post_id
    where t.user_id = m.user_id and (p.media_asset_id = m.id or t.cover_asset_id = m.id)
  ) u on true`;

export async function thumbnailLink(storage: Storage | null, posterKey: string | null, imageKey: string | null): Promise<string | null> {
  const key = posterKey ?? imageKey;
  return storage && key ? storage.presignGet(key, LINK_TTL) : null;
}

export async function toMediaDto(app: App, row: MediaRow): Promise<MediaDto> {
  const ready = row.status === 'ready' && app.storage;
  return {
    id: row.id,
    kind: row.kind,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    status: row.status,
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
    posterUrl: ready ? await thumbnailLink(app.storage, row.posterKey, row.kind === 'video' ? null : row.storageKey) : null,
    url: ready ? await app.storage!.presignGet(row.storageKey, LINK_TTL) : null,
    createdAt: row.createdAt.toISOString(),
    usedCount: row.usedCount ?? 0,
    activeCount: row.activeCount ?? 0,
  };
}

export async function findMedia(sql: Db, userId: string, ids: string[]): Promise<Map<string, MediaRow>> {
  if (!ids.length) return new Map();
  const rows = await sql`select ${columns(sql)} from scc.media_assets m where m.user_id = ${userId} and m.id = any(${ids}::uuid[])`;
  return new Map((rows as unknown as MediaRow[]).map((r) => [r.id, r]));
}

async function mediaById(sql: Db, userId: string, id: string): Promise<MediaRow> {
  const row = (await findMedia(sql, userId, [id])).get(id);
  if (!row) throw notFound('File');
  return row;
}

export async function getMedia(app: App, userId: string, id: string): Promise<MediaDto> {
  const file = (await getMediaByIds(app, userId, [id])).get(id);
  if (!file) throw notFound('File');
  return file;
}

export async function getMediaByIds(app: App, userId: string, ids: string[]): Promise<Map<string, MediaDto>> {
  if (!ids.length) return new Map();
  const rows = await app.sql`select ${columns(app.sql)}, u.* from scc.media_assets m ${usage(app.sql)} where m.user_id = ${userId} and m.id = any(${ids}::uuid[])`;
  return new Map(await Promise.all(rows.map(async (r): Promise<[string, MediaDto]> => [r.id, await toMediaDto(app, r as unknown as MediaRow)])));
}

export async function listMedia(app: App, userId: string, q: MediaQuery): Promise<Page<MediaDto>> {
  const { sql } = app;
  const order = {
    newest: sql`m.created_at desc`,
    oldest: sql`m.created_at asc`,
    name: sql`lower(m.file_name) asc`,
    largest: sql`m.size_bytes desc`,
  }[q.sort];
  const rows = await sql`
    select ${columns(sql)}, u.*, count(*) over ()::int as total
    from scc.media_assets m ${usage(sql)}
    where m.user_id = ${userId} and m.status = 'ready'
      ${q.kind ? sql`and m.kind = ${q.kind}` : sql``}
      ${q.search ? sql`and m.file_name ilike ${`%${q.search.replace(/[%_\\]/g, '\\$&')}%`}` : sql``}
      ${q.used ? (q.used === 'used' ? sql`and u.used_count > 0` : sql`and u.used_count = 0`) : sql``}
    order by ${order}, m.id
    limit ${q.limit} offset ${q.offset}`;
  return {
    items: await Promise.all(rows.map((r) => toMediaDto(app, r as unknown as MediaRow))),
    total: rows[0]?.total ?? 0,
  };
}

// ── Uploading ────────────────────────────────────────────────────────

const safeName = (name: string) => name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '').slice(-80) || 'file';

export async function startUpload(app: App, userId: string, input: UploadInit): Promise<UploadSessionDto & { posterUploadUrl: string }> {
  const storage = requireStorage(app);
  const natural = UPLOAD_MIME_TYPES[input.mimeType];
  if (!natural) throw invalid('unsupported_type', 'This file type is not supported. Use MP4, MOV, WebM, MKV, AVI or MPEG video, or JPEG, PNG or WebP images.');
  const kind = input.kind === 'thumbnail' && natural === 'image' ? 'thumbnail' : natural;
  const limit = app.config.MAX_UPLOAD_MB * MB;
  if (input.sizeBytes > limit) throw invalid('too_large', `This file is larger than the ${app.config.MAX_UPLOAD_MB.toLocaleString('en-US')} MB limit set on the server.`);

  // S3 allows at most 10,000 parts, so very large files use bigger ones.
  const partSize = Math.max(16 * MB, Math.ceil(input.sizeBytes / 9000 / MB) * MB);
  const id = crypto.randomUUID();
  const key = `${userId}/${id}/${safeName(input.fileName)}`;
  const uploadId = await storage.createMultipart(key, input.mimeType);
  await app.sql`
    insert into scc.media_assets (id, user_id, kind, file_name, mime_type, size_bytes, storage_key, upload_id, part_size, duration_seconds, width, height)
    values (${id}, ${userId}, ${kind}, ${input.fileName}, ${input.mimeType}, ${input.sizeBytes}, ${key}, ${uploadId}, ${partSize},
            ${input.durationSeconds ?? null}, ${input.width ?? null}, ${input.height ?? null})`;
  return {
    asset: await getMedia(app, userId, id),
    partSize,
    partCount: Math.ceil(input.sizeBytes / partSize),
    uploadedParts: [],
    posterUploadUrl: await storage.presignPut(posterKey(userId, id), 'image/jpeg'),
  };
}

const posterKey = (userId: string, id: string) => `${userId}/${id}/poster.jpg`;

async function openUpload(app: App, userId: string, id: string) {
  const row = await mediaById(app.sql, userId, id);
  if (row.status !== 'uploading' || !row.uploadId || !row.partSize) throw conflict('upload_finished', 'This upload has already finished.');
  return { row, uploadId: row.uploadId, partSize: row.partSize, storage: requireStorage(app) };
}

/** What has arrived so far, so an interrupted upload continues where it stopped. */
export async function uploadStatus(app: App, userId: string, id: string): Promise<UploadSessionDto> {
  const { row, uploadId, partSize, storage } = await openUpload(app, userId, id);
  const parts = await storage.listParts(row.storageKey, uploadId);
  return {
    asset: await toMediaDto(app, row),
    partSize,
    partCount: Math.ceil(row.sizeBytes / partSize),
    uploadedParts: parts.map((p) => p.partNumber),
  };
}

export async function signParts(app: App, userId: string, id: string, partNumbers: number[]): Promise<Record<number, string>> {
  const { row, uploadId, storage } = await openUpload(app, userId, id);
  const entries = await Promise.all(partNumbers.map(async (n) => [n, await storage.presignPart(row.storageKey, uploadId, n)] as const));
  return Object.fromEntries(entries);
}

/** Looks at the first bytes, because a file name or a browser-supplied type proves nothing. */
export function sniffKind(head: Buffer): MediaKind | null {
  const ascii = head.toString('latin1');
  if (ascii.slice(4, 8) === 'ftyp' || ['moov', 'mdat', 'wide', 'free'].includes(ascii.slice(4, 8))) return 'video';
  if (head.readUInt32BE(0) === 0x1a45dfa3) return 'video';
  if (ascii.startsWith('RIFF')) return ascii.slice(8, 12) === 'WEBP' ? 'image' : ascii.slice(8, 11) === 'AVI' ? 'video' : null;
  if (head.readUInt32BE(0) === 0x000001ba || head.readUInt32BE(0) === 0x000001b3 || head[0] === 0x47) return 'video';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image';
  if (head.readUInt32BE(0) === 0x89504e47) return 'image';
  return null;
}

export async function finishUpload(app: App, userId: string, id: string): Promise<MediaDto> {
  const { row, uploadId, partSize, storage } = await openUpload(app, userId, id);
  const parts = await storage.listParts(row.storageKey, uploadId);
  const expected = Math.ceil(row.sizeBytes / partSize);
  const received = parts.reduce((sum, p) => sum + p.size, 0);
  if (parts.length !== expected || received !== row.sizeBytes)
    throw conflict('upload_incomplete', 'Some of the file has not arrived yet. Resume the upload.', { received, expected: row.sizeBytes });
  await storage.completeMultipart(row.storageKey, uploadId, parts);

  const head = row.sizeBytes >= 16 ? await storage.getRange(row.storageKey, 0, 15) : Buffer.alloc(16);
  const actual = sniffKind(head);
  if (actual !== (row.kind === 'thumbnail' ? 'image' : row.kind)) {
    await storage.delete([row.storageKey, posterKey(userId, id)]);
    await app.sql`delete from scc.media_assets where id = ${id}`;
    throw invalid('content_mismatch', 'This file is not a valid video or image. It may be damaged, or have the wrong extension.');
  }
  const poster = await storage.head(posterKey(userId, id));
  await app.sql`
    update scc.media_assets set status = 'ready', upload_id = null, poster_key = ${poster && poster.sizeBytes <= MAX_POSTER ? posterKey(userId, id) : null}
    where id = ${id}`;
  return getMedia(app, userId, id);
}

export async function deleteMedia(app: App, userId: string, id: string, force: boolean): Promise<void> {
  const row = await mediaById(app.sql, userId, id);
  await app.sql.begin(async (sql) => {
    const active = await sql`
      select t.id, t.status from scc.post_targets t join scc.posts p on p.id = t.post_id
      where t.user_id = ${userId} and (p.media_asset_id = ${id} or t.cover_asset_id = ${id})
        and t.status in ('scheduled', 'uploading', 'processing')
      for update of t`;
    if (active.some((t) => t.status !== 'scheduled'))
      throw conflict('media_busy', 'A post is publishing with this file right now. Try again when it has finished.');
    if (active.length && !force)
      throw conflict('media_in_use', `${active.length === 1 ? 'A scheduled post uses' : `${active.length} scheduled posts use`} this file.`, { scheduled: active.length });
    for (const t of active) {
      await cancelJobs(sql, { targetId: t.id });
      await sql`update scc.post_targets set status = 'draft' where id = ${t.id}`;
    }
    await sql`delete from scc.media_assets where id = ${id}`;
  });
  const storage = requireStorage(app);
  if (row.uploadId) await storage.abortMultipart(row.storageKey, row.uploadId).catch(() => undefined);
  await storage.delete([row.storageKey, posterKey(userId, id)]).catch((err) => app.log.warn({ err, id }, 'Could not delete stored file'));
}

/** Clears uploads that were started and never finished. */
export async function purgeAbandonedUploads(app: App): Promise<void> {
  if (!app.storage) return;
  const rows = await app.sql`
    delete from scc.media_assets where status = 'uploading' and created_at < now() - interval '3 days'
    returning storage_key, upload_id`;
  for (const r of rows) if (r.uploadId) await app.storage.abortMultipart(r.storageKey, r.uploadId).catch(() => undefined);
}
