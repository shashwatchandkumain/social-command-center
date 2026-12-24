import type {
  AccountStatus,
  MediaKind,
  NotificationType,
  Platform,
  PublishMethod,
  TargetStatus,
} from './constants.ts';
import type { InstagramMetadata, TemplateInput, YoutubeMetadata } from './schemas.ts';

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
  /** A manual post whose time has come. */
  awaitingManualPost: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
  nextAttemptAt: string | null;
  attempts: number;
  warnings: string[];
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
  upcomingWeek: TargetDto[];
  recentlyPublished: TargetDto[];
  recentFailures: TargetDto[];
  publishedByWeek: Array<{ weekStart: string; youtube: number; instagram: number }>;
  publishedByMonth: Array<{ month: string; count: number }>;
  byAccount: Array<{ accountId: string; published: number; scheduled: number }>;
}

export interface Metrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  subscribersGained: number | null;
  reach: number | null;
  interactions: number | null;
  shares: number | null;
  saves: number | null;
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
  topPosts: Array<{ target: TargetDto; metrics: Metrics; capturedAt: string }>;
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
