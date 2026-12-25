import { videoKey, type IdeaDto, type IdeaInput, type IdeaPatch, type ImportedDto, type Platform, type UploadMark, type VideoDetails, type VideoInput } from '@scc/shared';
import type { Db, Sql } from '../db.ts';
import { invalid, notFound } from '../lib/errors.ts';
import { sameName } from '../lib/names.ts';
import { cluesOf, likeness, uploadWords } from '../lib/same-video.ts';

/** Far more than anyone keeps, and few enough to show at once. */
const MOST = 500;
type Row = Omit<IdeaDto, 'uploads'>;
interface Account {
  id: string;
  platform: Platform;
  label: string;
  username: string | null;
}
interface Post {
  id: string;
  accountId: string;
  title: string;
  caption: string;
  at: Date;
  kind: 'published' | 'scheduled' | 'planned';
}

const columns = (sql: Db) => sql`id, title, notes, stage, series, part, channel, hidden, details, created_at, updated_at`;
const accountsOf = async (sql: Db, userId: string) => (await sql`select id, platform, label, username from scc.social_accounts where user_id = ${userId} order by platform desc, slot`) as unknown as Account[];

export async function listIdeas(sql: Db, userId: string): Promise<IdeaDto[]> {
  const rows = (await sql`select ${columns(sql)} from scc.ideas where user_id = ${userId} order by created_at desc, id`) as unknown as Row[];
  return withUploads(sql, userId, rows);
}

/** Adds where each video is up. What the user said counts first. Otherwise a post of the same name on the calendar settles it. */
async function withUploads(sql: Db, userId: string, rows: Row[]): Promise<IdeaDto[]> {
  if (!rows.some((r) => r.series)) return rows.map((r) => ({ ...r, uploads: [] }));
  const [accounts, said, posts] = await Promise.all([
    accountsOf(sql, userId),
    sql`select idea_id, account_id, state from scc.idea_uploads where user_id = ${userId}`,
    sql`
      select t.id, t.account_id, coalesce(nullif(t.title, ''), case when p.source = 'app' then p.title else '' end) as title, left(t.caption, 600) as caption, coalesce(t.published_at, t.scheduled_at) as at,
             case when t.status = 'published' then 'published' when t.platform_post_id is not null or t.publish_method = 'auto' then 'scheduled' else 'planned' end as kind
      from scc.post_targets t join scc.posts p on p.id = t.post_id
      where t.user_id = ${userId} and t.status in ('published', 'scheduled', 'uploading', 'processing') and coalesce(t.published_at, t.scheduled_at) is not null
      order by coalesce(t.published_at, t.scheduled_at) desc limit 3000`,
  ]);
  const states = new Map(said.map((s) => [`${s.ideaId} ${s.accountId}`, s.state as UploadMark['state']]));
  const found = recognise(rows.filter((r) => r.series), posts as unknown as Post[]);
  return rows.map((r) => ({
    ...r,
    uploads: !r.series
      ? []
      : accounts.map((a) => {
          const key = `${r.id} ${a.id}`;
          const post = found.get(key);
          const state = states.get(key) ?? (post && post.kind !== 'planned' ? 'done' : 'todo');
          return { accountId: a.id, state, post: post ? { id: post.id, at: post.at.toISOString(), kind: post.kind } : null };
        }),
  }));
}

/** Pairs videos with posts, surest first. A post belongs to one video, and a video has one post on an account. */
function recognise(videos: Row[], posts: Post[]): Map<string, Post> {
  const clues = videos.map((v) => ({ id: v.id, clues: cluesOf(v.title, v.details) }));
  const pairs = posts.flatMap((post) => {
    const words = uploadWords(post);
    return clues.map((v) => ({ key: `${v.id} ${post.accountId}`, post, score: likeness(v.clues, words) })).filter((p) => p.score > 0);
  });
  const rank = { published: 0, scheduled: 1, planned: 2 };
  pairs.sort((a, b) => b.score - a.score || rank[a.post.kind] - rank[b.post.kind]);
  const found = new Map<string, Post>();
  const used = new Set<string>();
  for (const { key, post } of pairs) {
    if (used.has(post.id) || found.has(key)) continue;
    used.add(post.id);
    found.set(key, post);
  }
  return found;
}

export async function addIdea(sql: Db, userId: string, input: IdeaInput): Promise<IdeaDto> {
  const [row] = await sql`
    insert into scc.ideas (user_id, title, notes, stage)
    select ${userId}, ${input.title}, ${input.notes}, ${input.stage} where (select count(*) from scc.ideas where user_id = ${userId}) < ${MOST}
    returning ${columns(sql)}`;
  if (!row) throw full();
  return { ...(row as unknown as Row), uploads: [] };
}
const full = () => invalid('too_many_ideas', `There is room for ${MOST} ideas and videos. Delete some old ones first.`);

export async function changeIdea(sql: Db, userId: string, id: string, patch: IdeaPatch): Promise<IdeaDto> {
  const { title, notes, stage, series, part, hidden } = patch;
  const [row] = await sql`
    update scc.ideas set title = coalesce(${title ?? null}, title), notes = coalesce(${notes ?? null}, notes), stage = coalesce(${stage ?? null}, stage),
      series = coalesce(${series ?? null}, series), part = ${part === undefined ? sql`part` : part}, hidden = coalesce(${hidden ?? null}, hidden)
    where id = ${id} and user_id = ${userId} returning ${columns(sql)}`;
  if (!row) throw notFound('Idea');
  return (await withUploads(sql, userId, [row as unknown as Row]))[0]!;
}

export async function deleteIdea(sql: Db, userId: string, id: string): Promise<void> {
  const rows = await sql`delete from scc.ideas where id = ${id} and user_id = ${userId} returning id`;
  if (!rows.length) throw notFound('Idea');
}

export async function markUploads(sql: Db, userId: string, { ids, accountId, state }: UploadMark): Promise<{ marked: number }> {
  const rows = await sql`
    insert into scc.idea_uploads (idea_id, account_id, user_id, state)
    select i.id, a.id, ${userId}, ${state} from scc.ideas i join scc.social_accounts a on a.id = ${accountId} and a.user_id = i.user_id
    where i.user_id = ${userId} and i.id in ${sql(ids)}
    on conflict (idea_id, account_id) do update set state = excluded.state, changed_at = now()
    returning idea_id`;
  if (!rows.length) throw notFound('Video');
  return { marked: rows.length };
}

const TEXTS = ['version', 'seconds', 'youtubeTitle', 'otherTitles', 'description', 'tags', 'comment', 'caption', 'script'] as const;

/** Adds new videos and fills in what changed. It never deletes one, and never touches what the user ticked. */
export async function importVideos(db: Sql, userId: string, all: VideoInput[]): Promise<ImportedDto> {
  const videos = [...new Map(all.map((v) => [keyOf(v), v])).values()];
  return db.begin(async (sql) => {
    // Two imports at once would each add the same videos.
    await sql`select pg_advisory_xact_lock(hashtext(${`ideas:${userId}`}))`;
    const accounts = await accountsOf(sql, userId);
    const known = new Map(((await sql`select ${columns(sql)} from scc.ideas where user_id = ${userId}`) as unknown as Row[]).map((r) => [videoKey({ ...r, name: r.title }), r]));
    if (known.size + videos.filter((v) => !known.has(keyOf(v))).length > MOST) throw full();
    const out: ImportedDto = { added: 0, changed: 0, same: 0 };
    // One moment for all would leave their order open.
    const start = Date.now();
    for (const [i, v] of videos.entries()) {
      const key = keyOf(v);
      const old = known.get(key);
      const given = Object.fromEntries(TEXTS.filter((k) => v[k] !== undefined).map((k) => [k, v[k]])) as VideoDetails;
      const next = {
        title: v.name,
        series: old?.series || seriesOf(v),
        part: v.part ?? old?.part ?? null,
        channel: v.channel ?? old?.channel ?? '',
        stage: v.stage ?? old?.stage ?? 'idea',
        notes: old?.notes || (v.notes ?? ''),
        details: { ...old?.details, ...given },
      };
      let id = old?.id;
      if (!old) {
        [{ id }] = (await sql`
          insert into scc.ideas (user_id, title, series, part, channel, stage, notes, details, created_at)
          values (${userId}, ${next.title}, ${next.series}, ${next.part}, ${next.channel}, ${next.stage}, ${next.notes}, ${sql.json(next.details)}, ${new Date(start - i)}) returning id`) as unknown as [{ id: string }];
        out.added++;
        // A horror video has no business on the gaming channel.
        const own = next.channel ? accounts.filter((a) => sameName([next.channel], [a.label, a.username])) : [];
        if (own.length) for (const a of accounts) if (!own.includes(a)) await say(sql, userId, id!, a.id, 'skip');
      } else if (Object.entries(next).some(([k, value]) => stable(value) !== stable(old[k as keyof typeof next]))) {
        await sql`
          update scc.ideas set title = ${next.title}, series = ${next.series}, part = ${next.part}, channel = ${next.channel}, stage = ${next.stage}, notes = ${next.notes}, details = ${sql.json(next.details)}
          where id = ${old.id}`;
        out.changed++;
      } else out.same++;
      for (const a of accounts) if (v.uploaded?.includes(a.platform) && next.channel && sameName([next.channel], [a.label, a.username])) await say(sql, userId, id!, a.id, 'done');
    }
    return out;
  });
}

const seriesOf = (v: VideoInput) => v.series || 'Single videos';
const keyOf = (v: VideoInput) => videoKey({ ...v, series: seriesOf(v) });
const stable = (v: unknown) => JSON.stringify(v, v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort() : undefined);
const say = (sql: Db, userId: string, ideaId: string, accountId: string, state: 'done' | 'skip') =>
  sql`insert into scc.idea_uploads (idea_id, account_id, user_id, state) values (${ideaId}, ${accountId}, ${userId}, ${state}) on conflict do nothing`;
