import type { InstagramMetadata, MetricKey, Platform, TargetDto } from '@scc/shared';
import { compact, duration } from '@/lib/format.ts';

const DAY = 86_400_000;

export const METRIC_LABEL: Record<MetricKey, string> = {
  views: 'Views',
  likes: 'Likes',
  comments: 'Comments',
  shares: 'Shares',
  saves: 'Saves',
  reach: 'Reach',
  impressions: 'Impressions',
  interactions: 'Interactions',
  followers: 'Followers gained',
  profileVisits: 'Profile visits',
  watchMinutes: 'Watch time',
  avgViewSeconds: 'Avg. watched',
  avgViewPercent: 'Avg. watched',
};
export const followerWord = (p: Platform) => (p === 'youtube' ? 'Subscribers' : 'Followers');

/** "+48", "−3", "0". */
export const signed = (n: number) => (n > 0 ? `+${compact(n)}` : n < 0 ? `−${compact(-n)}` : '0');
const hours = (minutes: number) => (minutes < 60 ? `${Math.round(minutes)} min` : `${compact(minutes / 60)} h`);

export interface Stat {
  key: MetricKey;
  label: string;
  /** Null when there is no number, and then `why` says the reason. */
  text: string | null;
  /** A second, smaller figure. */
  note?: string;
  why: string;
}

/** YouTube's detailed numbers run two or three days behind the simple ones. */
const tooNew = (t: TargetDto) => t.publishedAt !== null && Date.now() - Date.parse(t.publishedAt) < 4 * DAY;

function stat(t: TargetDto, key: MetricKey): Stat {
  const m = t.metrics;
  const v = m?.[key] ?? null;
  let text = v === null ? null : compact(v);
  if (v !== null && key === 'followers') text = signed(v);
  if (v !== null && key === 'watchMinutes') text = hours(v);
  if (v !== null && key === 'avgViewSeconds') text = duration(v);
  const late = t.platform === 'youtube' && !['views', 'likes', 'comments'].includes(key);
  return {
    key,
    label: key === 'followers' ? followerWord(t.platform) : METRIC_LABEL[key],
    text,
    note: key === 'avgViewSeconds' && m?.avgViewPercent != null ? `${Math.round(m.avgViewPercent)}%` : undefined,
    why: late && tooNew(t) ? 'YouTube sends these two to three days after posting.' : key === 'impressions' ? 'YouTube only counts this for videos posted after you connected the channel.' : `${t.platform === 'youtube' ? 'YouTube' : 'Instagram'} gave no number for this post.`,
  };
}

/** The five numbers worth seeing at a glance. The last one differs, because Instagram has no follower count for Reels. */
export function mainStats(t: TargetDto): Stat[] {
  const keys: MetricKey[] =
    t.platform === 'youtube' ? ['views', 'impressions', 'likes', 'comments', 'followers'] : ['views', 'reach', 'likes', 'comments', t.metrics?.followers == null ? 'shares' : 'followers'];
  return keys.map((k) => stat(t, k));
}
export function allStats(t: TargetDto): Stat[] {
  const keys: MetricKey[] =
    t.platform === 'youtube'
      ? ['views', 'impressions', 'likes', 'followers', 'comments', 'shares', 'watchMinutes', 'avgViewSeconds']
      : ['views', 'reach', 'likes', 'comments', 'shares', 'saves', 'avgViewSeconds', 'followers', 'profileVisits'];
  // On Instagram the last three depend on the kind of post, so the ones that do not apply are left out.
  return keys.map((k) => stat(t, k)).filter((s) => s.text !== null || !['avgViewSeconds', 'followers', 'profileVisits'].includes(s.key) || t.platform === 'youtube');
}

export const isStory = (t: TargetDto) => t.platform === 'instagram' && t.source === 'app' && (t.metadata as InstagramMetadata).mediaType === 'STORIES';

export interface Verdict {
  tone: 'up' | 'same' | 'down';
  text: string;
}
/** How a post did next to what this account usually gets. Says nothing while it is too early to tell. */
export function verdict(t: TargetDto, usualViews: number | null | undefined): Verdict | null {
  const views = t.metrics?.views;
  if (views == null || !usualViews || !t.publishedAt || Date.now() - Date.parse(t.publishedAt) < 3 * DAY) return null;
  const ratio = views / usualViews;
  if (ratio >= 1.25) return { tone: 'up', text: `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× your usual views` };
  if (ratio > 0.75) return { tone: 'same', text: 'About your usual views' };
  return { tone: 'down', text: ratio < 0.01 ? 'Under 1% of your usual views' : `${Math.round(ratio * 100)}% of your usual views` };
}
