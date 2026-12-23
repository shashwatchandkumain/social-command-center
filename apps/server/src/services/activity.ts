import type { NotificationType } from '@scc/shared';
import type { Db } from '../db.ts';
import { redact } from '../lib/redact.ts';

export interface LogEntry {
  userId: string;
  targetId?: string | null;
  accountId?: string | null;
  jobId?: string | null;
  level?: 'info' | 'warn' | 'error';
  event: string;
  message: string;
  httpStatus?: number | null;
  attempt?: number | null;
  response?: unknown;
}

export async function writeLog(sql: Db, e: LogEntry): Promise<void> {
  await sql`
    insert into scc.publishing_logs (user_id, target_id, account_id, job_id, level, event, message, http_status, attempt, response)
    values (${e.userId}, ${e.targetId ?? null}, ${e.accountId ?? null}, ${e.jobId ?? null}, ${e.level ?? 'info'}, ${e.event},
            ${e.message}, ${e.httpStatus ?? null}, ${e.attempt ?? null},
            ${e.response === undefined ? null : JSON.stringify(redact(e.response))}::text::jsonb)`;
}

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string;
  targetId?: string | null;
  accountId?: string | null;
  /** The same key never notifies twice. */
  dedupeKey: string;
}

/** Delivery channels. Email can be added here later without touching any caller. */
type Channel = (sql: Db, n: NotifyInput) => Promise<void>;
const inApp: Channel = async (sql, n) => {
  await sql`
    insert into scc.notifications (user_id, type, title, body, target_id, account_id, dedupe_key)
    select ${n.userId}, ${n.type}, ${n.title}, ${n.body ?? ''}, ${n.targetId ?? null}, ${n.accountId ?? null}, ${n.dedupeKey}
    from scc.user_settings s
    where s.user_id = ${n.userId} and coalesce((s.notification_prefs ->> ${n.type})::boolean, true)
    on conflict (user_id, dedupe_key) do nothing`;
};
const channels: Channel[] = [inApp];

export async function notify(sql: Db, n: NotifyInput): Promise<void> {
  for (const send of channels) await send(sql, n);
}
