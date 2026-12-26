import type { IdeaDto, Platform } from '@scc/shared';

export type Text = [label: string, text: string];
type Texts = Pick<IdeaDto, 'title' | 'notes' | 'details'>;

/** What a plan for this video is called, and what goes under it on each platform. */
export const nameOf = (v: Texts) => v.details.youtubeTitle || v.title;
export function captionFor(v: Texts, platform: Platform): string {
  const own = platform === 'youtube' ? v.details.description : v.details.caption;
  return (own ?? (v.details.description || v.details.caption ? '' : v.notes)).slice(0, 10_000);
}

/** Everything to paste into the platform, one field at a time and in its order. */
export function textsFor(v: Texts, platform: Platform): Text[] {
  const d = v.details;
  const all: Array<[string, string | undefined]> =
    platform === 'youtube'
      ? [
          ['Title', nameOf(v)],
          ['Description', captionFor(v, platform)],
          ['Tags', d.tags],
          ['Pinned comment', d.comment],
          ['Backup title', d.otherTitles?.join('\n')],
        ]
      : [['Caption', captionFor(v, platform)]];
  return all.filter((t): t is Text => Boolean(t[1]));
}
