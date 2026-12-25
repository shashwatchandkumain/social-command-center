export const PLATFORMS = ['youtube', 'instagram'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAME: Record<Platform, string> = { youtube: 'YouTube', instagram: 'Instagram' };

export const TARGET_STATUSES = [
  'draft',
  'scheduled',
  'uploading',
  'processing',
  'published',
  'failed',
  'cancelled',
] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];

/** States in which the content, account and time can still be edited freely. */
export const EDITABLE_STATUSES: readonly TargetStatus[] = ['draft', 'scheduled', 'failed', 'cancelled'];
/** States in which a worker has started talking to the platform. */
export const IN_FLIGHT_STATUSES: readonly TargetStatus[] = ['uploading', 'processing'];

export const ACCOUNT_STATUSES = [
  'connected',
  'disconnected',
  'token_expired',
  'reauth_required',
  'publishing_unavailable',
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  token_expired: 'Expired token',
  reauth_required: 'Reauthorization required',
  publishing_unavailable: 'Publishing unavailable',
};

export const PUBLISH_METHODS = ['auto', 'manual'] as const;
export type PublishMethod = (typeof PUBLISH_METHODS)[number];

export const PRIVACY_STATUSES = ['public', 'unlisted', 'private'] as const;
export type PrivacyStatus = (typeof PRIVACY_STATUSES)[number];

export const INSTAGRAM_MEDIA_TYPES = ['REELS', 'IMAGE', 'STORIES'] as const;
export type InstagramMediaType = (typeof INSTAGRAM_MEDIA_TYPES)[number];
export const INSTAGRAM_MEDIA_TYPE_LABEL: Record<InstagramMediaType, string> = {
  REELS: 'Reel',
  IMAGE: 'Image post',
  STORIES: 'Story',
};

export const MEDIA_KINDS = ['video', 'image', 'thumbnail', 'other'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Categories YouTube lets a creator assign to a new upload. */
export const YOUTUBE_CATEGORIES: ReadonlyArray<{ id: string; name: string }> = [
  { id: '1', name: 'Film & Animation' },
  { id: '2', name: 'Autos & Vehicles' },
  { id: '10', name: 'Music' },
  { id: '15', name: 'Pets & Animals' },
  { id: '17', name: 'Sports' },
  { id: '19', name: 'Travel & Events' },
  { id: '20', name: 'Gaming' },
  { id: '22', name: 'People & Blogs' },
  { id: '23', name: 'Comedy' },
  { id: '24', name: 'Entertainment' },
  { id: '25', name: 'News & Politics' },
  { id: '26', name: 'Howto & Style' },
  { id: '27', name: 'Education' },
  { id: '28', name: 'Science & Technology' },
  { id: '29', name: 'Nonprofits & Activism' },
];

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const YOUTUBE_LIMITS = {
  titleChars: 100,
  descriptionChars: 5000,
  tagChars: 500,
  videoBytes: 256 * GB,
  thumbnailBytes: 50 * MB,
} as const;

export const INSTAGRAM_LIMITS = {
  captionChars: 2200,
  hashtags: 30,
  mentions: 20,
  imageBytes: 8 * MB,
  reelBytes: 300 * MB,
  reelMinSeconds: 3,
  reelMaxSeconds: 15 * 60,
  storyBytes: 100 * MB,
  storyMaxSeconds: 60,
  imageMinRatio: 4 / 5,
  imageMaxRatio: 1.91,
} as const;

export const UPLOAD_MIME_TYPES: Record<string, MediaKind> = {
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
  'video/x-matroska': 'video',
  'video/x-msvideo': 'video',
  'video/mpeg': 'video',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
};

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const NOTIFICATION_TYPES = [
  'post_approaching',
  'post_published',
  'post_failed',
  'post_processing',
  'job_delayed',
  'account_reauth',
  'manual_reminder',
  'post_hit',
  'milestone',
  'weekly_recap',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const NOTIFICATION_TYPE_LABEL: Record<NotificationType, string> = {
  post_approaching: 'A scheduled post is coming up',
  post_published: 'A post was published',
  post_failed: 'A publishing attempt failed',
  post_processing: 'An upload is processing',
  job_delayed: 'A scheduled post is running late',
  account_reauth: 'An account needs reconnecting',
  manual_reminder: 'It is time to post something by hand',
  post_hit: 'A post takes off',
  milestone: 'An account reaches a round number of followers',
  weekly_recap: 'Your week in numbers, every Monday morning',
};

/** Round numbers worth celebrating. */
export const MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000];
export const IDEA_STAGES = ['idea', 'making', 'ready'] as const;
export type IdeaStage = (typeof IDEA_STAGES)[number];
/** Where a video stands on one account: still to upload, up, or never meant for it. */
export const UPLOAD_STATES = ['todo', 'done', 'skip'] as const;
export type UploadState = (typeof UPLOAD_STATES)[number];

/** The services browsers use to deliver notifications. The server sends to nothing else. */
export const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];
