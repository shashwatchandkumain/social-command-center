import type { App } from '../context.ts';
import { platformClient } from '../context.ts';
import type { Db } from '../db.ts';
import { PublishError, type TokenSet, type TokenSource } from '../platforms/types.ts';
import type { Platform } from '@scc/shared';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export async function storeTokens(app: App, sql: Db, accountId: string, userId: string, tokens: TokenSet): Promise<void> {
  await sql`
    insert into scc.oauth_tokens (account_id, user_id, access_token_enc, refresh_token_enc, access_expires_at, scopes, last_refreshed_at)
    values (${accountId}, ${userId}, ${app.vault.encrypt(tokens.accessToken, accountId)},
            ${tokens.refreshToken ? app.vault.encrypt(tokens.refreshToken, accountId) : null},
            ${tokens.expiresAt}, ${tokens.scopes}, ${app.now()})
    on conflict (account_id) do update set
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = coalesce(excluded.refresh_token_enc, scc.oauth_tokens.refresh_token_enc),
      access_expires_at = excluded.access_expires_at,
      scopes = case when excluded.scopes = '{}' then scc.oauth_tokens.scopes else excluded.scopes end,
      last_refreshed_at = excluded.last_refreshed_at`;
}

export async function readTokens(app: App, accountId: string): Promise<{ accessToken: string; refreshToken: string | null } | null> {
  const [row] = await app.sql`select access_token_enc, refresh_token_enc from scc.oauth_tokens where account_id = ${accountId}`;
  if (!row) return null;
  return {
    accessToken: app.vault.decrypt(row.accessTokenEnc, accountId),
    refreshToken: row.refreshTokenEnc ? app.vault.decrypt(row.refreshTokenEnc, accountId) : null,
  };
}

/**
 * Hands out a valid access token and renews it when needed.
 *
 * The row is locked while renewing, so two jobs for the same account never renew at once.
 */
export function tokenSource(app: App, account: { id: string; userId: string; platform: Platform }): TokenSource {
  const name = account.platform === 'youtube' ? 'YouTube' : 'Instagram';
  let last = '';
  return async (force = false) => {
    const client = platformClient(app, account.platform);
    return app.sql.begin(async (sql) => {
      const [row] = await sql`
        select access_token_enc, refresh_token_enc, access_expires_at, last_refreshed_at
        from scc.oauth_tokens where account_id = ${account.id} for update`;
      if (!row)
        throw new PublishError('not_connected', `This ${name} account is not connected. Reconnect it to publish.`, { accountStatus: 'reauth_required' });
      const accessToken = app.vault.decrypt(row.accessTokenEnc, account.id);
      const now = app.now().getTime();
      const expiresAt: number = row.accessExpiresAt?.getTime() ?? Infinity;
      const age = now - row.lastRefreshedAt.getTime();

      let due: boolean;
      if (account.platform === 'youtube') {
        // `force` means the platform just rejected `last`. If another job already replaced it, use the new one.
        due = expiresAt - now < 5 * MINUTE || (force && accessToken === last);
      } else {
        if (expiresAt <= now)
          throw new PublishError('auth_expired', 'Instagram connection expired. Reconnect your account.', { accountStatus: 'token_expired' });
        // Instagram tokens last 60 days and can be extended once they are a day old. Weekly keeps a wide margin.
        due = age > 7 * DAY;
      }
      if (!due) return (last = accessToken);

      try {
        const next = await client.refresh({
          accessToken,
          refreshToken: row.refreshTokenEnc ? app.vault.decrypt(row.refreshTokenEnc, account.id) : null,
        });
        await storeTokens(app, sql, account.id, account.userId, next);
        return (last = next.accessToken);
      } catch (err) {
        // An early renewal can fail harmlessly while the current token still works.
        if (account.platform === 'instagram' && err instanceof PublishError && err.retryable) return (last = accessToken);
        throw err;
      }
    });
  };
}
