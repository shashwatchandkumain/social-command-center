import { ACCOUNT_STATUS_LABEL, PLATFORM_NAME, type AccountDto, type AccountStatus, type Platform } from '@scc/shared';
import type { App } from '../context.ts';
import { platformClient, redirectUri } from '../context.ts';
import type { Db } from '../db.ts';
import { cancelJobs, scheduleSync } from '../jobs/queue.ts';
import { randomToken, sha256, sha256Base64Url } from '../lib/crypto.ts';
import { AppError, conflict, invalid, notFound } from '../lib/errors.ts';
import { PublishError, type ProfileInfo } from '../platforms/types.ts';
import { notify, writeLog } from './activity.ts';
import { dropHeld } from './imports.ts';
import { readTokens, storeTokens, tokenSource } from './tokens.ts';

export interface AccountRow {
  id: string;
  userId: string;
  platform: Platform;
  slot: number;
  label: string;
  status: AccountStatus;
  statusReason: string | null;
  platformAccountId: string | null;
  metadata: Record<string, unknown>;
  historyReadAt: Date | null;
  followersCount: number | null;
}

export async function listAccounts(sql: Db, userId: string, now: Date): Promise<AccountDto[]> {
  const rows = await sql`
    select a.id, a.platform, a.slot, a.label, a.status, a.status_reason, a.name, a.username, a.avatar_url, a.profile_url,
           a.account_type, a.followers_count, a.connected_at, a.last_synced_at, a.analytics_note,
           -- Google access tokens renew by themselves, so only Instagram's expiry means anything to a person.
           case when a.platform = 'instagram' then t.access_expires_at end as token_expires_at,
           count(p.id) filter (where p.status in ('scheduled', 'uploading', 'processing'))::int as scheduled_count,
           count(p.id) filter (where p.status = 'published')::int as published_count,
           min(p.scheduled_at) filter (where p.status in ('scheduled', 'uploading', 'processing') and p.scheduled_at > ${now}) as next_scheduled_at
    from scc.social_accounts a
    left join scc.oauth_tokens t on t.account_id = a.id
    left join scc.post_targets p on p.account_id = a.id
    where a.user_id = ${userId}
    group by a.id, t.access_expires_at
    order by a.platform desc, a.slot`;
  return JSON.parse(JSON.stringify(rows)) as AccountDto[];
}

export async function getAccount(sql: Db, userId: string, id: string): Promise<AccountRow> {
  const [row] = await sql`
    select id, user_id, platform, slot, label, status, status_reason, platform_account_id, metadata, history_read_at, followers_count::int as followers_count
    from scc.social_accounts where id = ${id} and user_id = ${userId}`;
  if (!row) throw notFound('Account');
  return row as unknown as AccountRow;
}

export async function addAccountSlot(sql: Db, userId: string, platform: Platform, label?: string): Promise<void> {
  const noun = platform === 'youtube' ? 'YouTube Channel' : 'Instagram Account';
  await sql`
    insert into scc.social_accounts (user_id, platform, slot, label)
    select ${userId}, ${platform}, n, coalesce(${label || null}::text, ${noun} || ' ' || n)
    from (select coalesce(max(slot), 0) + 1 as n from scc.social_accounts where user_id = ${userId} and platform = ${platform}) s`;
}

export async function renameAccount(sql: Db, userId: string, id: string, label: string): Promise<void> {
  const rows = await sql`update scc.social_accounts set label = ${label} where id = ${id} and user_id = ${userId} returning id`;
  if (!rows.length) throw notFound('Account');
}

export async function removeAccountSlot(app: App, userId: string, id: string): Promise<void> {
  const account = await getAccount(app.sql, userId, id);
  if (account.status !== 'disconnected') throw conflict('still_connected', 'Disconnect this account before removing its slot.');
  const [used] = await app.sql`select count(*)::int as n from scc.post_targets p join scc.posts o on o.id = p.post_id where p.account_id = ${id} and o.source = 'app'`;
  if (used!.n > 0) throw conflict('slot_in_use', `This slot still has ${used!.n} posts. Delete them first, or keep the slot for its history.`);
  await app.sql.begin(async (sql) => {
    await sql`delete from scc.posts where source = 'imported' and id in (select post_id from scc.post_targets where account_id = ${id})`;
    await sql`delete from scc.social_accounts where id = ${id} and user_id = ${userId}`;
  });
}

// ── Connecting ───────────────────────────────────────────────────────

const STATE_TTL_MINUTES = 15;

/** Builds the consent link. The state value is random, stored hashed, tied to this user and slot, and works once. */
export async function startConnect(app: App, userId: string, accountId: string): Promise<{ url: string }> {
  const account = await getAccount(app.sql, userId, accountId);
  const client = platformClient(app, account.platform);
  const state = randomToken();
  const verifier = randomToken(48);
  await app.sql`delete from scc.oauth_states where expires_at < now()`;
  await app.sql`
    insert into scc.oauth_states (state_hash, user_id, account_id, platform, code_verifier_enc, expires_at)
    values (${sha256(state)}, ${userId}, ${accountId}, ${account.platform}, ${app.vault.encrypt(verifier, accountId)},
            now() + make_interval(mins => ${STATE_TTL_MINUTES}))`;
  return {
    url: client.authorizeUrl({ state, redirectUri: redirectUri(app.config, account.platform), codeChallenge: sha256Base64Url(verifier) }),
  };
}

export async function completeConnect(
  app: App,
  userId: string,
  platform: Platform,
  input: { code: string; state: string },
): Promise<{ accountId: string; name: string; status: AccountStatus; statusReason: string | null }> {
  // Deleting while reading is what makes the state single-use.
  const [pending] = await app.sql`
    delete from scc.oauth_states where state_hash = ${sha256(input.state)} and user_id = ${userId} and platform = ${platform}
    returning account_id, code_verifier_enc, expires_at > now() as fresh`;
  if (!pending?.fresh)
    throw new AppError(400, 'invalid_state', 'This connection link has expired or was already used. Start again from the Accounts page.');

  const client = platformClient(app, platform);
  const account = await getAccount(app.sql, userId, pending.accountId);
  const name = PLATFORM_NAME[platform];
  let tokens, profile: ProfileInfo;
  try {
    tokens = await client.exchangeCode({
      code: input.code,
      redirectUri: redirectUri(app.config, platform),
      codeVerifier: app.vault.decrypt(pending.codeVerifierEnc, account.id),
    });
    const { accessToken } = tokens;
    const others = await app.sql`
      select platform_account_id as id from scc.social_accounts
      where user_id = ${userId} and platform = ${platform} and platform_account_id is not null and id <> ${account.id}`;
    profile = await client.profile(async () => accessToken, { id: account.platformAccountId, taken: others.map((o) => o.id as string) });
  } catch (err) {
    if (err instanceof PublishError) {
      await writeLog(app.sql, { userId, accountId: account.id, level: 'error', event: 'connect_failed', message: err.message, httpStatus: err.httpStatus, response: err.response });
      throw invalid(err.code, err.message);
    }
    throw err;
  }

  const [other] = await app.sql`
    select label, status from scc.social_accounts
    where user_id = ${userId} and platform = ${platform} and platform_account_id = ${profile.platformAccountId} and id <> ${account.id}`;
  if (other?.status === 'disconnected')
    throw conflict('already_connected', `${profile.name} belongs to the slot “${other.label}”, which keeps its history. Reconnect it there.`);
  if (other)
    throw conflict(
      'already_connected',
      `${profile.name} is already connected as “${other.label}”. ${platform === 'youtube' ? 'On the Google screen, choose the other account or brand channel.' : 'On Meta’s screen, tick the other account as well.'}`,
    );

  if (account.platformAccountId && account.platformAccountId !== profile.platformAccountId) {
    const [used] = await app.sql`select 1 from scc.post_targets p join scc.posts o on o.id = p.post_id where p.account_id = ${account.id} and o.source = 'app' limit 1`;
    if (used)
      throw conflict('different_account', `You signed in as ${profile.name}, but “${account.label}” has posts from a different ${name} account. Sign in with that account, or add a new slot for this one.`);
    // The slot is being reused for another channel, so the old channel's imported history goes.
    await app.sql`delete from scc.posts where source = 'imported' and id in (select post_id from scc.post_targets where account_id = ${account.id})`;
    await app.sql`delete from scc.analytics_snapshots where account_id = ${account.id}`;
    await app.sql`delete from scc.reach_reports where account_id = ${account.id}`;
  }

  const missing = client.missingScopes(tokens.scopes);
  const blocker = missing.length
    ? `You did not allow publishing on the ${name} screen. Reconnect and tick every permission.`
    : profile.publishBlocker;
  const status: AccountStatus = blocker ? 'publishing_unavailable' : 'connected';
  await app.sql.begin(async (sql) => {
    await storeTokens(app, sql, account.id, userId, tokens);
    await saveProfile(sql, account.id, profile);
    await sql`
      update scc.social_accounts
      set status = ${status}, status_reason = ${blocker}, connected_at = ${app.now()}, analytics_note = null
      where id = ${account.id}`;
    await writeLog(sql, { userId, accountId: account.id, event: 'account_connected', message: `${profile.name} connected.` });
    await sql`delete from scc.notifications where account_id = ${account.id} and type = 'account_reauth' and read_at is null`;
    await scheduleSync(sql, userId, account.id, app.now());
  });
  return { accountId: account.id, name: profile.name, status, statusReason: blocker };
}

/** A slot nobody has named goes by its real name, and keeps following it. A name chosen by hand stays. */
export async function saveProfile(sql: Db, accountId: string, p: ProfileInfo): Promise<void> {
  await sql`
    update scc.social_accounts set
      label = case when label ~ '^(YouTube Channel|Instagram Account) [0-9]+$' or label = left(case platform when 'instagram' then coalesce(username, name) else name end, 60)
        then left(case platform when 'instagram' then coalesce(${p.username}, ${p.name}) else ${p.name} end, 60) else label end,
      platform_account_id = ${p.platformAccountId}, name = ${p.name}, username = ${p.username}, avatar_url = ${p.avatarUrl},
      profile_url = ${p.profileUrl}, account_type = ${p.accountType}, followers_count = ${p.followersCount},
      metadata = ${JSON.stringify(p.metadata)}::text::jsonb
    where id = ${accountId}`;
}

export async function disconnect(app: App, userId: string, id: string): Promise<{ affected: number }> {
  const account = await getAccount(app.sql, userId, id);
  const tokens = await readTokens(app, id).catch(() => null);
  if (tokens && app[account.platform]) await app[account.platform]!.revoke(tokens);
  return app.sql.begin(async (sql) => {
    await sql`delete from scc.oauth_tokens where account_id = ${id}`;
    await cancelJobs(sql, { accountId: id });
    // Without the connection nothing says whether these are still going to happen.
    await dropHeld(sql, account, [], app.now());
    await sql`update scc.social_accounts set status = 'disconnected', status_reason = null, analytics_note = null, history_read_at = null where id = ${id}`;
    await writeLog(sql, { userId, accountId: id, event: 'account_disconnected', message: `${account.label} disconnected.` });
    const [pending] = await sql`select count(*)::int as n from scc.post_targets where account_id = ${id} and status = 'scheduled' and publish_method = 'auto'`;
    return { affected: pending!.n as number };
  });
}

/** Asks the platform right now whether this connection still works. */
export async function checkAccount(app: App, userId: string, id: string): Promise<AccountStatus> {
  const account = await getAccount(app.sql, userId, id);
  if (account.status === 'disconnected') return 'disconnected';
  try {
    const profile = await platformClient(app, account.platform).profile(tokenSource(app, account), { id: account.platformAccountId });
    await saveProfile(app.sql, id, profile);
    const [row] = await app.sql`select scopes from scc.oauth_tokens where account_id = ${id}`;
    const canPublish = !profile.publishBlocker && platformClient(app, account.platform).missingScopes(row?.scopes ?? []).length === 0;
    if (canPublish) {
      await app.sql`update scc.social_accounts set status = 'connected', status_reason = null where id = ${id}`;
      return 'connected';
    }
    return 'publishing_unavailable';
  } catch (err) {
    if (!(err instanceof PublishError)) throw err;
    if (err.accountStatus) {
      await flagAccount(app, app.sql, account, err);
      return err.accountStatus;
    }
    throw invalid(err.code, err.message);
  }
}

/** Marks an account as needing attention and tells the user once per day. */
export async function flagAccount(
  app: App,
  sql: Db,
  account: Pick<AccountRow, 'id' | 'userId' | 'label'>,
  err: PublishError,
): Promise<void> {
  const status = err.accountStatus;
  if (!status) return;
  const rows = await sql`
    update scc.social_accounts set status = ${status}, status_reason = ${err.message}
    where id = ${account.id} and status <> 'disconnected' returning id`;
  if (!rows.length) return;
  await notify(sql, {
    userId: account.userId,
    type: 'account_reauth',
    title: `${account.label}: ${ACCOUNT_STATUS_LABEL[status]}`,
    body: `${err.message} Scheduled posts for this account cannot go out until then.`,
    accountId: account.id,
    dedupeKey: `reauth:${account.id}:${app.now().toISOString().slice(0, 10)}`,
  });
}
