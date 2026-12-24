import type { AccountStatus, InstagramMetadata, Metrics, Platform, TargetStatus, YoutubeMetadata } from '@scc/shared';
import type { Storage } from '../storage/types.ts';

/** Anything that goes wrong while talking to a platform, already translated for the user. */
export class PublishError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAt?: Date;
  readonly httpStatus?: number;
  readonly response?: unknown;
  /** Set when the failure means the whole account needs attention, not just this post. */
  readonly accountStatus?: Exclude<AccountStatus, 'connected' | 'disconnected'>;

  constructor(
    code: string,
    message: string,
    options: {
      retryable?: boolean;
      retryAt?: Date;
      httpStatus?: number;
      response?: unknown;
      accountStatus?: Exclude<AccountStatus, 'connected' | 'disconnected'>;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'PublishError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.retryAt = options.retryAt;
    this.httpStatus = options.httpStatus;
    this.response = options.response;
    this.accountStatus = options.accountStatus;
  }
}

/** Returns a usable access token. `force` skips the cached one after the platform rejected it. */
export type TokenSource = (force?: boolean) => Promise<string>;

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export interface ProfileInfo {
  platformAccountId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  accountType: string | null;
  followersCount: number | null;
  /** Null when the account can publish; otherwise the reason it cannot. */
  publishBlocker: string | null;
  metadata: Record<string, unknown>;
}

export interface HistoryItem {
  platformPostId: string;
  title: string;
  caption: string;
  url: string | null;
  thumbnailUrl: string | null;
  publishedAt: Date;
  /** Not live yet: the platform itself will publish it at `publishedAt`. */
  scheduled?: boolean;
  details: PostDetails;
  metrics: Partial<Metrics>;
}

/** What a platform says about a post besides its numbers. Anything it leaves out is unknown. */
export interface PostDetails {
  kind?: string;
  seconds?: number;
  tags?: string[];
}

export interface HistoryRequest {
  /** Every earlier post, up to HISTORY_LIMIT, instead of the newest 50. */
  all: boolean;
  /** Posts known to be waiting on the platform, looked up even when they are not among the newest. */
  held: string[];
}
export const HISTORY_LIMIT = 500;

export interface DailyMetrics {
  date: string;
  metrics: Partial<Metrics>;
}

/** One day of thumbnail impressions for every video of a channel. */
export interface ReachReport {
  date: string;
  createdAt: Date;
  videos: Record<string, number>;
}

export interface MediaFile {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  kind: 'video' | 'image' | 'thumbnail' | 'other';
}

/** Resume data kept in post_targets.publish_state. */
export interface PublishState {
  // YouTube
  uploadSessionEnc?: string;
  bytesSent?: number;
  videoId?: string;
  /** Release time handed to YouTube. YouTube publishes at this moment by itself. */
  publishAt?: string;
  uploadedAt?: string;
  thumbnail?: 'done' | 'failed';
  // Instagram
  containerId?: string;
  containerAt?: string;
  containerReady?: boolean;
  publishRequestedAt?: string;
}

export interface PublishContext {
  target: {
    id: string;
    platform: Platform;
    title: string;
    caption: string;
    metadata: YoutubeMetadata | InstagramMetadata;
    scheduledAt: Date;
  };
  platformAccountId: string;
  media: MediaFile;
  cover: MediaFile | null;
  state: PublishState;
  storage: Storage;
  token: TokenSource;
  now: () => Date;
  signal: AbortSignal;
  seal: (plain: string) => string;
  unseal: (sealed: string) => string;
  /** Persists progress. Throws if this worker no longer owns the job. */
  save: (patch: {
    state?: PublishState;
    status?: Extract<TargetStatus, 'uploading' | 'processing'>;
    progress?: number | null;
    platformPostId?: string;
    warning?: string;
  }) => Promise<void>;
  log: (level: 'info' | 'warn' | 'error', event: string, message: string, response?: unknown, httpStatus?: number) => Promise<void>;
}

export type StepResult =
  | { kind: 'done'; platformPostId: string; url: string | null; publishedAt: Date }
  | { kind: 'wait'; until: Date };

export interface PlatformClient {
  readonly platform: Platform;
  authorizeUrl(input: { state: string; redirectUri: string; codeChallenge: string }): string;
  exchangeCode(input: { code: string; redirectUri: string; codeVerifier: string }): Promise<TokenSet>;
  /** Left out when this kind of token cannot be renewed, only replaced by signing in again. */
  refresh?(tokens: { accessToken: string; refreshToken: string | null }): Promise<TokenSet>;
  revoke(tokens: { accessToken: string; refreshToken: string | null }): Promise<void>;
  /** Scopes that must be present, or publishing is impossible. */
  missingScopes(granted: string[]): string[];
  /** `taken` is given while connecting, when one sign-in may offer several accounts: the ones other slots already have. */
  profile(token: TokenSource, account: { id: string | null; taken?: string[] }): Promise<ProfileInfo>;
  publish(ctx: PublishContext): Promise<StepResult>;
  history(token: TokenSource, profile: { platformAccountId: string; metadata: Record<string, unknown> }, want: HistoryRequest): Promise<HistoryItem[]>;
  daily(token: TokenSource, platformAccountId: string, from: string, to: string): Promise<DailyMetrics[]>;
  /** Only where reach arrives as separate daily files. Returns the files created after `after`. */
  reachReports?(token: TokenSource, after: Date | null): Promise<ReachReport[]>;
}
