import {
  INSTAGRAM_LIMITS as IG,
  YOUTUBE_LIMITS as YT,
  type InstagramMediaType,
  type MediaKind,
  type Platform,
} from './constants.ts';
import type { InstagramMetadata, YoutubeMetadata } from './schemas.ts';

/**
 * Platform rules, shared by the studio (live feedback) and the server (enforcement).
 * An `error` stops scheduling; a `warning` is advice the platform may or may not act on.
 */
export interface RuleIssue {
  field: 'media' | 'title' | 'caption' | 'tags' | 'hashtags' | 'cover';
  severity: 'error' | 'warning';
  message: string;
}

export interface RuleMedia {
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
}

/** YouTube counts separators, and adds two quotation marks around any tag that contains a space. */
export function youtubeTagLength(tags: readonly string[]): number {
  const own = tags.reduce((sum, tag) => sum + tag.length + (tag.includes(' ') ? 2 : 0), 0);
  return own + Math.max(0, tags.length - 1);
}

export function normaliseHashtag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
}

export function parseHashtags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of text.split(/[\s,#]+/)) {
    const tag = normaliseHashtag(piece);
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

/** The exact text sent to Instagram: the caption, a blank line, then the hashtags. */
export function composeInstagramCaption(caption: string, hashtags: readonly string[]): string {
  const tags = hashtags.map((t) => `#${normaliseHashtag(t)}`).filter((t) => t.length > 1).join(' ');
  return [caption.trim(), tags].filter(Boolean).join('\n\n');
}

export function defaultInstagramType(kind: MediaKind | undefined): InstagramMediaType {
  return kind === 'image' ? 'IMAGE' : 'REELS';
}

const countMatches = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

function youtubeIssues(title: string, description: string, meta: YoutubeMetadata, media: RuleMedia | null): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const add = (field: RuleIssue['field'], message: string, severity: RuleIssue['severity'] = 'error') =>
    issues.push({ field, message, severity });

  if (!title.trim()) add('title', 'YouTube needs a video title.');
  if ([...title].length > YT.titleChars) add('title', `YouTube titles can be at most ${YT.titleChars} characters.`);
  if (/[<>]/.test(title)) add('title', 'YouTube does not allow < or > in titles.');
  if ([...description].length > YT.descriptionChars)
    add('caption', `YouTube descriptions can be at most ${YT.descriptionChars.toLocaleString('en-US')} characters.`);
  if (/[<>]/.test(description)) add('caption', 'YouTube does not allow < or > in descriptions.');
  if (youtubeTagLength(meta.tags) > YT.tagChars) add('tags', `Tags can add up to at most ${YT.tagChars} characters.`);
  if (media) {
    if (media.kind !== 'video') add('media', 'YouTube accepts video only. Choose a video file.');
    if (media.sizeBytes > YT.videoBytes) add('media', 'YouTube accepts videos up to 256 GB.');
  }
  return issues;
}

function instagramIssues(caption: string, meta: InstagramMetadata, media: RuleMedia | null): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const add = (field: RuleIssue['field'], message: string, severity: RuleIssue['severity'] = 'error') =>
    issues.push({ field, message, severity });

  const text = composeInstagramCaption(caption, meta.hashtags);
  if (meta.mediaType !== 'STORIES') {
    if ([...text].length > IG.captionChars)
      add('caption', `The caption with its hashtags can be at most ${IG.captionChars.toLocaleString('en-US')} characters.`);
    if (countMatches(text, /#[\p{L}\p{M}\p{N}_]+/gu) > IG.hashtags)
      add('hashtags', `Instagram allows at most ${IG.hashtags} hashtags, counting any inside the caption.`);
    if (countMatches(text, /(^|\s)@[\w.]+/g) > IG.mentions)
      add('caption', `Instagram allows at most ${IG.mentions} @mentions.`);
  } else if (text) {
    add('caption', 'Instagram ignores captions on Stories.', 'warning');
  }

  if (!media) return issues;
  const wantsVideo = meta.mediaType === 'REELS' || (meta.mediaType === 'STORIES' && media.kind === 'video');
  if (meta.mediaType === 'REELS' && media.kind !== 'video') add('media', 'A Reel needs a video file.');
  else if (meta.mediaType === 'IMAGE' && media.kind !== 'image') add('media', 'An image post needs an image file.');
  else if (wantsVideo) {
    if (!['video/mp4', 'video/quicktime'].includes(media.mimeType)) add('media', 'Instagram accepts MP4 or MOV video only.');
    const story = meta.mediaType === 'STORIES';
    const maxBytes = story ? IG.storyBytes : IG.reelBytes;
    const maxSeconds = story ? IG.storyMaxSeconds : IG.reelMaxSeconds;
    const name = story ? 'Story videos' : 'Reels';
    if (media.sizeBytes > maxBytes) add('media', `${name} can be at most ${mb(maxBytes)} through the Instagram API.`);
    if (media.durationSeconds !== null) {
      if (media.durationSeconds < IG.reelMinSeconds) add('media', `${name} must be at least ${IG.reelMinSeconds} seconds long.`);
      if (media.durationSeconds > maxSeconds)
        add('media', `${name} can be at most ${story ? '60 seconds' : '15 minutes'} long.`);
    }
    if (media.width && media.height && Math.abs(media.width / media.height - 9 / 16) > 0.02)
      add('media', 'This video is not 9:16, so Instagram may crop it or add blank space.', 'warning');
  } else {
    if (media.mimeType !== 'image/jpeg') add('media', 'Instagram accepts JPEG images only.');
    if (media.sizeBytes > IG.imageBytes) add('media', `Instagram images can be at most ${mb(IG.imageBytes)}.`);
    if (meta.mediaType === 'IMAGE' && media.width && media.height) {
      const ratio = media.width / media.height;
      if (ratio < IG.imageMinRatio - 0.01 || ratio > IG.imageMaxRatio + 0.01)
        add('media', 'Image posts should be between 4:5 and 1.91:1. Instagram may reject this shape.', 'warning');
    }
  }
  return issues;
}

export type RuleTarget =
  | { platform: 'youtube'; title: string; caption: string; metadata: YoutubeMetadata }
  | { platform: 'instagram'; title: string; caption: string; metadata: InstagramMetadata };

export function checkTarget(target: RuleTarget, media: RuleMedia | null, cover: RuleMedia | null = null): RuleIssue[] {
  const issues =
    target.platform === 'youtube'
      ? youtubeIssues(target.title, target.caption, target.metadata, media)
      : instagramIssues(target.caption, target.metadata, media);
  if (!media) issues.unshift({ field: 'media', severity: 'error', message: 'Choose a file to publish.' });
  if (cover) {
    if (target.platform === 'youtube') {
      if (!['image/jpeg', 'image/png'].includes(cover.mimeType))
        issues.push({ field: 'cover', severity: 'error', message: 'YouTube thumbnails must be JPEG or PNG.' });
      if (cover.sizeBytes > YT.thumbnailBytes)
        issues.push({ field: 'cover', severity: 'error', message: `YouTube thumbnails can be at most ${mb(YT.thumbnailBytes)}.` });
    } else {
      if (cover.mimeType !== 'image/jpeg')
        issues.push({ field: 'cover', severity: 'error', message: 'Instagram covers must be JPEG.' });
      if (cover.sizeBytes > IG.imageBytes)
        issues.push({ field: 'cover', severity: 'error', message: `Instagram covers can be at most ${mb(IG.imageBytes)}.` });
    }
  }
  return issues;
}

/** Vertical or square video up to three minutes is treated by YouTube as a Short. */
export function isYoutubeShort(media: Pick<RuleMedia, 'durationSeconds' | 'width' | 'height'>): boolean {
  return (
    media.durationSeconds !== null &&
    media.durationSeconds <= 180 &&
    media.width !== null &&
    media.height !== null &&
    media.height >= media.width
  );
}

export interface Comparison {
  tone: 'up' | 'same' | 'down';
  /** 2 is twice the usual views. */
  ratio: number;
}
/** How a post did next to what its account usually gets. Says nothing while it is too early to tell. */
export function compareWithUsual(views: number | null | undefined, usual: number | null | undefined, publishedAt: Date | null, now: Date): Comparison | null {
  if (views == null || !usual || !publishedAt || now.getTime() - publishedAt.getTime() < 3 * 86_400_000) return null;
  const ratio = views / usual;
  return { ratio, tone: ratio >= 1.25 ? 'up' : ratio > 0.75 ? 'same' : 'down' };
}

/** Accepts only links that point at a real post page on the target platform. */
export function parsePlatformUrl(platform: Platform, raw: string): { url: string; postId: string | null } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (platform === 'youtube') {
    const id =
      host === 'youtu.be'
        ? url.pathname.slice(1)
        : host === 'youtube.com'
          ? (url.searchParams.get('v') ?? /^\/(?:shorts|live)\/([\w-]+)/.exec(url.pathname)?.[1] ?? '')
          : '';
    return /^[\w-]{11}$/.test(id) ? { url: url.toString(), postId: id } : null;
  }
  return host === 'instagram.com' && /^\/(?:[\w.]+\/)?(p|reel|reels|tv|stories)\/[\w.-]+/.test(url.pathname)
    ? { url: `https://www.instagram.com${url.pathname}`, postId: null }
    : null;
}

/** The owner's page for a video: its analytics once it is live, its details while it still waits. */
export const youtubeStudioUrl = (videoId: string, live: boolean) => `https://studio.youtube.com/video/${encodeURIComponent(videoId)}/${live ? 'analytics/tab-overview/period-default' : 'edit'}`;

/** What two links to the same post have in common: YouTube's video id, or Instagram's short code. */
export function postKey(platform: Platform, raw: string): string | null {
  const link = parsePlatformUrl(platform, raw);
  return link && (link.postId ?? /\/(?:p|reel|reels|tv)\/([\w-]+)/.exec(link.url)?.[1] ?? null);
}
