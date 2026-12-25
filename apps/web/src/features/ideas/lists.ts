import type { IdeaDto } from '@scc/shared';

export type Shown = 'left' | 'up' | 'making' | 'hidden';
/** The accounts a video is meant for, or only the chosen one. */
export const meantFor = (v: IdeaDto, accountId?: string) => v.uploads.filter((u) => u.state !== 'skip' && (!accountId || u.accountId === accountId));

export function listOf(v: IdeaDto, accountId?: string): Shown {
  const uploads = meantFor(v, accountId);
  if (v.hidden || (v.uploads.length > 0 && !uploads.length)) return 'hidden';
  if (uploads.length && uploads.every((u) => u.state === 'done')) return 'up';
  return v.stage === 'ready' ? 'left' : 'making';
}

export interface Series {
  name: string;
  channel: string;
  videos: IdeaDto[];
}
/** Series of one channel stand together, parts in order. */
export function seriesOf(videos: IdeaDto[]): Series[] {
  const all = new Map<string, Series>();
  // The list comes newest first, and an import keeps its own order that way.
  for (const v of videos) {
    const series = all.get(v.series) ?? { name: v.series, channel: v.channel, videos: [] };
    series.videos.push(v);
    all.set(v.series, series);
  }
  const channels = [...new Set([...all.values()].map((s) => s.channel))];
  return [...all.values()]
    .sort((a, b) => channels.indexOf(a.channel) - channels.indexOf(b.channel))
    .map((s) => ({ ...s, videos: s.videos.toSorted((a, b) => (a.part ?? 0) - (b.part ?? 0)) }));
}
