import { z } from 'zod';
import {
  IDEA_STAGES,
  INSTAGRAM_MEDIA_TYPES,
  MEDIA_KINDS,
  NOTIFICATION_TYPES,
  PLATFORMS,
  PRIVACY_STATUSES,
  PUBLISH_METHODS,
  PUSH_HOSTS,
  TARGET_STATUSES,
  UPLOAD_STATES,
  YOUTUBE_CATEGORIES,
} from './constants.ts';
import { isValidTimezone } from './time.ts';
import { videoTextsSchema } from './videos.ts';

export const uuid = z.guid();
export const isoInstant = z.iso.datetime({ offset: true });
const shortText = (max: number) => z.string().trim().max(max);

export const youtubeMetadataSchema = z.object({
  tags: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  categoryId: z
    .string()
    .refine((id) => YOUTUBE_CATEGORIES.some((c) => c.id === id), 'Choose a category from the list.')
    .default('22'),
  privacyStatus: z.enum(PRIVACY_STATUSES).default('public'),
  madeForKids: z.boolean().default(false),
  notifySubscribers: z.boolean().default(true),
  containsSyntheticMedia: z.boolean().default(false),
});
export type YoutubeMetadata = z.infer<typeof youtubeMetadataSchema>;

export const instagramMetadataSchema = z.object({
  mediaType: z.enum(INSTAGRAM_MEDIA_TYPES).default('REELS'),
  hashtags: z.array(z.string().trim().min(1).max(100)).max(60).default([]),
  shareToFeed: z.boolean().default(true),
  /** Frame to use as the Reel cover when no cover image is attached. */
  coverFrameMs: z.number().int().min(0).nullable().default(null),
  altText: z.string().trim().max(1000).default(''),
});
export type InstagramMetadata = z.infer<typeof instagramMetadataSchema>;

const targetBase = {
  id: uuid.optional(),
  accountId: uuid,
  title: shortText(300).default(''),
  caption: z.string().max(10_000).default(''),
  coverAssetId: uuid.nullable().default(null),
  publishMethod: z.enum(PUBLISH_METHODS).default('auto'),
  scheduledAt: isoInstant.nullable().default(null),
};

export const targetInputSchema = z.discriminatedUnion('platform', [
  z.object({ platform: z.literal('youtube'), metadata: youtubeMetadataSchema, ...targetBase }),
  z.object({ platform: z.literal('instagram'), metadata: instagramMetadataSchema, ...targetBase }),
]);
export type TargetInput = z.infer<typeof targetInputSchema>;

export const POST_ACTIONS = ['draft', 'schedule', 'publish_now'] as const;
export const postInputSchema = z.object({
  /** Makes creation idempotent: a repeated submit returns the post that already exists. */
  clientToken: uuid.optional(),
  title: shortText(300).default(''),
  mediaAssetId: uuid.nullable().default(null),
  /** The video from Ideas this post is about. Left out, it stays as it is. */
  videoId: uuid.nullable().optional(),
  action: z.enum(POST_ACTIONS),
  targets: z.array(targetInputSchema).max(20),
});
export type PostInput = z.infer<typeof postInputSchema>;

export const bulkInputSchema = z.object({
  clientToken: uuid,
  items: z.array(postInputSchema.omit({ action: true, clientToken: true })).min(1).max(50),
});
export type BulkInput = z.infer<typeof bulkInputSchema>;

export const rescheduleSchema = z.object({ scheduledAt: isoInstant });
export const reorderSchema = z.object({ accountId: uuid, orderedIds: z.array(uuid).min(2).max(200) });
/** With nothing filled in, it is simply the user's word that it is done. */
export const markPostedSchema = z.object({
  url: z.url().max(500).optional(),
  /** A post already found on the platform, which turns out to be this one. */
  matchId: uuid.optional(),
});
export type MarkPosted = z.infer<typeof markPostedSchema>;

const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (typeof v === 'string' && v !== '' ? v.split(',') : undefined), z.array(item).optional());

export const targetQuerySchema = z.object({
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  platform: z.enum(PLATFORMS).optional(),
  accountId: csv(uuid),
  status: csv(z.enum(TARGET_STATUSES)),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(['scheduled_asc', 'scheduled_desc', 'published_desc', 'updated_desc', 'views_desc', 'likes_desc', 'followers_desc']).default('scheduled_desc'),
  limit: z.coerce.number().int().min(1).max(1000).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type TargetQuery = z.infer<typeof targetQuerySchema>;

export const uploadInitSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().max(100),
  sizeBytes: z.number().int().positive(),
  kind: z.enum(MEDIA_KINDS).optional(),
  durationSeconds: z.number().positive().max(86_400).nullable().optional(),
  width: z.number().int().positive().max(20_000).nullable().optional(),
  height: z.number().int().positive().max(20_000).nullable().optional(),
});
export type UploadInit = z.infer<typeof uploadInitSchema>;
export const uploadPartsSchema = z.object({ partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(50) });

export const mediaQuerySchema = z.object({
  kind: z.enum(MEDIA_KINDS).optional(),
  search: z.string().trim().max(200).optional(),
  used: z.enum(['used', 'unused']).optional(),
  sort: z.enum(['newest', 'oldest', 'name', 'largest']).default('newest'),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
});
export type MediaQuery = z.infer<typeof mediaQuerySchema>;

const wallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 18:00.');
export const settingsPatchSchema = z
  .object({
    timezone: z.string().refine(isValidTimezone, 'Unknown timezone.'),
    theme: z.enum(['dark', 'light']),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    defaultTime: wallTime,
    reminderMinutes: z.number().int().min(5).max(1440),
    youtubeLeadMinutes: z.number().int().min(0).max(1440),
    lateGraceHours: z.number().int().min(1).max(72),
    youtubeDefaults: youtubeMetadataSchema.omit({ tags: true }),
    notificationPrefs: z.partialRecord(z.enum(NOTIFICATION_TYPES), z.boolean()),
  })
  .partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;
export const profilePatchSchema = z.object({ displayName: shortText(80).min(1) });

export const accountPatchSchema = z.object({ label: shortText(60).min(1) });
export const accountCreateSchema = z.object({ platform: z.enum(PLATFORMS), label: shortText(60).optional() });
export const oauthCompleteSchema = z.object({ code: z.string().min(1).max(4000), state: z.string().min(20).max(200) });

export const TEMPLATE_KINDS = ['post', 'caption', 'hashtags'] as const;
export const templateInputSchema = z.object({
  name: shortText(80).min(1, 'Give it a name.'),
  kind: z.enum(TEMPLATE_KINDS),
  platform: z.enum(PLATFORMS).nullable().default(null),
  title: shortText(300).default(''),
  caption: z.string().max(10_000).default(''),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
});
export type TemplateInput = z.infer<typeof templateInputSchema>;

/** Room for a whole script. */
const MOST_NOTES = 30_000;
export const ideaInputSchema = z.object({
  title: shortText(200).min(1, 'Write the idea first.'),
  notes: shortText(MOST_NOTES).default(''),
  stage: z.enum(IDEA_STAGES).default('idea'),
  series: shortText(120).default(''),
  part: z.number().int().min(1).max(999).nullable().default(null),
  details: videoTextsSchema.default({}),
});
export type IdeaInput = z.infer<typeof ideaInputSchema>;
export const ideaPatchSchema = z.object({ title: shortText(200).min(1, 'An idea needs a title.'), notes: shortText(MOST_NOTES), stage: z.enum(IDEA_STAGES), details: videoTextsSchema, series: shortText(120), part: z.number().int().min(1).max(999).nullable(), hidden: z.boolean() }).partial();
export type IdeaPatch = z.infer<typeof ideaPatchSchema>;
export const uploadMarkSchema = z.object({ ids: z.array(uuid).min(1).max(300), accountId: uuid, state: z.enum(UPLOAD_STATES) });
export type UploadMark = z.infer<typeof uploadMarkSchema>;

function isPushAddress(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && url.port === '' && !url.username && !url.password && PUSH_HOSTS.some((h) => h.test(url.hostname));
}
const base64Url = (length: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${length}}=*$`), 'This is not a key from a browser.');
export const pushDeviceSchema = z.object({
  endpoint: z.string().max(1000).refine(isPushAddress, 'This browser’s notification service is not supported.'),
  keys: z.object({ p256dh: base64Url(87), auth: base64Url(22) }),
  /** Only reminds the server of this browser, without greeting it. */
  quiet: z.boolean().default(false),
});
export type PushDevice = Pick<z.infer<typeof pushDeviceSchema>, 'endpoint' | 'keys'>;
export const pushRemoveSchema = pushDeviceSchema.pick({ endpoint: true });

export const analyticsQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  accountId: uuid.optional(),
});

export const resultsQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(28) });

const password = z.string().min(8, 'Use at least 8 characters.').max(200);
export const signInSchema = z.object({ email: z.email('Enter a valid email address.'), password: z.string().min(1, 'Enter your password.') });
export const signUpSchema = z.object({ email: z.email('Enter a valid email address.'), password });
export const recoverSchema = z.object({ email: z.email('Enter a valid email address.') });
export const updatePasswordSchema = z.object({ password });
export const sessionHandoffSchema = z.object({ accessToken: z.string().min(20), refreshToken: z.string().min(4) });
