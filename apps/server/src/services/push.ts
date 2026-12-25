import type { NotificationType, PushDevice } from '@scc/shared';
import type { App } from '../context.ts';
import type { Db } from '../db.ts';
import { newPushKeys, type PushKeys, type PushMessage, type PushResult } from '../lib/push.ts';

const KEY = 'web-push';
/** Pleasant to know, but not at night. */
const CAN_WAIT: NotificationType[] = ['post_hit', 'milestone', 'weekly_recap'];
const DEVICES_EACH = 10;

/** The server makes its own pair the first time. The private half is stored encrypted and never leaves the server. */
export async function pushKeys(app: App): Promise<PushKeys> {
  const { sql, vault } = app;
  const read = async () => {
    const [row] = await sql`select value_enc from scc.server_keys where name = ${KEY}`;
    if (!row) return null;
    try {
      return JSON.parse(vault.decrypt(row.valueEnc, KEY)) as PushKeys;
    } catch {
      // The encryption key was replaced. Browsers are tied to the old pair, so they have to be asked again.
      await sql.begin(async (tx) => {
        await tx`delete from scc.server_keys where name = ${KEY} and value_enc = ${row.valueEnc}`;
        await tx`delete from scc.push_devices`;
      });
      return null;
    }
  };
  const known = await read();
  if (known) return known;
  await sql`insert into scc.server_keys (name, value_enc) values (${KEY}, ${vault.encrypt(JSON.stringify(newPushKeys()), KEY)}) on conflict do nothing`;
  return (await read())!;
}

async function send(app: App, device: PushDevice, message: PushMessage, urgent: boolean): Promise<PushResult> {
  const result = await app.push(device, message, await pushKeys(app), { urgent });
  if (result === 'gone') await app.sql`delete from scc.push_devices where endpoint = ${device.endpoint}`;
  if (result === 'failed') app.log.warn({ host: new URL(device.endpoint).host }, 'A notification could not be delivered');
  return result;
}

/** Remembers a browser and greets it at once, which shows that it works. */
export async function addDevice(app: App, userId: string, { quiet, ...device }: PushDevice & { quiet: boolean }): Promise<boolean> {
  const { endpoint, keys } = device;
  await app.sql.begin(async (sql) => {
    await sql`
      insert into scc.push_devices (user_id, endpoint, p256dh, auth) values (${userId}, ${endpoint}, ${keys.p256dh}, ${keys.auth})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()`;
    await sql`delete from scc.push_devices where id in (select id from scc.push_devices where user_id = ${userId} order by created_at desc offset ${DEVICES_EACH})`;
  });
  if (quiet) return false;
  return (await send(app, device, { title: 'Notifications are on', body: 'Reminders to post and good news will show up like this.', url: '/', tag: 'welcome' }, true)) === 'sent';
}

export async function removeDevice(sql: Db, userId: string, endpoint: string): Promise<void> {
  await sql`delete from scc.push_devices where user_id = ${userId} and endpoint = ${endpoint}`;
}

/** Sends what is new to the user's devices. Each row is claimed first, so nothing is sent twice. */
export async function deliver(app: App): Promise<void> {
  const { sql } = app;
  const rows = await sql`
    update scc.notifications n set pushed_at = now()
    from (
      select n.id from scc.notifications n join scc.user_settings s on s.user_id = n.user_id
      where n.pushed_at is null
        and (n.type <> all(${CAN_WAIT}::text[]) or extract(hour from ${app.now()}::timestamptz at time zone s.timezone) between 9 and 21)
      order by n.created_at limit 50 for update of n skip locked
    ) next
    where n.id = next.id
    returning n.id, n.user_id, n.type, n.title, n.body, n.target_id, n.account_id,
      -- After an outage nobody wants a pile of old reminders.
      n.read_at is null and n.created_at > now() - case when n.type = any(${CAN_WAIT}::text[]) then interval '14 hours' else interval '30 minutes' end as fresh`;
  const fresh = rows.filter((r) => r.fresh);
  if (!fresh.length) return;
  const devices = await sql`select user_id, endpoint, p256dh, auth from scc.push_devices where user_id = any(${[...new Set(fresh.map((r) => r.userId))]}::uuid[])`;
  await Promise.all(
    devices.flatMap((d) =>
      fresh
        .filter((n) => n.userId === d.userId)
        .map((n) =>
          send(
            app,
            { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
            { title: String(n.title).slice(0, 200), body: String(n.body).slice(0, 600), url: linkOf(n.type, n.targetId, n.accountId), tag: n.id },
            !CAN_WAIT.includes(n.type),
          ),
        ),
    ),
  );
}

const linkOf = (type: NotificationType, targetId: string | null, accountId: string | null) =>
  targetId ? `/?post=${targetId}` : type === 'account_reauth' ? '/accounts' : type === 'weekly_recap' ? '/analytics' : accountId ? `/channels/${accountId}` : '/';
