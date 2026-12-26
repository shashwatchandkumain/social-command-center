import type {
  AccountStatus,
  IdeaStage,
  MediaKind,
  NotificationType,
  Platform,
  PublishMethod,
  TargetStatus,
  UploadState,
} from './constants.ts';
import type { InstagramMetadata, TemplateInput, YoutubeMetadata } from './schemas.ts';
import type { VideoInput } from './videos.ts';

/** Shapes returned by the API. Instants are UTC ISO strings. `null` metrics mean "not available", never zero. */

export interface UserSettings {
  timezone: string;
  theme: 'dark' | 'light';
  weekStartsOn: 0 | 1;
  defaultTime: string;
  reminderMinutes: number;
  youtubeLeadMinutes: number;
  lateGraceHours: number;
  youtubeDefaults: Omit<YoutubeMetadata, 'tags'>;
  notificationPrefs: Partial<Record<NotificationType, boolean>>;
}

export interface AccountDto {
  id: string;
  platform: Platform;
  slot: number;
  label: string;
  status: AccountStatus;
  statusReason: string | null;
  name: string | null;
  username: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  accountType: string | null;
  followersCount: number | null;
  connectedAt: string | null;
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
  analyticsNote: string | null;
  scheduledCount: number;
  publishedCount: number;
  nextScheduledAt: string | null;
}

export interface MeDto {
  user: { id: string; email: string; displayName: string };
  settings: UserSettings;
  sandbox: boolean;
}

export interface SystemStatusDto {
  sandbox: boolean;
  worker: { online: boolean; lastSeenAt: string | null };
  /** How long the server needs for 95 of 100 answers. Null until there are enough to tell. */
  speed: { p95Ms: number; answers: number } | null;
  database: true;
  storage: { configured: boolean; missing: string[]; problem: string | null; maxUploadBytes: number; publicForInstagram: boolean };
  youtube: { configured: boolean; missing: string[]; redirectUri: string };
  instagram: { configured: boolean; missing: string[]; redirectUri: string };
}

export interface MediaDto {
  id: string;
  kind: MediaKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'uploading' | 'ready';
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  posterUrl: string | null;
  url: string | null;
  createdAt: string;
  usedCount: number;
  activeCount: number;
}

export interface PlanDto {
  title: string;
  caption: string;
  scheduledAt: string | null;
}

export interface TargetDto {
  id: string;
  postId: string;
  accountId: string;
  platform: Platform;
  accountLabel: string;
  accountUsername: string | null;
  accountAvatarUrl: string | null;
  accountSlot: number;
  accountStatus: AccountStatus;
  source: 'app' | 'imported';
  /** The video from Ideas this post is about. */
  videoId: string | null;
  title: string;
  caption: string;
  metadata: YoutubeMetadata | InstagramMetadata;
  status: TargetStatus;
  publishMethod: PublishMethod;
  scheduledAt: string | null;
  publishedAt: string | null;
  publishedVia: 'api' | 'manual' | 'imported' | null;
  publishedUrl: string | null;
  platformPostId: string | null;
  mediaAssetId: string | null;
  mediaKind: MediaKind | null;
  mediaDurationSeconds: number | null;
  coverAssetId: string | null;
  thumbnailUrl: string | null;
  progress: number | null;
  /** The file is already on the platform, which will release it at the scheduled time. */
  handedOff: boolean;
  /** A post made by hand whose time has come. */
  awaitingManualPost: boolean;
  /** What was planned, once the real post has taken its place. */
  plan: PlanDto | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
  nextAttemptAt: string | null;
  attempts: number;
  warnings: string[];
  /** The latest numbers from the platform. Null until the first ones arrive. */
  metrics: Metrics | null;
  metricsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface PostDto {
  id: string;
  title: string;
  source: 'app' | 'imported';
  /** The video from Ideas this post is about. */
  videoId: string | null;
  media: MediaDto | null;
  targets: Array<TargetDto & { cover: MediaDto | null }>;
  createdAt: string;
  updatedAt: string;
}

export interface LogDto {
  id: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  message: string;
  httpStatus: number | null;
  attempt: number | null;
  response: unknown;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  targetId: string | null;
  postId: string | null;
  accountId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface OverviewDto {
  counts: {
    scheduled: number;
    publishedThisMonth: number;
    drafts: number;
    failed: number;
    connectedAccounts: number;
    totalAccounts: number;
  };
  next: TargetDto | null;
  /** Posts to make by hand whose time has come. */
  due: TargetDto[];
  recentFailures: TargetDto[];
  publishedByWeek: Array<{ weekStart: string; youtube: number; instagram: number }>;
  publishedByMonth: Array<{ month: string; count: number }>;
  byAccount: Array<{ accountId: string; published: number; scheduled: number }>;
}

export interface Metrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  /** Instagram: how many accounts saw it. */
  reach: number | null;
  /** YouTube: how often the thumbnail was shown. */
  impressions: number | null;
  interactions: number | null;
  /** Net change: gained minus lost. */
  followers: number | null;
  profileVisits: number | null;
  watchMinutes: number | null;
  avgViewSeconds: number | null;
  avgViewPercent: number | null;
}
export type MetricKey = keyof Metrics;

export interface AnalyticsDto {
  accounts: Array<{
    accountId: string;
    platform: Platform;
    totals: Metrics;
    note: string | null;
    lastSyncedAt: string | null;
  }>;
  daily: Array<{ date: string; accountId: string; metrics: Metrics }>;
}

/** The latest full days an account has reported, next to the same number of days before them. */
export interface ResultsDto {
  days: number;
  accounts: Array<{
    accountId: string;
    platform: Platform;
    from: string | null;
    to: string | null;
    now: Metrics;
    /** Null while there is not enough history for a fair comparison. */
    before: Metrics | null;
    /** Set for numbers that only started being recorded partway through. */
    since: { followers: string | null; impressions: string | null };
    /** The middle value of recent posts. Null until there are enough of them. */
    usualViews: number | null;
    note: string | null;
    lastSyncedAt: string | null;
  }>;
}
export interface PostResultsDto {
  /** Running totals, one entry per day on record. */
  history: Array<{ date: string; metrics: Metrics }>;
  /** How the whole account's followers moved on the day of posting and the next, when the platform gives no number for the post. */
  accountFollowers: { change: number; complete: boolean } | null;
}

/** When an account's posts do well, on a log scale around its usual views. Only hours with enough posts are listed. */
export interface TimingDto {
  hours: Array<{ hour: number; minute: number; posts: number; effect: number }>;
  /** Monday first. */
  weekdays: number[];
}
/** Something that made a difference often enough to be more than chance. */
export interface FindingDto {
  key: string;
  text: string;
  /** Views next to the account's other posts: 1.6 is 60% more. */
  lift: number;
  posts: number;
}
export interface JudgedPostDto {
  id: string;
  title: string;
  caption: string;
  platform: Platform;
  accountId: string;
  thumbnailUrl: string | null;
  publishedAt: string;
  views: number;
  /** Times the account's usual views. */
  ratio: number;
  reasons: string[];
  tip: string | null;
}
export interface CoachDto {
  accounts: Array<{
    accountId: string;
    /** Posts old enough to be judged. */
    judged: number;
    usualViews: number | null;
    timing: TimingDto | null;
    /** Weekday (Monday is 1) by three-hour block of the day. */
    grid: Array<{ weekday: number; block: number; posts: number; lift: number }>;
    findings: FindingDto[];
    hits: JudgedPostDto[];
    flops: JudgedPostDto[];
    rhythm: { days: Record<string, number>; streakWeeks: number; perWeek: number };
    goal: { followers: number; target: number; perDay: number; date: string | null } | null;
  }>;
  /** Did well on one platform and was not found on the sister account. */
  carry: Array<JudgedPostDto & { toAccountId: string }>;
}

export interface IdeaDto {
  id: string;
  title: string;
  notes: string;
  stage: IdeaStage;
  /** Empty for one that was added by hand and stands alone. */
  series: string;
  part: number | null;
  channel: string;
  hidden: boolean;
  details: VideoDetails;
  uploads: Array<{
    accountId: string;
    state: UploadState;
    /** The post on the calendar that was planned for this video, or recognised as it. */
    post: { id: string; at: string; kind: 'published' | 'scheduled' | 'planned' } | null;
  }>;
  createdAt: string;
  updatedAt: string;
}
/** The texts that go with an upload. */
export type VideoDetails = Pick<VideoInput, 'version' | 'category' | 'progress' | 'seconds' | 'youtubeTitle' | 'otherTitles' | 'description' | 'tags' | 'comment' | 'caption' | 'script'>;
export interface ImportedDto {
  added: number;
  changed: number;
  same: number;
}

export interface TemplateDto extends TemplateInput {
  id: string;
  createdAt: string;
}

export interface RecentCaptionDto {
  targetId: string;
  platform: Platform;
  accountLabel: string;
  title: string;
  caption: string;
  hashtags: string[];
  usedAt: string;
}

export interface UploadSessionDto {
  asset: MediaDto;
  partSize: number;
  partCount: number;
  uploadedParts: number[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
