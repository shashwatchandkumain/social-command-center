import { youtubeMetadataSchema, type MeDto, type SettingsPatch, type UserSettings } from '@scc/shared';
import type { Row } from 'postgres';
import type { App } from '../context.ts';
import type { Db } from '../db.ts';

const SLOTS = [
  { platform: 'youtube', slot: 1, label: 'YouTube Channel 1' },
  { platform: 'youtube', slot: 2, label: 'YouTube Channel 2' },
  { platform: 'instagram', slot: 1, label: 'Instagram Account 1' },
  { platform: 'instagram', slot: 2, label: 'Instagram Account 2' },
];

/** First visit: creates the profile, default settings and the four account slots. Safe to repeat. */
export async function ensureUser(app: App, user: { id: string; email: string }): Promise<void> {
  await app.sql.begin(async (sql) => {
    const [created] = await sql`
      insert into scc.users (id, email, display_name)
      values (${user.id}, ${user.email}, ${user.email.split('@')[0]!})
      on conflict (id) do update set email = excluded.email where scc.users.email <> excluded.email
      returning (xmax = 0) as inserted`;
    if (!created?.inserted) return;
    await sql`insert into scc.user_settings (user_id) values (${user.id}) on conflict do nothing`;
    for (const s of SLOTS)
      await sql`
        insert into scc.social_accounts (user_id, platform, slot, label)
        values (${user.id}, ${s.platform}, ${s.slot}, ${s.label}) on conflict do nothing`;
  });
}

const settingsColumns = (sql: Db) => sql`
  s.timezone, s.theme, s.week_starts_on, s.default_time, s.reminder_minutes, s.youtube_lead_minutes, s.late_grace_hours,
  s.youtube_defaults, s.notification_prefs`;
function toSettings(row: Row | undefined): UserSettings {
  const { tags: _tags, ...defaults } = youtubeMetadataSchema.parse(row?.youtubeDefaults ?? {});
  return { ...(row as unknown as UserSettings), youtubeDefaults: defaults };
}
export async function getSettings(sql: Db, userId: string): Promise<UserSettings> {
  const [row] = await sql`select ${settingsColumns(sql)} from scc.user_settings s where s.user_id = ${userId}`;
  return toSettings(row);
}

export async function updateSettings(app: App, userId: string, patch: SettingsPatch): Promise<UserSettings> {
  const { youtubeDefaults, notificationPrefs, ...plain } = patch;
  const { sql } = app;
  await sql.begin(async (tx) => {
    if (Object.keys(plain).length) await tx`update scc.user_settings set ${tx(plain)} where user_id = ${userId}`;
    if (youtubeDefaults)
      await tx`update scc.user_settings set youtube_defaults = ${JSON.stringify(youtubeDefaults)}::text::jsonb where user_id = ${userId}`;
    if (notificationPrefs)
      await tx`update scc.user_settings set notification_prefs = notification_prefs || ${JSON.stringify(notificationPrefs)}::text::jsonb where user_id = ${userId}`;
  });
  return getSettings(sql, userId);
}

/** Every page waits for this, so a known user takes one query. */
export async function getMe(app: App, user: { id: string; email: string }): Promise<MeDto> {
  const { sql } = app;
  const find = () => sql`
    select u.id, u.email, u.display_name, ${settingsColumns(sql)}
    from scc.users u join scc.user_settings s on s.user_id = u.id where u.id = ${user.id}`;
  let [row] = await find();
  if (row?.email !== user.email) {
    await ensureUser(app, user);
    [row] = await find();
  }
  const { id, email, displayName, ...settings } = row!;
  return { user: { id, email, displayName }, settings: toSettings(settings), sandbox: app.config.sandbox };
}

export async function updateProfile(app: App, user: { id: string; email: string }, displayName: string): Promise<MeDto> {
  await app.sql`update scc.users set display_name = ${displayName} where id = ${user.id}`;
  return getMe(app, user);
}
