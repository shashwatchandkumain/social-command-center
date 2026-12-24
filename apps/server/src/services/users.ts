import { youtubeMetadataSchema, type MeDto, type SettingsPatch, type UserSettings } from '@scc/shared';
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

export async function getSettings(sql: Db, userId: string): Promise<UserSettings> {
  const [row] = await sql`
    select timezone, theme, week_starts_on, default_time, reminder_minutes, youtube_lead_minutes, late_grace_hours,
           youtube_defaults, notification_prefs
    from scc.user_settings where user_id = ${userId}`;
  const { tags: _tags, ...defaults } = youtubeMetadataSchema.parse(row?.youtubeDefaults ?? {});
  return { ...(row as unknown as UserSettings), youtubeDefaults: defaults };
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

export async function getMe(app: App, userId: string): Promise<MeDto> {
  const [user] = await app.sql`select id, email, display_name from scc.users where id = ${userId}`;
  return {
    user: user as unknown as MeDto['user'],
    settings: await getSettings(app.sql, userId),
    sandbox: app.config.sandbox,
  };
}

export async function updateProfile(app: App, userId: string, displayName: string): Promise<MeDto> {
  await app.sql`update scc.users set display_name = ${displayName} where id = ${userId}`;
  return getMe(app, userId);
}
