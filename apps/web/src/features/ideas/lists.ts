import { NO_SERIES, type IdeaDto, type IdeaStage } from '@scc/shared';

export type Shown = IdeaStage | 'up' | 'hidden';
type Upload = IdeaDto['uploads'][number];
/** The accounts a video is meant for, or only the chosen one. */
export const meantFor = (v: IdeaDto, accountId?: string) => v.uploads.filter((u) => u.state !== 'skip' && (!accountId || u.accountId === accountId));
/** Ready, and neither uploaded nor planned there. */
const isLeft = (u: Upload) => u.state === 'todo' && !u.post;

export function listOf(v: IdeaDto, accountId?: string): Shown {
  const uploads = meantFor(v, accountId);
  if (v.hidden || (v.uploads.length > 0 && !uploads.length)) return 'hidden';
  // Nobody said which accounts one that stands alone is for, so it is done once it is up and nothing more is planned.
  const loose = !v.series && !v.channel && !accountId;
  if (uploads.some((u) => u.state === 'done') && uploads.every((u) => u.state === 'done' || (loose && !u.post))) return 'up';
  return v.stage;
}

/** What there is to choose from when planning a post on these accounts. */
export const leftFor = (videos: IdeaDto[], accountIds: string[]) => videos.filter((v) => v.stage === 'ready' && !v.hidden && leftOn(v, accountIds).length > 0);
export const leftOn = (v: IdeaDto, accountIds: string[]) => v.uploads.filter((u) => accountIds.includes(u.accountId) && isLeft(u)).map((u) => u.accountId);

export const categoryOf = (v: IdeaDto) => v.details.category || v.channel || 'Other';

export interface Series {
  name: string;
  about: string;
  videos: IdeaDto[];
}
/** Series of one category stand together, parts in order. */
export function seriesOf(videos: IdeaDto[], loose = NO_SERIES): Series[] {
  const all = new Map<string, Series>();
  // The list comes newest first, and an import keeps its own order that way.
  for (const v of videos) {
    const name = v.series || loose;
    const series = all.get(name) ?? { name, about: v.series ? categoryOf(v) : '', videos: [] };
    series.videos.push(v);
    all.set(name, series);
  }
  const order = [...new Set([...all.values()].map((s) => s.about))];
  return [...all.values()].sort((a, b) => order.indexOf(a.about) - order.indexOf(b.about)).map((s) => ({ ...s, videos: s.videos.toSorted((a, b) => (a.part ?? 0) - (b.part ?? 0)) }));
}

/** Finds "flat 12 part 2" by any of the words a video goes by. */
export function matching(videos: IdeaDto[], text: string): IdeaDto[] {
  const wanted = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return videos.filter((v) => {
    const words = [v.title, v.series, v.part ? `part ${v.part}` : '', v.details.youtubeTitle, categoryOf(v)].join(' ').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    return wanted.every((w) => words.some((x) => (/^\d+$/.test(w) ? x === w : x.startsWith(w))));
  });
}
