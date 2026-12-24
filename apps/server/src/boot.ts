import type { Server } from 'node:http';
import type { App } from './context.ts';
import { migrate } from './migrations.ts';
import { MIGRATIONS_DIR } from './paths.ts';
import { createSetupServer } from './server.ts';

/** What to fix, in words. Details go to the log only, because the setup page is public. */
export function databaseProblem(err: unknown): string | null {
  const code = String((err as { code?: unknown }).code ?? '');
  if (['ENOTFOUND', 'EAI_AGAIN', 'EINVAL'].includes(code)) return 'This database address does not exist. Copy the “Session pooler” address from Supabase again, and check for special characters in the password.';
  if (['28P01', '28000', 'XX000', 'SASL_SIGNATURE_MISMATCH'].includes(code)) return 'The database refused this user or password. Check the password inside the address.';
  if (['3F000', '42704'].includes(code)) return 'This is not the database of a Supabase project. Copy the address from Supabase.';
  if (code === '3D000') return 'There is no database with this name.';
  if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', '57P03', '53300'].includes(code))
    return 'The database does not answer. If it is starting up, wait a moment. If not, check this address. Supabase needs its “Session pooler” address on hosts without IPv6.';
  return null;
}

/**
 * Waits until the database answers and is up to date. Meanwhile visitors see the setup page with the reason,
 * and the server recovers by itself when the database comes back.
 */
export async function prepareDatabase(app: App, setupPage?: { port: number; webDir?: string }): Promise<void> {
  let page: Server | null = null;
  let shown = '';
  for (;;) {
    try {
      if (app.config.AUTO_MIGRATE) {
        const applied = await migrate(app.sql, MIGRATIONS_DIR);
        if (applied.length) app.log.info({ applied }, 'Database updated');
      } else await app.sql`select 1`;
      if (page) await new Promise<void>((done) => (page!.close(() => done()), page!.closeAllConnections()));
      return;
    } catch (err) {
      const problem = databaseProblem(err);
      if (!problem) throw err;
      app.log.error({ err: { code: (err as { code?: string }).code, message: (err as Error).message } }, 'Cannot use the database yet. Trying again in 5 seconds');
      if (setupPage && problem !== shown) {
        const next = createSetupServer([{ name: 'DATABASE_URL', problem }], setupPage.webDir);
        if (page) await new Promise<void>((done) => (page!.close(() => done()), page!.closeAllConnections()));
        page = next.listen(setupPage.port, (err) => {
          if (err) throw err;
        });
        shown = problem;
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
