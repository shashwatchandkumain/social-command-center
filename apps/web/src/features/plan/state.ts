import { EDITABLE_STATUSES, utcToZonedParts, zonedToUtcIso, type AccountDto, type IdeaDto, type PostDto, type PostInput, type TargetDto, type TargetInput, type UserSettings } from '@scc/shared';
import { DateTime } from 'luxon';
import { captionFor, nameOf } from '@/features/ideas/texts.ts';

export interface Moment {
  date: string;
  time: string;
}
/** A post the user makes by hand: what, where and when. */
export interface PlanForm {
  title: string;
  notes: string;
  /** A video from the list brings its own title and texts. */
  videoId: string | null;
  accounts: string[];
  when: Moment;
  /** Set when the accounts do not share one time. */
  own: Record<string, Moment> | null;
}

/** The next time the usual hour comes around, with enough room to upload first. */
export function defaultWhen(settings: UserSettings): Moment {
  const now = DateTime.now().setZone(settings.timezone);
  const [h, m] = settings.defaultTime.split(':').map(Number);
  let at = now.set({ hour: h!, minute: m!, second: 0, millisecond: 0 });
  if (at < now.plus({ minutes: 20 })) at = at.plus({ days: 1 });
  return { date: at.toFormat('yyyy-MM-dd'), time: settings.defaultTime };
}

/** The usual time on a given day, or later that day when it is already over. */
export function timeOn(date: string, settings: UserSettings): string {
  const at = zonedToUtcIso(date, settings.defaultTime, settings.timezone);
  if (!at || Date.parse(at) >= Date.now()) return settings.defaultTime;
  return DateTime.now().setZone(settings.timezone).plus({ hours: 1 }).startOf('hour').plus({ hours: 1 }).toFormat('HH:mm');
}

/** What the server lets the user change: not what is live, on its way, or waiting on the platform. */
export const isOpen = (t: Pick<TargetDto, 'status' | 'platformPostId'>) => EDITABLE_STATUSES.includes(t.status) && !(['failed', 'scheduled'].includes(t.status) && t.platformPostId !== null);

/** Null when the post has more to it than this form can show, such as a file or a text per account. */
export function planFrom(post: PostDto, timezone: string): PlanForm | null {
  const open = post.targets.filter(isOpen);
  const [first] = open;
  if (!first || post.media) return null;
  if (open.some((t) => t.publishMethod !== 'manual' || t.scheduledAt === null || (!post.videoId && (t.title !== first.title || t.caption !== first.caption)))) return null;
  const times = Object.fromEntries(open.map((t) => [t.accountId, utcToZonedParts(t.scheduledAt!, timezone)]));
  return {
    title: first.title,
    notes: first.caption,
    videoId: post.videoId,
    accounts: open.map((t) => t.accountId),
    when: times[first.accountId]!,
    own: open.some((t) => t.scheduledAt !== first.scheduledAt) ? times : null,
  };
}

export function planTime(form: PlanForm, accountId: string, timezone: string): string | null {
  const { date, time } = form.own?.[accountId] ?? form.when;
  return date && time ? zonedToUtcIso(date, time, timezone) : null;
}

/** An overdue plan may keep its time while its text is corrected. Anything else has to lie ahead. */
export function isPast(form: PlanForm, accountId: string, timezone: string, post: PostDto | null): boolean {
  const at = planTime(form, accountId, timezone);
  return at !== null && Date.parse(at) < Date.now() && !post?.targets.some((t) => t.accountId === accountId && t.status === 'scheduled' && t.scheduledAt !== null && Date.parse(t.scheduledAt) === Date.parse(at));
}

export function toPost(form: PlanForm, accounts: AccountDto[], post: PostDto | null, timezone: string, video?: IdeaDto): PostInput {
  const title = video ? nameOf(video) : form.title.trim();
  return {
    action: 'schedule',
    title,
    mediaAssetId: null,
    videoId: form.videoId,
    targets: accounts
      .filter((a) => form.accounts.includes(a.id))
      .map((a) => {
        const before = post?.targets.find((t) => t.accountId === a.id);
        return {
          accountId: a.id,
          platform: a.platform,
          title,
          caption: video ? captionFor(video, a.platform) : form.videoId && before ? before.caption : form.notes.trim(),
          metadata: before?.metadata ?? {},
          coverAssetId: before?.coverAssetId ?? null,
          publishMethod: 'manual',
          scheduledAt: planTime(form, a.id, timezone),
        } as TargetInput;
      }),
  };
}
