import type { Db } from '../db.ts';

export interface Job {
  id: string;
  userId: string;
  kind: 'publish' | 'sync_account';
  targetId: string | null;
  accountId: string | null;
  runAt: Date;
  attempts: number;
  maxAttempts: number;
  leaseToken: string;
  startedAt: Date | null;
}

export const LEASE_SECONDS = 120;

/**
 * Creates the job for a target, or moves the one it already has. Runs inside the caller's
 * transaction, so a post and its job are saved together or not at all.
 */
export async function schedulePublish(sql: Db, userId: string, targetId: string, runAt: Date): Promise<void> {
  // Sent together. The connection runs them in this order.
  await Promise.all([
    cancelJobs(sql, { targetId }),
    sql`insert into scc.scheduled_jobs (user_id, kind, target_id, run_at) values (${userId}, 'publish', ${targetId}, ${runAt})`,
  ]);
}

/** Leaves an existing job alone unless the new time is earlier. */
export async function scheduleSync(sql: Db, userId: string, accountId: string, runAt: Date): Promise<void> {
  await sql`
    insert into scc.scheduled_jobs (user_id, kind, account_id, run_at, max_attempts)
    values (${userId}, 'sync_account', ${accountId}, ${runAt}, 4)
    on conflict (account_id) where status in ('pending', 'running') and account_id is not null
    do update set run_at = least(scc.scheduled_jobs.run_at, excluded.run_at) where scc.scheduled_jobs.status = 'pending'`;
}

export async function cancelJobs(sql: Db, by: { targetId: string } | { accountId: string }): Promise<void> {
  const where = 'targetId' in by ? sql`target_id = ${by.targetId}` : sql`account_id = ${by.accountId}`;
  await sql`
    update scc.scheduled_jobs set status = 'cancelled', finished_at = now(), lease_token = null, locked_until = null
    where ${where} and status in ('pending', 'running')`;
}

/**
 * Takes the next due job. SKIP LOCKED lets several workers run side by side, and a job whose
 * worker died becomes claimable again when its lease runs out.
 */
export async function claimJob(sql: Db, workerId: string, now: Date): Promise<Job | null> {
  const [row] = await sql`
    update scc.scheduled_jobs j
    set status = 'running', locked_by = ${workerId}, lease_token = gen_random_uuid(),
        locked_until = ${now}::timestamptz + make_interval(secs => ${LEASE_SECONDS}), started_at = coalesce(j.started_at, ${now})
    where j.id = (
      select id from scc.scheduled_jobs
      where (status = 'pending' and run_at <= ${now}) or (status = 'running' and locked_until < ${now})
      -- Posts before background syncing.
      order by (kind = 'sync_account'), run_at
      for update skip locked limit 1
    )
    returning id, user_id, kind, target_id, account_id, run_at, attempts, max_attempts, lease_token, started_at`;
  return (row as unknown as Job | undefined) ?? null;
}

/** False when the job was cancelled, or taken over by another worker. */
export async function extendLease(sql: Db, job: Job, now: Date): Promise<boolean> {
  const rows = await sql`
    update scc.scheduled_jobs set locked_until = ${now}::timestamptz + make_interval(secs => ${LEASE_SECONDS})
    where id = ${job.id} and lease_token = ${job.leaseToken} and status = 'running' returning id`;
  return rows.length === 1;
}

type Outcome =
  | { status: 'succeeded' }
  | { status: 'failed'; error: string }
  | { status: 'pending'; runAt: Date; attempts: number; error?: string };

/** Only the worker holding the lease can finish a job. */
export async function finishJob(sql: Db, job: Job, outcome: Outcome): Promise<boolean> {
  const done = outcome.status !== 'pending';
  const rows = await sql`
    update scc.scheduled_jobs set
      status = ${outcome.status},
      run_at = ${outcome.status === 'pending' ? outcome.runAt : job.runAt},
      attempts = ${outcome.status === 'pending' ? outcome.attempts : job.attempts},
      last_error = ${'error' in outcome ? (outcome.error ?? null) : null},
      finished_at = ${done ? sql`now()` : null},
      lease_token = null, locked_by = null, locked_until = null
    where id = ${job.id} and lease_token = ${job.leaseToken} and status = 'running' returning id`;
  return rows.length === 1;
}

const BACKOFF_MINUTES = [1, 3, 10, 30, 60];
export function backoff(attempt: number, now: Date): Date {
  const minutes = BACKOFF_MINUTES[Math.min(attempt - 1, BACKOFF_MINUTES.length - 1)]!;
  // A little randomness stops several failed posts from retrying in the same instant.
  return new Date(now.getTime() + minutes * 60_000 * (1 + Math.random() * 0.1));
}
