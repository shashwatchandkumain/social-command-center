import { randomBytes } from 'node:crypto';
import express, { type Express, type Request } from 'express';

/**
 * A stand-in for Google and Meta, for automated tests and clearly labelled sandbox mode.
 *
 * It follows the real protocols (resumable upload sessions, media containers, token expiry) and
 * keeps count of what was really created, so tests can prove that nothing is posted twice.
 * It is never bundled into the production build.
 */

export interface FakeVideo {
  id: string;
  channelId: string;
  title: string;
  description: string;
  privacyStatus: string;
  publishAt: string | null;
  uploadStatus: string;
  failureReason?: string;
  bytes: number;
  uploadedAt: number;
  processedAt: number;
  thumbnail: boolean;
  notifySubscribers: string;
  madeForKids: boolean;
  embeddable?: boolean;
  /** When it became public. */
  releasedAt?: number;
}
interface Session {
  id: string;
  channelId: string;
  total: number;
  received: number;
  resource: { snippet: { title: string; description?: string }; status: { privacyStatus: string; publishAt?: string; selfDeclaredMadeForKids?: boolean } };
  notify: string;
  videoId: string | null;
}
export interface FakeContainer {
  id: string;
  userId: string;
  fields: Record<string, string>;
  createdAt: number;
  readyAt: number;
  status: 'IN_PROGRESS' | 'FINISHED' | 'ERROR' | 'EXPIRED' | 'PUBLISHED';
  statusText: string;
}
export interface FakePost {
  id: string;
  userId: string;
  caption: string;
  type: string;
  timestamp: number;
  permalink: string;
}
interface Identity {
  id: string;
  name: string;
  handle: string;
}

export interface FaultPlan {
  /** Consumed in order: each entry breaks one matching request. */
  match: RegExp;
  /** `drop` lets the request take effect but cuts the connection before the answer. */
  action: 'drop' | 'refuse' | { status: number; body: unknown; headers?: Record<string, string> };
  after?: number;
}

export interface FakeState {
  now: () => number;
  channels: Identity[];
  profiles: Identity[];
  /** Meta sometimes answers with an empty list of accounts, although the token can read them. */
  hideAssigned: boolean;
  /** Which identity the next consent screen signs in as. */
  nextChannel: number;
  nextProfile: number;
  scopes: string | null;
  videos: Map<string, FakeVideo>;
  sessions: Map<string, Session>;
  containers: Map<string, FakeContainer>;
  posts: FakePost[];
  tokens: Map<string, { subject: string; expiresAt: number }>;
  refreshTokens: Map<string, string>;
  faults: FaultPlan[];
  calls: string[];
  processingMs: number;
  containerMs: number;
  /** Forces the next container to fail with this Instagram code. */
  containerError: string | null;
  /** Makes YouTube keep videos private, whatever was asked. */
  lockPrivate: boolean;
  igQuotaUsed: number;
  fetchMedia: boolean;
  /** A title or caption containing this is refused by the platform, to see how failures look. */
  failWord: string | null;
  /** The simulator has no audience, so it reports nothing unless a test fills these in. */
  audience: {
    /** By post or video id, under the platform's own metric names. */
    posts: Record<string, Record<string, number>>;
    youtubeDays: Array<Array<string | number>>;
    followers: number;
    /** Daily reach files: the day, when it was made, and the CSV. */
    reach: Array<{ startTime: string; createTime: string; csv: string }>;
    reachJobs: Array<{ id: string; reportTypeId: string }>;
  };
}

export function createFakeState(over: Partial<FakeState> = {}): FakeState {
  return {
    now: () => Date.now(),
    channels: [
      { id: 'UC_sandbox_channel_one', name: 'Sandbox Channel One', handle: '@sandboxone' },
      { id: 'UC_sandbox_channel_two', name: 'Sandbox Channel Two', handle: '@sandboxtwo' },
    ],
    profiles: [
      { id: '17841400000000001', name: 'Sandbox Profile One', handle: 'sandbox.one' },
      { id: '17841400000000002', name: 'Sandbox Profile Two', handle: 'sandbox.two' },
    ],
    nextChannel: 0,
    nextProfile: 0,
    hideAssigned: false,
    scopes: null,
    videos: new Map(),
    sessions: new Map(),
    containers: new Map(),
    posts: [],
    tokens: new Map(),
    refreshTokens: new Map(),
    faults: [],
    calls: [],
    processingMs: 0,
    containerMs: 0,
    containerError: null,
    lockPrivate: false,
    igQuotaUsed: 0,
    fetchMedia: false,
    failWord: null,
    audience: { posts: {}, youtubeDays: [], followers: 4210, reach: [], reachJobs: [] },
    ...over,
  };
}

const rid = (n: number) => randomBytes(n).toString('base64url').slice(0, n);
const digits = () => `18${Array.from(randomBytes(15), (b) => b % 10).join('')}`;
const gError = (code: number, reason: string, message = reason) => ({ error: { code, message, errors: [{ reason, message }] } });
const mError = (code: number, message: string, subcode?: number) => ({ error: { code, message, type: 'OAuthException', error_subcode: subcode, fbtrace_id: 'sandbox' } });

export function createFakePlatforms(s: FakeState): Express {
  const app = express();

  app.use((req, res, next) => {
    const line = `${req.method} ${req.originalUrl}`;
    s.calls.push(line);
    const i = s.faults.findIndex((f) => f.match.test(line) && (f.after ?? 0) <= 0);
    for (const f of s.faults) if (f.match.test(line) && (f.after ?? 0) > 0) f.after! -= 1;
    if (i < 0) return next();
    const [fault] = s.faults.splice(i, 1);
    if (fault!.action === 'refuse') return void req.socket.destroy();
    if (fault!.action === 'drop') {
      res.end = (() => {
        req.socket.destroy();
        return res;
      }) as typeof res.end;
      return next();
    }
    res.status(fault!.action.status).set(fault!.action.headers ?? {}).json(fault!.action.body);
  });
  app.use(express.urlencoded({ extended: false }));

  const issue = (subject: string, seconds: number) => {
    const token = `tok_${rid(24)}`;
    s.tokens.set(token, { subject, expiresAt: s.now() + seconds * 1000 });
    return token;
  };
  const who = (req: Request): string | null => {
    const token = req.headers.authorization?.replace('Bearer ', '') ?? String(req.query.access_token ?? '');
    const t = s.tokens.get(token);
    return t && t.expiresAt > s.now() ? t.subject : null;
  };

  // ── Consent screens: one click, clearly labelled ──
  const consent = (title: string, choices: Identity[], req: Request) => {
    const q = req.query as Record<string, string>;
    const links = choices
      .map((c, i) => `<p><a href="${q.redirect_uri}?code=${encodeURIComponent(`${i}.${rid(12)}`)}&state=${encodeURIComponent(q.state!)}">${c.name} (${c.handle})</a></p>`)
      .join('');
    return `<!doctype html><title>Sandbox</title><body style="font:16px system-ui;padding:40px"><h1>${title}</h1><p><b>Sandbox simulator.</b> This is not a real sign-in page.</p>${links}</body>`;
  };
  app.get('/google/auth', (req, res) => void res.send(consent('Choose a sandbox YouTube channel', s.channels, req)));
  app.get('/facebook/dialog/oauth', (req, res) => void res.send(consent('Choose a sandbox Instagram account', s.profiles, req)));

  // ── Google ──
  app.post('/google/token', (req, res) => {
    const b = req.body as Record<string, string>;
    const scope = s.scopes ?? 'https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/yt-analytics.readonly';
    if (b.grant_type === 'refresh_token') {
      const subject = s.refreshTokens.get(b.refresh_token!);
      if (!subject) return void res.status(400).json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return void res.json({ access_token: issue(subject, 3600), expires_in: 3600, scope });
    }
    if (!b.code_verifier) return void res.status(400).json({ error: 'invalid_request' });
    const channel = s.channels[/^\d\./.test(b.code ?? '') ? Number(b.code![0]) : s.nextChannel]!;
    const refresh = `refresh_${rid(24)}`;
    s.refreshTokens.set(refresh, channel.id);
    res.json({ access_token: issue(channel.id, 3600), refresh_token: refresh, expires_in: 3600, scope });
  });
  app.post('/google/revoke', (req, res) => {
    s.refreshTokens.delete((req.body as { token: string }).token);
    res.json({});
  });

  const numbers = (id: string) => s.audience.posts[id] ?? {};
  const yt = (req: Request, res: express.Response): string | null => {
    const id = who(req);
    if (!id) res.status(401).json(gError(401, 'authError', 'Invalid Credentials'));
    return id;
  };
  /** Time passing is what processes and releases videos. */
  const view = (v: FakeVideo): FakeVideo => {
    if (v.uploadStatus === 'uploaded' && s.now() >= v.processedAt) v.uploadStatus = 'processed';
    if (v.publishAt && s.now() >= Date.parse(v.publishAt) && !s.lockPrivate) {
      v.privacyStatus = 'public';
      v.releasedAt = Date.parse(v.publishAt);
      v.publishAt = null;
    }
    return v;
  };

  app.get('/youtube/v3/channels', (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    const c = s.channels.find((x) => x.id === id);
    res.json({
      items: c
        ? [{ id: c.id, snippet: { title: c.name, customUrl: c.handle, thumbnails: {} }, statistics: { subscriberCount: '1280' }, contentDetails: { relatedPlaylists: { uploads: `UU${c.id}` } }, status: { longUploadsStatus: 'allowed' } }]
        : [],
    });
  });
  app.get('/youtube/v3/playlistItems', (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    const start = Number(req.query.pageToken ?? 0);
    const mine = [...s.videos.values()].filter((v) => v.channelId === id).reverse();
    res.json({
      items: mine.slice(start, start + 50).map(view).map((v) => ({
        contentDetails: { videoId: v.id, ...(v.privacyStatus === 'private' ? {} : { videoPublishedAt: new Date(v.releasedAt ?? v.uploadedAt).toISOString() }) },
      })),
      ...(mine.length > start + 50 ? { nextPageToken: String(start + 50) } : {}),
    });
  });
  app.get('/youtube/v3/videos', (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    const ids = String(req.query.id).split(',');
    res.json({
      items: ids.flatMap((x) => {
        const found = s.videos.get(x);
        if (!found || found.channelId !== id) return [];
        const v = view(found);
        return [
          {
            id: v.id,
            snippet: { title: v.title, description: v.description, publishedAt: new Date(v.uploadedAt).toISOString(), thumbnails: {}, tags: ['sample'] },
            contentDetails: { duration: 'PT1M5S' },
            status: { uploadStatus: v.uploadStatus, privacyStatus: v.privacyStatus, failureReason: v.failureReason, publishAt: v.publishAt ?? undefined, embeddable: v.embeddable ?? true, selfDeclaredMadeForKids: v.madeForKids },
            statistics: { viewCount: String(numbers(v.id).views ?? 0), likeCount: String(numbers(v.id).likes ?? 0), commentCount: String(numbers(v.id).comments ?? 0) },
          },
        ];
      }),
    });
  });
  app.put('/youtube/v3/videos', express.json(), (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    const v = s.videos.get(req.body.id);
    if (!v || v.channelId !== id) return void res.status(404).json(gError(404, 'videoNotFound'));
    // As YouTube does: whatever the update leaves out goes back to its default.
    v.privacyStatus = req.body.status.privacyStatus;
    v.publishAt = req.body.status.publishAt ?? null;
    v.embeddable = req.body.status.embeddable ?? true;
    v.madeForKids = req.body.status.selfDeclaredMadeForKids ?? false;
    res.json({ id: v.id, status: req.body.status });
  });
  app.post('/upload/youtube/v3/thumbnails/set', express.raw({ type: '*/*', limit: '60mb' }), (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    const v = s.videos.get(String(req.query.videoId));
    if (!v) return void res.status(404).json(gError(404, 'videoNotFound'));
    v.thumbnail = true;
    res.json({ items: [{}] });
  });

  app.post('/upload/youtube/v3/videos', express.json(), (req, res) => {
    const id = yt(req, res);
    if (!id) return;
    if (!req.body.snippet?.title) return void res.status(400).json(gError(400, 'invalidTitle'));
    if (req.body.status?.publishAt && req.body.status.privacyStatus !== 'private') return void res.status(400).json(gError(400, 'invalidPublishAt'));
    const session: Session = {
      id: rid(20),
      channelId: id,
      total: Number(req.headers['x-upload-content-length']),
      received: 0,
      resource: req.body,
      notify: String(req.query.notifySubscribers),
      videoId: null,
    };
    s.sessions.set(session.id, session);
    res.set('location', `${req.protocol}://${req.headers.host}/upload-session/${session.id}`).status(200).end();
  });
  app.put('/upload-session/:id', express.raw({ type: '*/*', limit: '60mb' }), (req, res) => {
    const session = s.sessions.get(req.params.id as string);
    if (!session) return void res.status(404).json(gError(404, 'notFound'));
    const m = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(req.headers['content-range'] ?? '');
    if (!m || Number(m[3]) !== session.total) return void res.status(400).json(gError(400, 'badRequest', 'Bad Content-Range'));
    if (m[1] !== undefined) {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const [start, end] = [Number(m[1]), Number(m[2])];
      if (body.length !== end - start + 1) return void res.status(400).json(gError(400, 'badRequest', 'Length does not match Content-Range'));
      if (end + 1 < session.total && body.length % (256 * 1024) !== 0) return void res.status(400).json(gError(400, 'badRequest', 'Chunk is not a multiple of 256 KiB'));
      if (start === session.received) session.received = end + 1;
    }
    if (session.received < session.total) {
      if (session.received > 0) res.set('range', `bytes=0-${session.received - 1}`);
      return void res.status(308).end();
    }
    if (!session.videoId) {
      const st = session.resource.status;
      const video: FakeVideo = {
        id: rid(11),
        channelId: session.channelId,
        title: session.resource.snippet.title,
        description: session.resource.snippet.description ?? '',
        privacyStatus: s.lockPrivate ? 'private' : st.privacyStatus,
        publishAt: st.publishAt ?? null,
        ...(s.failWord && session.resource.snippet.title.includes(s.failWord) ? { uploadStatus: 'failed', failureReason: 'codec' } : { uploadStatus: 'uploaded' }),
        bytes: session.total,
        uploadedAt: s.now(),
        processedAt: s.now() + s.processingMs,
        thumbnail: false,
        notifySubscribers: session.notify,
        madeForKids: Boolean(st.selfDeclaredMadeForKids),
      };
      s.videos.set(video.id, video);
      session.videoId = video.id;
    }
    const v = s.videos.get(session.videoId)!;
    res.status(200).json({ id: v.id, status: { uploadStatus: v.uploadStatus, privacyStatus: v.privacyStatus } });
  });

  app.get('/youtubeanalytics/v2/reports', (req, res) => {
    if (!yt(req, res)) return;
    const q = req.query as Record<string, string>;
    if (q.dimensions === 'day') return void res.json({ rows: s.audience.youtubeDays });
    const ids = q.filters!.replace('video==', '').split(',').filter((v) => numbers(v).estimatedMinutesWatched !== undefined);
    res.json({ rows: ids.map((v) => [v, ...q.metrics!.split(',').map((m) => numbers(v)[m] ?? 0)]) });
  });
  app.get('/youtubereporting/v1/jobs', (req, res) => void (yt(req, res) && res.json({ jobs: s.audience.reachJobs })));
  app.post('/youtubereporting/v1/jobs', express.json(), (req, res) => {
    if (!yt(req, res)) return;
    const job = { id: rid(12), reportTypeId: req.body.reportTypeId };
    s.audience.reachJobs.push(job);
    res.json(job);
  });
  app.get('/youtubereporting/v1/jobs/:id/reports', (req, res) => {
    if (!yt(req, res)) return;
    const after = Date.parse(String(req.query.createdAfter ?? '1970-01-01'));
    const reports = s.audience.reach.flatMap((r, i) =>
      Date.parse(r.createTime) > after ? [{ id: String(i), startTime: r.startTime, createTime: r.createTime, downloadUrl: `${req.protocol}://${req.headers.host}/youtubereporting/v1/media/${i}?alt=media` }] : [],
    );
    res.json({ reports });
  });
  app.get('/youtubereporting/v1/media/:i', (req, res) => void (yt(req, res) && res.type('text/csv').send(s.audience.reach[Number(req.params.i)]!.csv)));

  // ── Instagram ──
  const g = express.Router({ mergeParams: true });
  app.use('/graph/:version', g);
  /** The accounts a token may touch. */
  const shared = (subject: string | null | undefined) => (subject ?? '').split(',').filter(Boolean);
  g.get('/oauth/access_token', (req, res) => {
    const { code = '', client_secret: secret, redirect_uri: back } = req.query as Record<string, string>;
    if (!secret || !back) return void res.status(400).json(mError(100, 'Missing client_secret or redirect_uri parameter.'));
    // On Meta's screen the person can tick several accounts, and one token then serves them all.
    const picked = code.startsWith('all') ? s.profiles : [s.profiles[/^\d\./.test(code) ? Number(code[0]) : s.nextProfile]!];
    res.json({ access_token: issue(picked.map((p) => p.id).join(','), 10 * 365 * 24 * 3600), token_type: 'bearer' });
  });
  g.get('/debug_token', (req, res) => {
    const token = s.tokens.get(String(req.query.input_token));
    if (!token || !String(req.query.access_token).includes('|')) return void res.status(400).json(mError(190, 'Invalid OAuth access token.'));
    const scopes = (s.scopes ?? 'instagram_basic,instagram_content_publish,instagram_manage_insights').split(',');
    res.json({ data: { type: 'SYSTEM_USER', is_valid: true, expires_at: 0, scopes, granular_scopes: scopes.map((scope) => ({ scope, target_ids: shared(token.subject) })) } });
  });
  g.use((req, res, next) => {
    if (who(req)) return next();
    res.status(400).json(mError(190, 'Error validating access token: Session has expired', 463));
  });
  g.get('/me/assigned_instagram_accounts', (req, res) => void res.json({ data: s.hideAssigned ? [] : shared(who(req)).map((id) => ({ id })) }));
  g.param('user', (req, res, next, id: string) => {
    if (shared(who(req)).includes(id)) return next();
    res.status(400).json(mError(100, `Unsupported request. Object with ID '${id}' does not exist or cannot be loaded due to missing permissions.`, 33));
  });
  g.get('/:user/content_publishing_limit', (_req, res) => void res.json({ data: [{ quota_usage: s.igQuotaUsed, config: { quota_total: 100, quota_duration: 86400 } }] }));
  g.post('/:user/media', async (req, res) => {
    const f = req.body as Record<string, string>;
    const url = f.video_url ?? f.image_url;
    if (!url) return void res.status(400).json(mError(100, 'The parameter video_url is required.'));
    const c: FakeContainer = {
      id: digits(),
      userId: req.params.user as string,
      fields: f,
      createdAt: s.now(),
      readyAt: s.now() + s.containerMs,
      status: 'IN_PROGRESS',
      statusText: 'In Progress',
    };
    if (s.fetchMedia) {
      // As Meta does: download the file from the signed link.
      const ok = await fetch(url, { headers: { range: 'bytes=0-0' } }).then((r) => r.ok, () => false);
      if (!ok) s.containerError = '2207052';
    }
    if (s.failWord && f.caption?.includes(s.failWord)) s.containerError = '2207026';
    if (s.containerError) {
      c.status = 'ERROR';
      c.statusText = `Error: Media upload has failed with error code ${s.containerError}`;
      s.containerError = null;
    }
    s.containers.set(c.id, c);
    res.json({ id: c.id });
  });
  g.post('/:user/media_publish', (req, res) => {
    const c = s.containers.get((req.body as { creation_id: string }).creation_id);
    if (!c || c.userId !== req.params.user) return void res.status(400).json(mError(100, 'Invalid creation_id'));
    settle(c);
    if (c.status !== 'FINISHED') return void res.status(400).json(mError(9007, 'Media ID is not available', 2207027));
    c.status = 'PUBLISHED';
    const id = digits();
    const post: FakePost = {
      id,
      userId: c.userId,
      caption: c.fields.caption ?? '',
      type: c.fields.media_type ?? 'IMAGE',
      timestamp: s.now(),
      permalink: `https://www.instagram.com/reel/${rid(11)}/`,
    };
    s.posts.push(post);
    s.igQuotaUsed += 1;
    res.json({ id });
  });
  const settle = (c: FakeContainer) => {
    if (c.status === 'IN_PROGRESS' && s.now() >= c.readyAt) c.status = 'FINISHED';
    if (c.status === 'FINISHED' && s.now() - c.createdAt > 24 * 3_600_000) c.status = 'EXPIRED';
  };
  const node = (p: FakePost) => ({
    id: p.id,
    caption: p.caption,
    media_type: p.type === 'IMAGE' ? 'IMAGE' : 'VIDEO',
    media_product_type: p.type === 'REELS' ? 'REELS' : p.type === 'STORIES' ? 'STORY' : 'FEED',
    permalink: p.permalink,
    timestamp: new Date(p.timestamp).toISOString().replace(/\.\d+Z$/, '+0000'),
    like_count: numbers(p.id).likes ?? 0,
    comments_count: numbers(p.id).comments ?? 0,
  });
  g.get(['/:user/media', '/:user/stories'], (req, res) => {
    const stories = req.path.endsWith('stories');
    const mine = s.posts.filter((p) => p.userId === req.params.user && (p.type === 'STORIES') === stories).reverse();
    const start = Number(req.query.after ?? 0);
    const end = start + Number(req.query.limit ?? 25);
    res.json({ data: mine.slice(start, end).map(node), paging: { cursors: { after: String(end) }, ...(mine.length > end ? { next: 'https://graph.facebook.com/next' } : {}) } });
  });
  g.get('/:id/insights', (req, res) => {
    const p = s.posts.find((x) => x.id === req.params.id);
    const asked = String(req.query.metric).split(',');
    // As Instagram does: one number that does not fit the kind of post fails the whole request.
    const unfit = asked.find((m) => (p?.type === 'REELS' ? ['follows', 'profile_visits'] : ['ig_reels_avg_watch_time']).includes(m));
    if (p && unfit) return void res.status(400).json(mError(100, `The Media Insights API does not support the ${unfit} metric for this media product type.`));
    const n = numbers(req.params.id!);
    res.json({ data: asked.flatMap((name) => (n[name] === undefined ? [] : [{ name, values: [{ value: n[name] }] }])) });
  });
  g.get('/:id', (req, res) => {
    const c = s.containers.get(req.params.id!);
    if (c) {
      settle(c);
      return void res.json({ id: c.id, status_code: c.status, status: c.statusText });
    }
    const account = s.profiles.find((x) => x.id === req.params.id && shared(who(req)).includes(x.id));
    if (account) return void res.json({ id: account.id, username: account.handle, name: account.name, followers_count: s.audience.followers });
    const p = s.posts.find((x) => x.id === req.params.id);
    if (!p) return void res.status(400).json(mError(100, 'Unsupported get request.'));
    res.json(node(p));
  });

  return app;
}
