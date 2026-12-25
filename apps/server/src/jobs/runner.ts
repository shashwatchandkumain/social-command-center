import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { App } from '../context.ts';
import { notify } from '../services/activity.ts';
import { purgeAbandonedUploads } from '../services/media.ts';
import { sendRecaps } from '../services/news.ts';
import { deliver } from '../services/push.ts';
import { displayTitle } from '../services/targets.ts';
import { runPublishJob } from './publisher.ts';
import { claimJob, extendLease, LEASE_SECONDS, scheduleSync, type Job } from './queue.ts';
import { runSyncJob } from './sync.ts';

const POLL_MS = 2_000;
const CONCURRENCY = 3;

export interface Worker {
  stop: () => Promise<void>;
}

/** Runs one job to its next resting point, keeping its lease alive meanwhile. */
export async function runJob(app: App, job: Job, shutdown?: AbortSignal): Promise<void> {
  const lease = new AbortController();
  const beat = setInterval(() => {
    extendLease(app.sql, job, app.now()).then(
      (held) => held || lease.abort(),
      (err) => app.log.warn({ err, jobId: job.id }, 'Could not extend job lease'),
    );
  }, (LEASE_SECONDS * 1000) / 4);
  try {
    if (job.kind === 'publish') await runPublishJob(app, job, shutdown ? AbortSignal.any([shutdown, lease.signal]) : lease.signal);
    else await runSyncJob(app, job);
  } finally {
    clearInterval(beat);
  }
}

/** Claims and runs everything that is due. Used by tests; the worker loop does the same continuously. */
export async function drain(app: App, limit = 50): Promise<number> {
  let ran = 0;
  while (ran < limit) {
    const job = await claimJob(app.sql, 'drain', app.now());
    if (!job) break;
    await runJob(app, job);
    ran += 1;
  }
  return ran;
}

export function startWorker(app: App): Worker {
  const id = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const stopping = new AbortController();
  const running = new Set<Promise<void>>();
  let lastMinute = 0;

  async function loop(): Promise<void> {
    while (!stopping.signal.aborted) {
      let claimed = false;
      try {
        if (Date.now() - lastMinute > 60_000) {
          lastMinute = Date.now();
          await everyMinute(app, id);
        }
        while (running.size < CONCURRENCY && !stopping.signal.aborted) {
          const job = await claimJob(app.sql, id, app.now());
          if (!job) break;
          claimed = true;
          const task: Promise<void> = runJob(app, job, stopping.signal)
            .catch((err) => app.log.error({ err, jobId: job.id }, 'Job crashed; it will be picked up again when its lease ends'))
            .then(() => deliver(app))
            .catch((err) => app.log.warn({ err }, 'Could not send notifications'))
            .finally(() => running.delete(task));
          running.add(task);
        }
      } catch (err) {
        // The database being briefly away must not end the scheduler.
        app.log.error({ err }, 'Scheduler loop error');
      }
      if (!claimed) await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  const done = loop();
  app.log.info({ worker: id }, 'Scheduler started');
  return {
    async stop() {
      stopping.abort();
      await done;
      await Promise.allSettled(running);
      await app.sql`delete from scc.worker_heartbeats where worker_id = ${id}`.catch(() => undefined);
    },
  };
}

export async function everyMinute(app: App, workerId: string): Promise<void> {
  const { sql } = app;
  await sql`
    insert into scc.worker_heartbeats (worker_id, last_seen_at) values (${workerId}, now())
    on conflict (worker_id) do update set last_seen_at = now()`;
  await sql`delete from scc.worker_heartbeats where last_seen_at < now() - interval '1 day'`;
  await remindUpcoming(app);
  await reviveOrphans(app);
  await purgeAbandonedUploads(app);
  await sendRecaps(app);
  await deliver(app);
}

export async function remindUpcoming(app: App): Promise<void> {
  const now = app.now();
  const rows = await app.sql`
    select t.id, t.user_id, t.account_id, t.scheduled_at, a.label, t.platform, t.title, t.caption, p.title as post_title,
           t.publish_method = 'manual' and t.platform_post_id is null as by_hand
    from scc.post_targets t
    join scc.posts p on p.id = t.post_id
    join scc.social_accounts a on a.id = t.account_id
    join scc.user_settings s on s.user_id = t.user_id
    where t.status in ('scheduled', 'uploading', 'processing')
      and t.scheduled_at > ${now} and t.scheduled_at <= ${now}::timestamptz + make_interval(mins => s.reminder_minutes)
      -- Not for something scheduled only moments ago: the user already knows.
      and t.updated_at < t.scheduled_at - make_interval(mins => s.reminder_minutes)`;
  for (const r of rows) {
    const minutes = Math.max(1, Math.round((r.scheduledAt.getTime() - now.getTime()) / 60_000));
    await notify(app.sql, {
      userId: r.userId,
      type: 'post_approaching',
      title: `“${displayTitle({ platform: r.platform, title: r.title, caption: r.caption }, r.postTitle)}” ${r.byHand ? 'is planned' : 'goes out'} in ${minutes} minute${minutes === 1 ? '' : 's'}`,
      body: `On ${r.label}.`,
      targetId: r.id,
      accountId: r.accountId,
      dedupeKey: `soon:${r.id}:${r.scheduledAt.toISOString()}`,
    });
  }
}

/** Safety net: a scheduled post must always have a live job, and a connected account a sync job. */
export async function reviveOrphans(app: App): Promise<void> {
  const revived = await app.sql`
    insert into scc.scheduled_jobs (user_id, kind, target_id, run_at)
    select t.user_id, 'publish', t.id, greatest(t.scheduled_at, now())
    from scc.post_targets t
    where (t.status in ('uploading', 'processing') or (t.status = 'scheduled' and t.reminded_at is null and t.platform_post_id is null))
      and t.updated_at < now() - interval '5 minutes'
      and not exists (select 1 from scc.scheduled_jobs j where j.target_id = t.id and j.status in ('pending', 'running'))
    on conflict do nothing returning target_id`;
  if (revived.length) app.log.warn({ targets: revived.map((r) => r.targetId) }, 'Restored missing publishing jobs');

  const idle = await app.sql`
    select id, user_id from scc.social_accounts a where status <> 'disconnected'
      and not exists (select 1 from scc.scheduled_jobs j where j.account_id = a.id and j.status in ('pending', 'running'))`;
  for (const a of idle) await scheduleSync(app.sql, a.userId, a.id, app.now());
}
