import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql } from './db.ts';

/** Applies new files from supabase/migrations in order. Each runs in its own transaction, exactly once. */
export async function migrate(sql: Sql, dir: string): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  // The API and the worker may start together. Only one of them migrates; the other waits, then skips.
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(728341)`;
    await tx`create schema if not exists scc`;
    await tx`create table if not exists scc.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    await tx`alter table scc.schema_migrations enable row level security`;
  });
  for (const name of files) {
    const body = await readFile(path.join(dir, name), 'utf8');
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(728341)`;
      const [done] = await tx`select 1 from scc.schema_migrations where name = ${name}`;
      if (done) return;
      await tx.unsafe(body);
      await tx`insert into scc.schema_migrations (name) values (${name})`;
      applied.push(name);
    });
  }
  return applied;
}
