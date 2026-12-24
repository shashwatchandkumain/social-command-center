import { composeInstagramCaption, type InstagramMetadata, type Metrics } from '@scc/shared';
import { form, NetworkError, request, type HttpResult } from '../lib/http.ts';
import type { Endpoints } from './endpoints.ts';
import {
  HISTORY_LIMIT,
  PublishError,
  type DailyMetrics,
  type PlatformClient,
  type PublishContext,
  type StepResult,
  type TokenSource,
} from './types.ts';

/** Asked for by the login configuration in the Meta dashboard. The sign-in link only names that configuration. */
const SCOPES = { basic: 'instagram_basic', publish: 'instagram_content_publish' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Instagram discards an unpublished container after 24 hours. We stop trusting it a little earlier. */
export const CONTAINER_LIFETIME = 23 * HOUR;
const PROCESSING_LIMIT = 60 * MINUTE;

/** Meta's 2207xxx publishing codes, in plain words. `retry` marks the ones that can clear up by themselves. */
const SUBCODE: Record<number, { code: string; message: string; retry?: boolean }> = {
  2207001: { code: 'platform_unavailable', message: 'Instagram had a server problem. Trying again shortly.', retry: true },
  2207003: { code: 'media_fetch_timeout', message: 'Instagram took too long to download the media. Trying again shortly.', retry: true },
  2207004: { code: 'image_too_large', message: 'Instagram rejected the image because it is over 8 MB.' },
  2207005: { code: 'media_format', message: 'Instagram rejected this media format. Images must be JPEG.' },
  2207009: { code: 'aspect_ratio', message: 'Instagram rejected the shape of this image. Use between 4:5 and 1.91:1.' },
  2207010: { code: 'caption_too_long', message: 'Instagram rejected the caption: it is over 2,200 characters, 30 hashtags or 20 mentions.' },
  2207020: { code: 'container_expired', message: 'The media expired before it was published. Preparing it again.', retry: true },
  2207023: { code: 'media_format', message: 'Instagram rejected this media type.' },
  2207026: { code: 'media_format', message: 'Instagram rejected this media format. Use an MP4 or MOV with H.264 or HEVC video and AAC audio.' },
  2207027: { code: 'not_ready', message: 'Instagram was still preparing the media. Trying again shortly.', retry: true },
  2207032: { code: 'container_failed', message: 'Instagram could not create the post. Trying again shortly.', retry: true },
  2207042: { code: 'daily_limit', message: 'This account has reached its Instagram publishing limit for the last 24 hours. Trying again later.', retry: true },
  2207050: { code: 'account_restricted', message: 'This Instagram account is restricted. Open the Instagram app to fix it.' },
  2207051: { code: 'blocked', message: 'Instagram blocked this action to protect its community.' },
  2207052: { code: 'media_unreachable', message: 'Media URL is not accessible to Instagram. Check that the storage bucket allows signed links.', retry: true },
  2207053: { code: 'upload_failed', message: 'Instagram could not process the upload. Trying again shortly.', retry: true },
  2207057: { code: 'cover_offset', message: 'The chosen cover frame is outside the video.' },
};

interface GraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
  is_transient?: boolean;
}

export function toInstagramError(res: HttpResult, now: Date): PublishError {
  const error = (res.body as { error?: GraphError } | null)?.error ?? {};
  const base = { httpStatus: res.status, response: res.body };
  const known = SUBCODE[error.error_subcode ?? 0];
  if (known)
    return new PublishError(known.code, known.message, {
      ...base,
      retryable: known.retry,
      retryAt: known.code === 'daily_limit' ? new Date(now.getTime() + HOUR) : undefined,
    });
  if (error.code === 190 || res.status === 401) {
    const expired = error.error_subcode === 463 || error.error_subcode === 467;
    return new PublishError('auth_expired', 'Instagram connection expired. Reconnect your account.', {
      ...base,
      accountStatus: expired ? 'token_expired' : 'reauth_required',
    });
  }
  if (error.code === 10 || (error.code !== undefined && error.code >= 200 && error.code < 300))
    return new PublishError('permission_missing', 'Instagram has not granted permission to publish. Reconnect and allow every permission.', {
      ...base,
      accountStatus: 'publishing_unavailable',
    });
  if (res.status === 429 || [4, 17, 32, 613, 80002].includes(error.code ?? 0))
    return new PublishError('rate_limited', 'Instagram asked us to slow down. Trying again shortly.', {
      ...base,
      retryable: true,
      retryAt: new Date(now.getTime() + 15 * MINUTE),
    });
  if (res.status >= 500 || error.is_transient || error.code === 1 || error.code === 2)
    return new PublishError('platform_unavailable', 'Instagram is having trouble right now. Trying again shortly.', { ...base, retryable: true });
  return new PublishError('rejected', `Instagram rejected the request: ${error.error_user_msg ?? error.message ?? `HTTP ${res.status}`}`, base);
}

const offline = (err: unknown) =>
  err instanceof NetworkError
    ? new PublishError('network', 'Could not reach Instagram. Trying again shortly.', { retryable: true, cause: err })
    : err;

interface MediaNode {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}

export function createInstagram(cfg: { appId: string; appSecret: string; configId: string; version: string; endpoints: Endpoints }) {
  const { endpoints: at } = cfg;
  const graph = `${at.metaGraph}/${cfg.version}`;

  async function call<T>(token: TokenSource, path: string, init: RequestInit = {}): Promise<T> {
    let res: HttpResult;
    try {
      res = await request(`${graph}/${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${await token()}` } });
    } catch (err) {
      throw offline(err);
    }
    if (res.status >= 200 && res.status < 300) return res.body as T;
    throw toInstagramError(res, new Date());
  }

  // ── Publishing ────────────────────────────────────────────────────

  async function checkAllowance(ctx: PublishContext): Promise<void> {
    const res = await call<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number } }> }>(
      ctx.token,
      `${ctx.platformAccountId}/content_publishing_limit?fields=quota_usage,config`,
    );
    const used = res.data?.[0]?.quota_usage;
    const total = res.data?.[0]?.config?.quota_total;
    if (used !== undefined && total !== undefined && used >= total)
      throw new PublishError('daily_limit', `This account has used all ${total} API posts Instagram allows in 24 hours. Trying again later.`, {
        retryable: true,
        retryAt: new Date(ctx.now().getTime() + HOUR),
        response: res,
      });
  }

  async function createContainer(ctx: PublishContext): Promise<void> {
    if (!ctx.storage.isPublic)
      throw new PublishError('media_unreachable', 'Media URL is not accessible to Instagram. The storage bucket is on a private address.');
    await checkAllowance(ctx);
    const meta = ctx.target.metadata as InstagramMetadata;
    const link = await ctx.storage.presignGet(ctx.media.storageKey, 24 * 60 * 60);
    const isVideo = ctx.media.kind === 'video';
    const fields: Record<string, string> = isVideo ? { video_url: link } : { image_url: link };
    if (meta.mediaType === 'STORIES') fields.media_type = 'STORIES';
    else fields.caption = composeInstagramCaption(ctx.target.caption, meta.hashtags);
    if (meta.mediaType === 'IMAGE' && meta.altText) fields.alt_text = meta.altText;
    if (meta.mediaType === 'REELS') {
      fields.media_type = 'REELS';
      fields.share_to_feed = String(meta.shareToFeed);
      if (ctx.cover) fields.cover_url = await ctx.storage.presignGet(ctx.cover.storageKey, 24 * 60 * 60);
      else if (meta.coverFrameMs !== null) fields.thumb_offset = String(meta.coverFrameMs);
    }
    await ctx.save({ status: 'uploading', progress: null });
    const { id } = await call<{ id: string }>(ctx.token, `${ctx.platformAccountId}/media`, form(fields));
    await ctx.save({ status: 'processing', state: { containerId: id, containerAt: ctx.now().toISOString() } });
    await ctx.log('info', 'container_created', 'Instagram accepted the media and is processing it.', { id }, 200);
  }

  const containerStatus = (ctx: PublishContext) =>
    call<{ status_code: string; status?: string }>(ctx.token, `${ctx.state.containerId}?fields=status_code,status`);

  async function describe(ctx: PublishContext, mediaId: string): Promise<StepResult> {
    // The post is live at this point, so a failed lookup must not count as a failed post.
    const node = await call<MediaNode>(ctx.token, `${mediaId}?fields=id,permalink,timestamp`).catch(() => null);
    return {
      kind: 'done',
      platformPostId: mediaId,
      url: node?.permalink ?? null,
      publishedAt: node?.timestamp ? new Date(node.timestamp) : ctx.now(),
    };
  }

  /** The container is published but we never learned the post id. Find it instead of posting again. */
  async function recover(ctx: PublishContext): Promise<StepResult> {
    const meta = ctx.target.metadata as InstagramMetadata;
    const edge = meta.mediaType === 'STORIES' ? 'stories' : 'media';
    const since = Date.parse(ctx.state.publishRequestedAt ?? '') - 2 * MINUTE;
    const caption = composeInstagramCaption(ctx.target.caption, meta.hashtags);
    const { data = [] } = await call<{ data?: MediaNode[] }>(
      ctx.token,
      `${ctx.platformAccountId}/${edge}?fields=id,caption,permalink,timestamp&limit=10`,
    );
    const match = data.find((m) => Date.parse(m.timestamp) >= since && (edge === 'stories' || (m.caption ?? '') === caption));
    await ctx.log('info', 'publish_recovered', 'Instagram had already published this post. It was not sent again.');
    if (match) return describe(ctx, match.id);
    await ctx.save({ warning: 'Instagram confirmed the post but did not say where it is. The link will be missing.' });
    return { kind: 'done', platformPostId: `container:${ctx.state.containerId}`, url: null, publishedAt: ctx.now() };
  }

  async function publish(ctx: PublishContext): Promise<StepResult> {
    if (!ctx.state.containerId) {
      await createContainer(ctx);
      return { kind: 'wait', until: new Date(ctx.now().getTime() + (ctx.media.kind === 'video' ? 15_000 : 3_000)) };
    }
    const now = ctx.now().getTime();
    const age = now - Date.parse(ctx.state.containerAt ?? '');
    const { status_code: code, status } = await containerStatus(ctx);

    if (code === 'PUBLISHED') return recover(ctx);
    if (code === 'EXPIRED' || (code === 'FINISHED' && age > CONTAINER_LIFETIME)) {
      await ctx.save({ state: {} });
      throw new PublishError('container_expired', SUBCODE[2207020]!.message, { retryable: true });
    }
    if (code === 'ERROR') {
      // The numeric code only appears inside the status text.
      const known = SUBCODE[Number(/\b(2207\d{3})\b/.exec(status ?? '')?.[1])];
      await ctx.save({ state: {} });
      throw new PublishError(known?.code ?? 'processing_failed', known?.message ?? 'Instagram could not process this media.', {
        retryable: known?.retry,
        response: { status_code: code, status },
      });
    }
    if (code !== 'FINISHED') {
      if (age > PROCESSING_LIMIT) {
        await ctx.save({ state: {} });
        throw new PublishError('processing_timeout', 'Instagram is taking too long to process this media. Trying again.', { retryable: true });
      }
      return { kind: 'wait', until: new Date(now + Math.min(MINUTE, Math.max(10_000, age / 3))) };
    }

    if (!ctx.state.containerReady) {
      await ctx.save({ state: { ...ctx.state, containerReady: true } });
      await ctx.log('info', 'container_ready', 'Media is ready on Instagram.');
    }
    if (now < ctx.target.scheduledAt.getTime()) return { kind: 'wait', until: ctx.target.scheduledAt };

    // Written down first. If the answer is lost, the container's own status tells us what happened.
    await ctx.save({ state: { ...ctx.state, publishRequestedAt: ctx.now().toISOString() } });
    const { id } = await call<{ id: string }>(ctx.token, `${ctx.platformAccountId}/media_publish`, form({ creation_id: ctx.state.containerId! }));
    await ctx.save({ platformPostId: id });
    return describe(ctx, id);
  }

  // ── Connection ────────────────────────────────────────────────────

  async function setup<T>(path: string, params: Record<string, string>): Promise<T> {
    const res = await request(`${graph}/${path}?${new URLSearchParams(params)}`).catch((err) => Promise.reject(offline(err)));
    if (res.status === 200) return res.body as T;
    const reason = (res.body as { error?: GraphError } | null)?.error?.message;
    throw new PublishError('oauth_failed', `Meta did not accept the sign-in. ${reason ? `It says: ${reason}` : 'Please try connecting again.'}`, {
      httpStatus: res.status,
      response: res.body,
    });
  }

  interface TokenFacts {
    scopes?: string[];
    /** Seconds since 1970, or 0 for a token that does not expire. */
    expires_at?: number;
    granular_scopes?: Array<{ scope: string; target_ids?: string[] }>;
  }
  const inspect = async (token: string) =>
    (await setup<{ data?: TokenFacts }>('debug_token', { input_token: token, access_token: `${cfg.appId}|${cfg.appSecret}` })).data ?? {};

  /** The accounts ticked on Meta's screen. The token itself belongs to Meta's system user, not to one account. */
  async function sharedAccounts(token: TokenSource): Promise<string[]> {
    const { data = [] } = await call<{ data?: Array<{ id: string }> }>(token, 'me/assigned_instagram_accounts?fields=id&limit=100');
    if (data.length) return data.map((a) => String(a.id));
    // This list has been seen empty for accounts the token can read. The token's own details name them too.
    const { granular_scopes: scopes = [] } = await inspect(await token());
    return scopes.find((s) => s.scope === SCOPES.basic)?.target_ids?.map(String) ?? [];
  }

  const client = {
    platform: 'instagram' as const,

    authorizeUrl: ({ state, redirectUri }) =>
      `${at.metaDialog}?${new URLSearchParams({
        client_id: cfg.appId,
        config_id: cfg.configId,
        redirect_uri: redirectUri,
        response_type: 'code',
        prompt: 'login',
        state,
      })}`,

    async exchangeCode({ code, redirectUri }) {
      const { access_token: accessToken } = await setup<{ access_token: string }>('oauth/access_token', {
        client_id: cfg.appId,
        client_secret: cfg.appSecret,
        redirect_uri: redirectUri,
        code,
      });
      const { scopes = [], expires_at: expires } = await inspect(accessToken);
      return { accessToken, refreshToken: null, expiresAt: expires ? new Date(expires * 1000) : null, scopes };
    },

    // One sign-in can serve both accounts, and taking it back would cut off the other one too.
    // Deleting our copy of the token is what disconnects this account.
    async revoke() {},

    missingScopes: (granted) => Object.values(SCOPES).filter((s) => !granted.includes(s)),

    async profile(token, { id: known, taken }) {
      let id = known;
      if (taken) {
        const shared = await sharedAccounts(token);
        if (!shared.length)
          throw new PublishError(
            'no_account_shared',
            'Meta did not share any Instagram account with this app. Check that the account is professional and belongs to your business portfolio, then connect again and tick it.',
          );
        id = shared.find((x) => x === known) ?? shared.find((x) => !taken.includes(x)) ?? shared[0]!;
      }
      const me = await call<{ username: string; name?: string; profile_picture_url?: string; followers_count?: number }>(
        token,
        `${id}?fields=username,name,profile_picture_url,followers_count`,
      ).catch((err: unknown) => {
        if (err instanceof PublishError && err.code === 'rejected')
          throw new PublishError('account_not_shared', 'Meta no longer shares this Instagram account with the app. Reconnect it, and tick every account on Meta’s screen.', {
            httpStatus: err.httpStatus,
            response: err.response,
            accountStatus: 'reauth_required',
          });
        throw err;
      });
      return {
        platformAccountId: id!,
        name: me.name || me.username,
        username: `@${me.username}`,
        avatarUrl: me.profile_picture_url ?? null,
        profileUrl: `https://www.instagram.com/${me.username}/`,
        // Meta shares no other kind here.
        accountType: 'Professional account',
        followersCount: me.followers_count ?? null,
        publishBlocker: null,
        metadata: {},
      };
    },

    publish,

    async history(token, { platformAccountId }, { all }) {
      const fields = 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count';
      const nodes: MediaNode[] = [];
      let after: string | undefined;
      do {
        const page = await call<{ data?: MediaNode[]; paging?: { cursors?: { after?: string }; next?: string } }>(
          token,
          `${platformAccountId}/media?fields=${fields}&limit=50${after ? `&after=${encodeURIComponent(after)}` : ''}`,
        );
        nodes.push(...(page.data ?? []));
        after = page.paging?.next ? page.paging.cursors?.after : undefined;
      } while (all && after && nodes.length < HISTORY_LIMIT);

      // Insights take a request per post. If Instagram has had enough while reading old ones, those keep their likes and comments.
      const insights: Array<Partial<Metrics>> = [];
      for (let i = 0; i < nodes.length; i += 5) {
        try {
          insights.push(...(await Promise.all(nodes.slice(i, i + 5).map((m) => postInsights(token, m)))));
        } catch (err) {
          if (i < 50) throw err;
          break;
        }
      }
      return nodes.map((m, i) => ({
        platformPostId: m.id,
        title: (m.caption ?? '').split('\n')[0]!.slice(0, 120) || 'Instagram post',
        caption: m.caption ?? '',
        url: m.permalink ?? null,
        thumbnailUrl: m.thumbnail_url ?? (m.media_type === 'VIDEO' ? null : (m.media_url ?? null)),
        publishedAt: new Date(m.timestamp),
        details: { kind: m.media_product_type === 'REELS' ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carousel' : m.media_type === 'VIDEO' ? 'Video' : m.media_type === 'IMAGE' ? 'Photo' : undefined },
        metrics: { likes: m.like_count ?? null, comments: m.comments_count ?? null, ...insights[i] },
      }));
    },

    async daily(token, platformAccountId, from, to) {
      const out: DailyMetrics[] = [];
      for (let day = Date.parse(from); day <= Date.parse(to); day += 24 * HOUR) {
        const q = new URLSearchParams({
          metric: 'reach,views,likes,comments,shares,saves,total_interactions',
          period: 'day',
          metric_type: 'total_value',
          since: String(day / 1000),
          until: String(day / 1000 + 24 * 60 * 60),
        });
        const res = await call<InsightsReply>(token, `${platformAccountId}/insights?${q}`);
        out.push({ date: new Date(day).toISOString().slice(0, 10), metrics: readInsights(res) });
      }
      return out;
    },
  } satisfies PlatformClient;

  type InsightsReply = { data?: Array<{ name: string; total_value?: { value?: number }; values?: Array<{ value?: number }> }> };
  const METRIC: Record<string, keyof Metrics> = {
    reach: 'reach',
    views: 'views',
    likes: 'likes',
    comments: 'comments',
    shares: 'shares',
    saves: 'saves',
    saved: 'saves',
    total_interactions: 'interactions',
    follows: 'followers',
    profile_visits: 'profileVisits',
    ig_reels_avg_watch_time: 'avgViewSeconds',
  };
  function readInsights(res: InsightsReply): Partial<Metrics> {
    const out: Partial<Metrics> = {};
    for (const m of res.data ?? []) {
      const key = METRIC[m.name];
      const value = m.total_value?.value ?? m.values?.[0]?.value;
      // Instagram counts watch time in milliseconds.
      if (key && value !== undefined) out[key] = key === 'avgViewSeconds' ? value / 1000 : value;
    }
    return out;
  }
  async function postInsights(token: TokenSource, m: MediaNode): Promise<Partial<Metrics>> {
    const basic = 'views,reach,saved,shares,total_interactions';
    // One number that does not fit the kind of post makes Instagram refuse them all. Follows are not given for Reels.
    const extra = m.media_product_type === 'REELS' ? 'ig_reels_avg_watch_time' : 'follows,profile_visits';
    for (const metric of [`${basic},${extra}`, basic]) {
      try {
        return readInsights(await call<InsightsReply>(token, `${m.id}/insights?metric=${metric}`));
      } catch (err) {
        if (!(err instanceof PublishError && err.code === 'rejected')) throw err;
      }
    }
    // Some posts have no insights, for example those from before the account turned professional.
    return {};
  }

  return client;
}
export type InstagramClient = ReturnType<typeof createInstagram>;
