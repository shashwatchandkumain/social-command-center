import { isYoutubeShort, type Metrics, type YoutubeMetadata } from '@scc/shared';
import { Duration } from 'luxon';
import { form, NetworkError, request, type HttpResult } from '../lib/http.ts';
import type { Endpoints } from './endpoints.ts';
import {
  HISTORY_LIMIT,
  PublishError,
  type HistoryItem,
  type PlatformClient,
  type PublishContext,
  type ReachReport,
  type StepResult,
  type TokenSet,
  type TokenSource,
} from './types.ts';

const SCOPE = {
  // Upload, thumbnails, and changing the release time of a video that is already uploaded.
  manage: 'https://www.googleapis.com/auth/youtube.force-ssl',
  analytics: 'https://www.googleapis.com/auth/yt-analytics.readonly',
};

/** YouTube requires chunks in multiples of 256 KiB. 8 MiB keeps memory use low on small servers. */
const CHUNK = 8 * 1024 * 1024;
const MINUTE = 60_000;
const PROCESSING_LIMIT = 24 * 60 * MINUTE;
/** How long YouTube gets to show the requested visibility before we call it a problem. */
const PRIVACY_GRACE = 10 * MINUTE;

const FAILURE: Record<string, string> = {
  conversion: 'YouTube could not convert this video.',
  invalidFile: 'YouTube says this is not a valid video file.',
  emptyFile: 'YouTube received an empty file.',
  tooSmall: 'YouTube says the file is too small.',
  codec: 'YouTube does not support this video codec.',
  uploadAborted: 'The upload to YouTube was cut off.',
};
const REJECTION: Record<string, string> = {
  copyright: 'YouTube rejected the video for copyright infringement.',
  inappropriate: 'YouTube rejected the video as inappropriate content.',
  duplicate: 'YouTube rejected the video because this channel already has it.',
  termsOfUse: 'YouTube rejected the video for breaking its terms of use.',
  uploaderAccountSuspended: 'YouTube has suspended this channel.',
  uploaderAccountClosed: 'This YouTube channel is closed.',
  length: 'The video is too long for this channel. Verify the channel at youtube.com/verify to upload more than 15 minutes.',
  claim: 'YouTube blocked the video because of a content owner claim.',
  trademark: 'YouTube rejected the video for trademark infringement.',
  legal: 'YouTube rejected the video for a legal reason.',
};
const BAD_REQUEST: Record<string, string> = {
  invalidTitle: 'YouTube rejected the title. It must be 1 to 100 characters without < or >.',
  invalidDescription: 'YouTube rejected the description. It must be under 5,000 characters without < or >.',
  invalidTags: 'YouTube rejected the tags.',
  invalidCategoryId: 'YouTube rejected the category.',
  invalidPublishAt: 'YouTube rejected the scheduled time.',
  uploadLimitExceeded: 'This channel has reached its YouTube upload limit for now. Try again tomorrow.',
};

/** YouTube's daily allowance resets at midnight Pacific Time. */
export function nextQuotaReset(now: Date): Date {
  const pacific = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(pacific.find((p) => p.type === type)?.value ?? 0);
  const minutesLeft = 24 * 60 - (part('hour') * 60 + part('minute'));
  return new Date(now.getTime() + (minutesLeft + 5) * MINUTE);
}

function toError(res: HttpResult, now: Date): PublishError {
  const error = (res.body as { error?: { message?: string; errors?: Array<{ reason?: string }> } } | null)?.error;
  const reason = error?.errors?.[0]?.reason ?? '';
  const base = { httpStatus: res.status, response: res.body };
  if (res.status === 401)
    return new PublishError('auth_expired', 'YouTube connection expired. Reconnect your account.', {
      ...base,
      accountStatus: 'reauth_required',
    });
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded')
    return new PublishError('quota_exceeded', "Today's YouTube API allowance is used up. Trying again after it resets.", {
      ...base,
      retryable: true,
      retryAt: nextQuotaReset(now),
    });
  if (res.status === 429 || /rateLimit/i.test(reason)) {
    const after = Number(res.headers.get('retry-after'));
    return new PublishError('rate_limited', 'YouTube asked us to slow down. Trying again shortly.', {
      ...base,
      retryable: true,
      retryAt: after > 0 ? new Date(now.getTime() + after * 1000) : undefined,
    });
  }
  if (res.status >= 500)
    return new PublishError('platform_unavailable', 'YouTube is having trouble right now. Trying again shortly.', {
      ...base,
      retryable: true,
    });
  if (BAD_REQUEST[reason]) return new PublishError(reason, BAD_REQUEST[reason], base);
  if (reason === 'youtubeSignupRequired')
    return new PublishError('no_channel', 'This Google account has no YouTube channel.', {
      ...base,
      accountStatus: 'publishing_unavailable',
    });
  if (res.status === 403)
    return new PublishError('forbidden', `YouTube refused the request: ${error?.message ?? 'permission denied'}`, base);
  return new PublishError('rejected', `YouTube rejected the request: ${error?.message ?? `HTTP ${res.status}`}`, base);
}

const offline = (err: unknown) =>
  err instanceof NetworkError
    ? new PublishError('network', 'Could not reach YouTube. Trying again shortly.', { retryable: true, cause: err })
    : err;

/** "PT1M5S" is 65. A video that is still being worked on has no length yet, given as "P0D". */
const seconds = (iso = '') => Duration.fromISO(iso).as('seconds') || undefined;

interface VideoResource {
  id: string;
  snippet?: {
    title: string;
    description?: string;
    publishedAt?: string;
    thumbnails?: Record<string, { url: string }>;
    tags?: string[];
  };
  contentDetails?: { duration?: string };
  status?: {
    uploadStatus?: string;
    privacyStatus?: string;
    failureReason?: string;
    rejectionReason?: string;
    publishAt?: string;
    embeddable?: boolean;
    license?: string;
    publicStatsViewable?: boolean;
    selfDeclaredMadeForKids?: boolean;
    containsSyntheticMedia?: boolean;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
}

const REACH_REPORT = 'channel_reach_basic_a1';
/** YouTube's reporting days run from midnight to midnight in California. */
const pacificDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function readReach(csv: string): Record<string, number> {
  const [head = '', ...lines] = csv.trim().split(/\r?\n/);
  const columns = head.split(',');
  const [video, shown] = [columns.indexOf('video_id'), columns.indexOf('video_thumbnail_impressions')];
  if (video < 0 || shown < 0) throw new PublishError('rejected', 'YouTube changed the format of its reach report.');
  const out: Record<string, number> = {};
  for (const line of lines) {
    const cells = line.split(',');
    if (cells[video]) out[cells[video]] = (out[cells[video]] ?? 0) + Number(cells[shown]);
  }
  return out;
}

const count = (v: string | undefined): number | null => (v === undefined ? null : Number(v));

export function createYoutube(cfg: { clientId: string; clientSecret: string; endpoints: Endpoints }) {
  const { endpoints: at } = cfg;

  async function send(token: TokenSource, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<HttpResult> {
    const go = async (force: boolean) =>
      request(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${await token(force)}` } });
    try {
      const first = await go(false);
      return first.status === 401 ? await go(true) : first;
    } catch (err) {
      throw offline(err);
    }
  }

  async function api<T>(token: TokenSource, url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
    const res = await send(token, url, init);
    if (res.status >= 200 && res.status < 300) return res.body as T;
    throw toError(res, new Date());
  }

  /**
   * Lifetime numbers that only YouTube Analytics has. It runs two or three days behind, so a new video
   * is not in it yet. These are extras: when YouTube refuses them, the basic numbers still arrive.
   */
  async function videoReport(token: TokenSource, ids: string[], since: string | undefined): Promise<Map<string, Partial<Metrics>>> {
    if (!ids.length || !since) return new Map();
    const read = async (names: string[]) => {
      const q = new URLSearchParams({
        ids: 'channel==MINE',
        startDate: new Date(Date.parse(since) - 24 * 60 * MINUTE).toISOString().slice(0, 10),
        endDate: new Date().toISOString().slice(0, 10),
        dimensions: 'video',
        filters: `video==${ids.join(',')}`,
        metrics: names.join(','),
        sort: '-views',
        maxResults: '200',
      });
      const { rows = [] } = await api<{ rows?: Array<[string, ...number[]]> }>(token, `${at.youtubeAnalytics}/reports?${q}`);
      return new Map(
        rows.map(([id, ...values]) => {
          const n = Object.fromEntries(names.map((name, i) => [name, values[i]]));
          return [
            id,
            {
              shares: n.shares,
              watchMinutes: n.estimatedMinutesWatched,
              avgViewSeconds: n.averageViewDuration,
              avgViewPercent: n.averageViewPercentage,
              followers: n.subscribersGained! - (n.subscribersLost ?? 0),
            },
          ];
        }),
      );
    };
    const basic = ['views', 'estimatedMinutesWatched', 'subscribersGained'];
    for (const names of [[...basic, 'subscribersLost', 'shares', 'averageViewDuration', 'averageViewPercentage'], basic]) {
      try {
        return await read(names);
      } catch (err) {
        if (!(err instanceof PublishError) || err.retryable || err.code === 'auth_expired') throw err;
        // Only a refused combination of numbers is worth asking again with fewer.
        if (err.code !== 'rejected') break;
      }
    }
    return new Map();
  }

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'content-type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  });

  async function videos(token: TokenSource, ids: string[], part: string): Promise<VideoResource[]> {
    const out: VideoResource[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const q = new URLSearchParams({ part, id: ids.slice(i, i + 50).join(','), maxResults: '50' });
      out.push(...((await api<{ items?: VideoResource[] }>(token, `${at.youtubeApi}/videos?${q}`)).items ?? []));
    }
    return out;
  }

  // ── Publishing ────────────────────────────────────────────────────

  function resource(ctx: PublishContext, publishAt: string | undefined) {
    const meta = ctx.target.metadata as YoutubeMetadata;
    return {
      snippet: {
        title: ctx.target.title.trim(),
        description: ctx.target.caption,
        tags: meta.tags,
        categoryId: meta.categoryId,
      },
      status: {
        // `publishAt` is only accepted on a private video. YouTube makes it public at that moment.
        privacyStatus: publishAt ? 'private' : meta.privacyStatus,
        ...(publishAt ? { publishAt } : {}),
        selfDeclaredMadeForKids: meta.madeForKids,
        containsSyntheticMedia: meta.containsSyntheticMedia,
        embeddable: true,
        publicStatsViewable: true,
        license: 'youtube',
      },
    };
  }

  /** YouTube releases public videos itself, if it hears about them at least this long before. */
  const RELEASE_NOTICE = 30_000;
  const canHandOver = (ctx: PublishContext) =>
    (ctx.target.metadata as YoutubeMetadata).privacyStatus === 'public' && ctx.target.scheduledAt.getTime() - ctx.now().getTime() > RELEASE_NOTICE;

  /** Opens a resumable session and stores its address before any byte is sent. */
  async function openSession(ctx: PublishContext): Promise<string> {
    const meta = ctx.target.metadata as YoutubeMetadata;
    const publishAt = canHandOver(ctx) ? ctx.target.scheduledAt.toISOString() : undefined;
    const q = new URLSearchParams({
      uploadType: 'resumable',
      part: 'snippet,status',
      notifySubscribers: String(meta.notifySubscribers),
    });
    const init = json('POST', resource(ctx, publishAt));
    const res = await send(ctx.token, `${at.youtubeUpload}/videos?${q}`, {
      ...init,
      headers: {
        ...init.headers,
        'x-upload-content-length': String(ctx.media.sizeBytes),
        'x-upload-content-type': ctx.media.mimeType,
      },
    });
    const session = res.headers.get('location');
    if (res.status !== 200 || !session) throw toError(res, ctx.now());
    await ctx.save({
      status: 'uploading',
      progress: 0,
      state: { uploadSessionEnc: ctx.seal(session), bytesSent: 0, publishAt },
    });
    await ctx.log('info', 'upload_started', publishAt ? 'Upload started. YouTube will release the video at the scheduled time.' : 'Upload started.');
    return session;
  }

  type SessionReply = { done: VideoResource } | { next: number };

  async function readReply(ctx: PublishContext, res: HttpResult): Promise<SessionReply> {
    if (res.status === 200 || res.status === 201) return { done: res.body as VideoResource };
    if (res.status === 308) {
      const range = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '');
      return { next: range ? Number(range[1]) + 1 : 0 };
    }
    if (res.status === 404 || res.status === 410) {
      if ((ctx.state.bytesSent ?? 0) >= ctx.media.sizeBytes)
        // The whole file went out but the answer is lost. Uploading again could post the video twice.
        throw new PublishError(
          'upload_unconfirmed',
          'YouTube received the whole file but never confirmed it. Check YouTube Studio before you retry, so the video is not posted twice.',
          { httpStatus: res.status, response: res.body },
        );
      await ctx.save({ state: {}, progress: 0 });
      throw new PublishError('session_expired', 'The upload session expired. Starting the upload again.', {
        retryable: true,
        httpStatus: res.status,
        response: res.body,
      });
    }
    throw toError(res, ctx.now());
  }

  /** Asks YouTube how much it has. This is what makes a crashed upload resume instead of repeat. */
  async function sessionStatus(ctx: PublishContext, session: string): Promise<SessionReply> {
    const res = await request(session, {
      method: 'PUT',
      headers: { 'content-range': `bytes */${ctx.media.sizeBytes}` },
      signal: ctx.signal,
    });
    return readReply(ctx, res);
  }

  async function upload(ctx: PublishContext): Promise<string> {
    const total = ctx.media.sizeBytes;
    const resuming = Boolean(ctx.state.uploadSessionEnc);
    const session = ctx.state.uploadSessionEnc ? ctx.unseal(ctx.state.uploadSessionEnc) : await openSession(ctx);
    try {
      let reply: SessionReply = resuming ? await sessionStatus(ctx, session) : { next: 0 };
      if (resuming && 'next' in reply)
        await ctx.log('info', 'upload_resumed', `Upload resumed at ${Math.floor((reply.next / total) * 100)}%.`);

      let stalls = 0;
      while (!('done' in reply)) {
        const start: number = reply.next;
        const end = Math.min(start + CHUNK, total) - 1;
        const chunk = await ctx.storage.getRange(ctx.media.storageKey, start, end, ctx.signal);
        // Recorded first: if the answer to the last chunk is lost, we know the file may be complete.
        await ctx.save({
          state: { ...ctx.state, bytesSent: end + 1 },
          progress: Math.min(99, Math.floor((start / total) * 100)),
        });
        const res = await request(session, {
          method: 'PUT',
          headers: { 'content-range': `bytes ${start}-${end}/${total}`, 'content-type': ctx.media.mimeType },
          body: new Uint8Array(chunk),
          signal: ctx.signal,
          timeoutMs: 5 * MINUTE,
        });
        reply = await readReply(ctx, res);
        if ('next' in reply && reply.next <= start && ++stalls >= 3)
          throw new PublishError('network', 'Video upload interrupted. Retrying…', { retryable: true });
      }

      const videoId = reply.done.id;
      if (!videoId) throw new PublishError('no_video_id', 'YouTube did not return a video id.', { response: reply.done });
      await ctx.save({
        status: 'processing',
        progress: 100,
        platformPostId: videoId,
        state: { videoId, publishAt: ctx.state.publishAt, uploadedAt: ctx.now().toISOString() },
      });
      await ctx.log('info', 'upload_finished', 'Upload finished. YouTube is processing the video.', reply.done, 200);
      return videoId;
    } catch (err) {
      if (err instanceof NetworkError)
        throw new PublishError('network', 'Video upload interrupted. Retrying…', { retryable: true, cause: err });
      throw err;
    }
  }

  /** A thumbnail problem never fails the post: the video is what matters. */
  async function setThumbnail(ctx: PublishContext, videoId: string): Promise<void> {
    const cover = ctx.cover!;
    const bytes = await ctx.storage.getRange(cover.storageKey, 0, cover.sizeBytes - 1, ctx.signal);
    try {
      await api(ctx.token, `${at.youtubeUpload}/thumbnails/set?${new URLSearchParams({ videoId, uploadType: 'media' })}`, {
        method: 'POST',
        headers: { 'content-type': cover.mimeType },
        body: new Uint8Array(bytes),
        timeoutMs: 2 * MINUTE,
      });
      await ctx.save({ state: { ...ctx.state, thumbnail: 'done' } });
      await ctx.log('info', 'thumbnail_set', 'Custom thumbnail applied.');
    } catch (err) {
      if (err instanceof PublishError && err.retryable) throw err;
      const detail = err instanceof PublishError && err.code === 'forbidden'
        ? 'YouTube only allows custom thumbnails on phone-verified channels. Verify at youtube.com/verify, then set it in YouTube Studio.'
        : err instanceof Error ? err.message : 'Unknown error';
      const message = `The video uploaded, but its thumbnail was not applied. ${detail}`;
      await ctx.save({ state: { ...ctx.state, thumbnail: 'failed' }, warning: message });
      await ctx.log('warn', 'thumbnail_failed', message, err instanceof PublishError ? err.response : undefined);
    }
  }

  async function verify(ctx: PublishContext, videoId: string): Promise<StepResult> {
    const now = ctx.now().getTime();
    const uploadedAt = Date.parse(ctx.state.uploadedAt ?? '') || now;
    const release = ctx.state.publishAt ? Date.parse(ctx.state.publishAt) : null;
    const wait = (ms: number): StepResult => ({ kind: 'wait', until: new Date(now + ms) });

    const [video] = await videos(ctx.token, [videoId], 'status,snippet');
    if (!video) {
      if (now - uploadedAt < 10 * MINUTE) return wait(30_000);
      throw new PublishError('video_missing', 'The video is no longer on YouTube. It may have been deleted there.');
    }
    const { uploadStatus, privacyStatus, failureReason, rejectionReason } = video.status ?? {};
    if (uploadStatus === 'failed')
      throw new PublishError('processing_failed', FAILURE[failureReason ?? ''] ?? 'YouTube could not process this video.', { response: video.status });
    if (uploadStatus === 'rejected')
      throw new PublishError('video_rejected', REJECTION[rejectionReason ?? ''] ?? 'YouTube rejected this video.', { response: video.status });
    if (uploadStatus === 'deleted') throw new PublishError('video_missing', 'The video was deleted on YouTube.', { response: video.status });

    const processed = uploadStatus === 'processed';
    // Shorts only accept a custom thumbnail after processing has finished.
    if (ctx.cover && !ctx.state.thumbnail && (processed || !isYoutubeShort(ctx.media))) await setThumbnail(ctx, videoId);

    const settling = !processed || (ctx.cover !== null && !ctx.state.thumbnail);
    if (settling && now - uploadedAt > PROCESSING_LIMIT)
      throw new PublishError('processing_timeout', 'YouTube is still processing this video after 24 hours. Check it in YouTube Studio.');
    // Check often at first, then ease off to one check every five minutes.
    const pace = Math.min(5 * MINUTE, Math.max(20_000, (now - uploadedAt) / 4));

    if (release !== null && now < release) {
      const untilRelease = release - now + 15_000;
      return wait(settling ? Math.min(pace, untilRelease) : untilRelease);
    }
    if (settling) return wait(pace);

    const wanted = (ctx.target.metadata as YoutubeMetadata).privacyStatus;
    if (privacyStatus === wanted) {
      const publishedAt = release !== null ? new Date(release) : new Date(video.snippet?.publishedAt ?? now);
      return { kind: 'done', platformPostId: videoId, url: `https://www.youtube.com/watch?v=${videoId}`, publishedAt };
    }
    if (now - Math.max(release ?? 0, uploadedAt) < PRIVACY_GRACE) return wait(MINUTE);
    throw new PublishError(
      'visibility_mismatch',
      `The video is on YouTube, but YouTube is keeping it ${privacyStatus ?? 'hidden'} instead of ${wanted}. Open it in YouTube Studio to see why.`,
      { response: video.status },
    );
  }

  // ── Changing a video YouTube already holds ────────────────────────

  /** `publishAt: null` withdraws the release and leaves the video private. */
  async function changeRelease(token: TokenSource, videoId: string, publishAt: Date | null): Promise<void> {
    const [video] = await videos(token, [videoId], 'status');
    if (!video) throw new PublishError('video_missing', 'The video is no longer on YouTube.');
    // Setting a time means making it private, which must never happen to a video people can already watch.
    if (video.status?.privacyStatus !== 'private') throw new PublishError('already_live', 'The video is already live.');
    // An update clears whatever it leaves out, so everything the user chose is sent back with it.
    const { embeddable, license, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia } = video.status;
    const status = { privacyStatus: 'private', embeddable, license, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia, publishAt: publishAt?.toISOString() };
    await api(token, `${at.youtubeApi}/videos?part=status`, json('PUT', { id: videoId, status }));
  }

  const tokenSet = (body: unknown, fallbackRefresh: string | null): TokenSet => {
    const t = body as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
    return {
      accessToken: t.access_token,
      refreshToken: t.refresh_token ?? fallbackRefresh,
      expiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000),
      scopes: t.scope?.split(' ') ?? [],
    };
  };

  const client = {
    platform: 'youtube' as const,

    authorizeUrl: ({ state, redirectUri, codeChallenge }) =>
      `${at.googleAuth}?${new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: `${SCOPE.manage} ${SCOPE.analytics}`,
        access_type: 'offline',
        // Always show the account and channel picker, so the second channel can be chosen.
        prompt: 'select_account consent',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })}`,

    async exchangeCode({ code, redirectUri, codeVerifier }) {
      const res = await request(
        at.googleToken,
        form({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code_verifier: codeVerifier,
        }),
      ).catch((err) => Promise.reject(offline(err)));
      if (res.status !== 200) throw new PublishError('oauth_failed', 'Google did not accept the sign-in. Please try connecting again.', { httpStatus: res.status, response: res.body });
      return tokenSet(res.body, null);
    },

    async refresh({ refreshToken }) {
      const expired = { accountStatus: 'reauth_required' as const };
      if (!refreshToken) throw new PublishError('auth_expired', 'YouTube connection expired. Reconnect your account.', expired);
      const res = await request(
        at.googleToken,
        form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret }),
      ).catch((err) => Promise.reject(offline(err)));
      if (res.status === 200) return tokenSet(res.body, refreshToken);
      if ((res.body as { error?: string } | null)?.error === 'invalid_grant')
        throw new PublishError('auth_expired', 'YouTube connection expired. Reconnect your account.', { ...expired, httpStatus: res.status, response: res.body });
      throw new PublishError('token_refresh_failed', 'Google did not renew the YouTube connection. Trying again shortly.', {
        retryable: res.status >= 500 || res.status === 429,
        httpStatus: res.status,
        response: res.body,
      });
    },

    async revoke({ accessToken, refreshToken }) {
      await request(at.googleRevoke, form({ token: refreshToken ?? accessToken })).catch(() => undefined);
    },

    missingScopes: (granted) => (granted.includes(SCOPE.manage) ? [] : [SCOPE.manage]),

    async profile(token) {
      const res = await api<{
        items?: Array<{
          id: string;
          snippet: { title: string; customUrl?: string; thumbnails?: Record<string, { url: string }> };
          statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean };
          contentDetails?: { relatedPlaylists?: { uploads?: string } };
          status?: { longUploadsStatus?: string };
        }>;
      }>(token, `${at.youtubeApi}/channels?part=snippet,statistics,contentDetails,status&mine=true`);
      const channel = res.items?.[0];
      if (!channel)
        throw new PublishError('no_channel', 'That Google account has no YouTube channel. Choose the account or brand channel you upload with.');
      const handle = channel.snippet.customUrl ?? null;
      return {
        platformAccountId: channel.id,
        name: channel.snippet.title,
        username: handle,
        avatarUrl: channel.snippet.thumbnails?.medium?.url ?? channel.snippet.thumbnails?.default?.url ?? null,
        profileUrl: `https://www.youtube.com/channel/${channel.id}`,
        accountType: 'YouTube channel',
        followersCount: channel.statistics?.hiddenSubscriberCount ? null : count(channel.statistics?.subscriberCount),
        publishBlocker: null,
        metadata: {
          uploadsPlaylistId: channel.contentDetails?.relatedPlaylists?.uploads ?? null,
          longUploads: channel.status?.longUploadsStatus ?? null,
        },
      };
    },

    async publish(ctx) {
      // Without a timed release the video is live as soon as it is uploaded, so never start before its time.
      if (!ctx.state.videoId && !ctx.state.uploadSessionEnc && ctx.target.scheduledAt > ctx.now() && !canHandOver(ctx)) return { kind: 'wait', until: ctx.target.scheduledAt };
      const videoId = ctx.state.videoId ?? (await upload(ctx));
      return verify(ctx, videoId);
    },

    async history(token, { metadata }, { all, held }) {
      const playlistId = metadata.uploadsPlaylistId as string | null;
      const publishedAt = new Map<string, string | undefined>(held.map((id) => [id, undefined]));
      let pageToken: string | undefined;
      if (playlistId)
        do {
          const q = new URLSearchParams({ part: 'contentDetails', playlistId, maxResults: '50', ...(pageToken ? { pageToken } : {}) });
          const res = await send(token, `${at.youtubeApi}/playlistItems?${q}`);
          if (res.status === 404) break; // A channel with no uploads yet has no playlist.
          if (res.status !== 200) throw toError(res, new Date());
          const page = res.body as { items?: Array<{ contentDetails: { videoId: string; videoPublishedAt?: string } }>; nextPageToken?: string };
          for (const i of page.items ?? []) publishedAt.set(i.contentDetails.videoId, i.contentDetails.videoPublishedAt);
          pageToken = page.nextPageToken;
        } while (all && pageToken && publishedAt.size < HISTORY_LIMIT);

      // Private videos are the owner's business, except those YouTube is going to publish.
      const found = (await videos(token, [...publishedAt.keys()], 'snippet,status,statistics,contentDetails')).filter((v) => v.status?.privacyStatus !== 'private' || v.status.publishAt);
      const isWaiting = (v: VideoResource) => v.status?.privacyStatus === 'private';
      const live = found.filter((v) => !isWaiting(v)).map((v) => v.id);
      const extra = new Map<string, Partial<Metrics>>();
      for (let i = 0; i < live.length; i += 100) {
        const ids = live.slice(i, i + 100);
        const since = ids.map((id) => publishedAt.get(id)).filter((v) => v !== undefined).sort()[0];
        for (const [id, m] of await videoReport(token, ids, since)) extra.set(id, m);
      }
      return found.map((v): HistoryItem => {
        const t = v.snippet?.thumbnails;
        return {
          platformPostId: v.id,
          title: v.snippet?.title ?? '',
          caption: v.snippet?.description ?? '',
          url: `https://www.youtube.com/watch?v=${v.id}`,
          thumbnailUrl: t?.medium?.url ?? t?.high?.url ?? t?.default?.url ?? null,
          publishedAt: new Date(isWaiting(v) ? v.status!.publishAt! : (publishedAt.get(v.id) ?? v.snippet?.publishedAt ?? Date.now())),
          scheduled: isWaiting(v),
          // YouTube does not say here whether a video is a Short.
          details: { kind: 'Video', seconds: seconds(v.contentDetails?.duration), tags: v.snippet?.tags },
          metrics: isWaiting(v)
            ? {}
            : {
                views: count(v.statistics?.viewCount),
                likes: count(v.statistics?.likeCount),
                comments: count(v.statistics?.commentCount),
                ...extra.get(v.id),
              },
        };
      });
    },

    async daily(token, _id, from, to) {
      const q = new URLSearchParams({
        ids: 'channel==MINE',
        startDate: from,
        endDate: to,
        metrics: 'views,likes,comments,shares,estimatedMinutesWatched,subscribersGained,subscribersLost',
        dimensions: 'day',
        sort: 'day',
      });
      const res = await api<{ rows?: Array<[string, number, number, number, number, number, number, number]> }>(token, `${at.youtubeAnalytics}/reports?${q}`);
      return (res.rows ?? []).map(([date, views, likes, comments, shares, watchMinutes, gained, lost]) => ({
        date,
        metrics: { views, likes, comments, shares, watchMinutes, followers: gained - lost },
      }));
    },

    async reachReports(token, after) {
      const root = at.youtubeReporting;
      const { jobs = [] } = await api<{ jobs?: Array<{ id: string; reportTypeId: string }> }>(token, `${root}/jobs`);
      const job =
        jobs.find((j) => j.reportTypeId === REACH_REPORT) ??
        // Asking once makes YouTube prepare a file every day from now on. The first takes a day or two.
        (await api<{ id: string }>(token, `${root}/jobs`, json('POST', { reportTypeId: REACH_REPORT, name: 'Social Command Center' })));
      const out: ReachReport[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({ pageSize: '100', ...(after ? { createdAfter: after.toISOString() } : {}), ...(pageToken ? { pageToken } : {}) });
        const page = await api<{ reports?: Array<{ startTime: string; createTime: string; downloadUrl: string }>; nextPageToken?: string }>(token, `${root}/jobs/${job.id}/reports?${q}`);
        for (const r of page.reports ?? []) {
          // The key to the channel goes along with this request, so it may only go to YouTube.
          if (new URL(r.downloadUrl).origin !== new URL(root).origin) throw new PublishError('rejected', 'YouTube returned an unexpected report address.');
          const csv = await api<unknown>(token, r.downloadUrl);
          out.push({ date: pacificDay(new Date(r.startTime)), createdAt: new Date(r.createTime), videos: readReach(String(csv ?? '')) });
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      return out;
    },
  } satisfies PlatformClient;

  return { ...client, changeRelease };
}
export type YoutubeClient = ReturnType<typeof createYoutube>;
