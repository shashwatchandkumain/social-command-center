import type { IdeaDto, IdeaInput, IdeaPatch } from '@scc/shared';
import type { Db } from '../db.ts';
import { invalid, notFound } from '../lib/errors.ts';

const columns = (sql: Db) => sql`id, title, notes, stage, created_at, updated_at`;
/** Far more than anyone keeps, and few enough to show at once. */
const MOST = 500;

export async function listIdeas(sql: Db, userId: string): Promise<IdeaDto[]> {
  return (await sql`select ${columns(sql)} from scc.ideas where user_id = ${userId} order by created_at desc, id`) as unknown as IdeaDto[];
}

export async function addIdea(sql: Db, userId: string, input: IdeaInput): Promise<IdeaDto> {
  const [row] = await sql`
    insert into scc.ideas (user_id, title, notes, stage)
    select ${userId}, ${input.title}, ${input.notes}, ${input.stage} where (select count(*) from scc.ideas where user_id = ${userId}) < ${MOST}
    returning ${columns(sql)}`;
  if (!row) throw invalid('too_many_ideas', `There is room for ${MOST} ideas. Delete some old ones first.`);
  return row as unknown as IdeaDto;
}

export async function changeIdea(sql: Db, userId: string, id: string, patch: IdeaPatch): Promise<IdeaDto> {
  const [row] = await sql`
    update scc.ideas set title = coalesce(${patch.title ?? null}, title), notes = coalesce(${patch.notes ?? null}, notes), stage = coalesce(${patch.stage ?? null}, stage)
    where id = ${id} and user_id = ${userId} returning ${columns(sql)}`;
  if (!row) throw notFound('Idea');
  return row as unknown as IdeaDto;
}

export async function deleteIdea(sql: Db, userId: string, id: string): Promise<void> {
  const rows = await sql`delete from scc.ideas where id = ${id} and user_id = ${userId} returning id`;
  if (!rows.length) throw notFound('Idea');
}
