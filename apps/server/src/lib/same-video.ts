import type { VideoDetails } from '@scc/shared';

const NUMBERS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10' };
/** Hashtags are left out: every post of a channel carries the same ones. */
const words = (s: string, most = Infinity) =>
  [...(s.normalize('NFKC').toLowerCase().replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ').replace(/(\d)[,.](?=\d{3})/g, '$1').replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])].slice(0, most).map((w) => NUMBERS[w] ?? w);
/** The opening of a caption tells posts apart. Further down, parts of a series read alike. */
const OPENING = 30;

export interface Upload {
  title: string;
  caption: string;
}
export interface Clues {
  titles: string[][];
  openings: string[][];
}
export const cluesOf = (name: string, d: VideoDetails): Clues => ({
  // Without an upload title the working name has to do, if it says enough.
  titles: (d.youtubeTitle ? [d.youtubeTitle, ...(d.otherTitles ?? [])] : [name, ...(d.otherTitles ?? [])]).map((t) => words(t)).filter((w) => w.length >= 3),
  openings: [d.caption, d.description].map((t) => words(t ?? '', OPENING)).filter((w) => w.length >= 8),
});
export const uploadWords = (u: Upload) => ({ title: words(u.title), opening: words(u.caption, OPENING) });

/** How sure it is that a post shows this video, from 0 to 1. Zero means it is another one. */
export function likeness(clues: Clues, post: ReturnType<typeof uploadWords>): number {
  let best = 0;
  for (const title of clues.titles) {
    // On Instagram the title often opens the caption.
    const theirs = post.title.length ? post.title : post.opening.slice(0, title.length);
    if ((partOf(title) ?? partOf(theirs)) === (partOf(theirs) ?? partOf(title))) best = Math.max(best, alike(title, theirs));
  }
  if (post.opening.length >= 8) for (const opening of clues.openings) best = Math.max(best, alike(opening, post.opening));
  return best >= 0.8 ? best : 0;
}

/** The video a post shows, if it is clearly one of these. */
export function videoOf<T extends { clues: Clues }>(videos: T[], post: ReturnType<typeof uploadWords>): T | null {
  let [found, best]: [T | null, number] = [null, 0];
  for (const v of videos) {
    const score = likeness(v.clues, post);
    if (score > best) [found, best] = [v, score];
  }
  return found;
}

const partOf = (w: string[]) => w.find((x, i) => w[i - 1] === 'part' && /^\d+$/.test(x));
/** Shared words against all words of both. */
function alike(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const [x, y] = [new Set(a), new Set(b)];
  return (2 * [...x].filter((w) => y.has(w)).length) / (x.size + y.size);
}
