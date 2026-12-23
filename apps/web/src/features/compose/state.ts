import {
  checkTarget,
  defaultInstagramType,
  EDITABLE_STATUSES,
  utcToZonedParts,
  zonedToUtcIso,
  type AccountDto,
  type InstagramMediaType,
  type InstagramMetadata,
  type MediaDto,
  type Platform,
  type PostDto,
  type PrivacyStatus,
  type PublishMethod,
  type RuleIssue,
  type RuleTarget,
  type TargetInput,
  type UserSettings,
  type YoutubeMetadata,
} from '@scc/shared';
import { DateTime } from 'luxon';

/** What one account will publish. Both platforms' fields live side by side, so switching or copying loses nothing. */
export interface AccountDraft {
  title: string;
  caption: string;
  tags: string[];
  hashtags: string[];
  categoryId: string;
  privacyStatus: PrivacyStatus;
  madeForKids: boolean;
  notifySubscribers: boolean;
  containsSyntheticMedia: boolean;
  mediaType: InstagramMediaType;
  shareToFeed: boolean;
  altText: string;
  cover: MediaDto | null;
  publishMethod: PublishMethod;
  /** Set when this account goes out at its own time instead of the shared one. */
  ownTime: { date: string; time: string } | null;
}
export type Action = 'schedule' | 'publish_now' | 'draft';
export interface Studio {
  media: MediaDto | null;
  selected: string[];
  drafts: Record<string, AccountDraft>;
  when: { date: string; time: string };
  action: Action;
}

export function emptyDraft(settings: UserSettings, account: AccountDto | undefined, media: MediaDto | null): AccountDraft {
  return {
    title: '',
    caption: '',
    tags: [],
    hashtags: [],
    ...settings.youtubeDefaults,
    mediaType: defaultInstagramType(media?.kind),
    shareToFeed: true,
    altText: '',
    cover: null,
    // Without a connection the app cannot publish, but it can still remind.
    publishMethod: account && (account.status === 'disconnected' || account.status === 'publishing_unavailable') ? 'manual' : 'auto',
    ownTime: null,
  };
}

/** The next time the usual hour comes around, with enough room to upload first. */
export function defaultWhen(settings: UserSettings): { date: string; time: string } {
  const now = DateTime.now().setZone(settings.timezone);
  const [h, m] = settings.defaultTime.split(':').map(Number);
  let at = now.set({ hour: h!, minute: m!, second: 0, millisecond: 0 });
  if (at < now.plus({ minutes: 20 })) at = at.plus({ days: 1 });
  return { date: at.toFormat('yyyy-MM-dd'), time: settings.defaultTime };
}

export function newStudio(settings: UserSettings, accounts: AccountDto[], params: URLSearchParams, media: MediaDto | null): Studio {
  const usual = defaultWhen(settings);
  const date = params.get('date');
  let time = params.get('time') ?? settings.defaultTime;
  if (date && !params.get('time')) {
    // The usual time may already be over on the chosen day.
    const at = zonedToUtcIso(date, time, settings.timezone);
    if (at && Date.parse(at) < Date.now()) time = DateTime.now().setZone(settings.timezone).plus({ hours: 1 }).startOf('hour').plus({ hours: 1 }).toFormat('HH:mm');
  }
  const wanted = params.get('accounts')?.split(',') ?? [];
  const selected = accounts.filter((a) => wanted.includes(a.id)).map((a) => a.id);
  return {
    media,
    selected,
    drafts: Object.fromEntries(accounts.map((a) => [a.id, emptyDraft(settings, a, media)])),
    when: date ? { date, time } : usual,
    action: 'schedule',
  };
}

/** Accounts of this post that are live or on their way, which can no longer be edited. */
export const lockedTargets = (post: PostDto) => post.targets.filter((t) => !EDITABLE_STATUSES.includes(t.status) || (t.status === 'failed' && t.platformPostId !== null));

export function studioFrom(post: PostDto, settings: UserSettings, accounts: AccountDto[]): Studio {
  const locked = new Set(lockedTargets(post).map((t) => t.id));
  const editable = post.targets.filter((t) => !locked.has(t.id));
  const drafts = Object.fromEntries(accounts.map((a) => [a.id, emptyDraft(settings, a, post.media)]));
  const times = editable.map((t) => t.scheduledAt).filter((v): v is string => v !== null && Date.parse(v) > Date.now());
  const shared = times[0] ?? null;
  for (const t of editable) {
    const base = drafts[t.accountId]!;
    drafts[t.accountId] = {
      ...base,
      ...(t.platform === 'youtube' ? (t.metadata as YoutubeMetadata) : (t.metadata as InstagramMetadata)),
      title: t.platform === 'youtube' ? t.title : '',
      caption: t.caption,
      cover: t.cover,
      publishMethod: t.publishMethod,
      ownTime: t.scheduledAt && Date.parse(t.scheduledAt) > Date.now() && t.scheduledAt !== shared ? utcToZonedParts(t.scheduledAt, settings.timezone) : null,
    };
  }
  return {
    media: post.media,
    selected: accounts.filter((a) => editable.some((t) => t.accountId === a.id)).map((a) => a.id),
    drafts,
    when: shared ? utcToZonedParts(shared, settings.timezone) : defaultWhen(settings),
    action: 'schedule',
  };
}

export function timeFor(s: Studio, accountId: string, timezone: string): string | null {
  const { date, time } = s.drafts[accountId]!.ownTime ?? s.when;
  return date && time ? zonedToUtcIso(date, time, timezone) : null;
}

function metadataFor(platform: Platform, d: AccountDraft): YoutubeMetadata | InstagramMetadata {
  return platform === 'youtube'
    ? { tags: d.tags, categoryId: d.categoryId, privacyStatus: d.privacyStatus, madeForKids: d.madeForKids, notifySubscribers: d.notifySubscribers, containsSyntheticMedia: d.containsSyntheticMedia }
    : { mediaType: d.mediaType, hashtags: d.hashtags, shareToFeed: d.shareToFeed, coverFrameMs: null, altText: d.altText };
}
const ruleFor = (platform: Platform, d: AccountDraft) => ({ platform, title: d.title.trim(), caption: d.caption, metadata: metadataFor(platform, d) }) as RuleTarget;

export type Issue = RuleIssue | { field: 'time' | 'account'; severity: 'error'; message: string };

export function issuesFor(s: Studio, account: AccountDto, timezone: string): Issue[] {
  const d = s.drafts[account.id]!;
  const out: Issue[] = [];
  if (s.action === 'schedule') {
    const at = timeFor(s, account.id, timezone);
    if (!at) out.push({ field: 'time', severity: 'error', message: 'Choose a date and time.' });
    else if (Date.parse(at) < Date.now()) out.push({ field: 'time', severity: 'error', message: 'This time has already passed.' });
  }
  if (d.publishMethod === 'manual') return out;
  if (account.status === 'disconnected') out.push({ field: 'account', severity: 'error', message: 'This account is not connected. Connect it, or choose “Remind me”.' });
  else if (account.status === 'publishing_unavailable') out.push({ field: 'account', severity: 'error', message: account.statusReason ?? 'This account cannot publish.' });
  else if (account.status !== 'connected' && s.action === 'publish_now') out.push({ field: 'account', severity: 'error', message: 'Reconnect this account before publishing.' });
  return [...out, ...checkTarget(ruleFor(account.platform, d), s.media, d.cover)];
}

export function toTargets(s: Studio, accounts: AccountDto[], timezone: string): TargetInput[] {
  return s.selected.map((id) => {
    const account = accounts.find((a) => a.id === id)!;
    const d = s.drafts[id]!;
    return {
      platform: account.platform,
      accountId: id,
      title: d.title.trim(),
      caption: d.caption,
      metadata: metadataFor(account.platform, d),
      // A Story has no cover, and an image is its own.
      coverAssetId: account.platform === 'instagram' && d.mediaType !== 'REELS' ? null : (d.cover?.id ?? null),
      publishMethod: d.publishMethod,
      scheduledAt: s.action === 'publish_now' ? null : timeFor(s, id, timezone),
    } as TargetInput;
  });
}

/** For noticing unsaved work. Signed links change on every load, so files are compared by id. */
export const fingerprint = (s: Studio) =>
  JSON.stringify([s.media?.id, s.selected, s.selected.map((id) => ({ ...s.drafts[id], cover: s.drafts[id]?.cover?.id })), s.when, s.action]);
