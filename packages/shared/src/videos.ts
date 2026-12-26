import { z } from 'zod';
import { IDEA_STAGES } from './constants.ts';

const text = (max: number) => z.string().trim().max(max);

/** One finished, half finished or planned video, as an assistant or a file describes it. Everything left out stays as it is. */
export const videoInputSchema = z.object({
  series: text(120).optional(),
  part: z.number().int().min(1).max(999).optional(),
  name: text(200).min(1),
  channel: text(80).optional(),
  stage: z.enum(IDEA_STAGES).optional(),
  version: text(40).optional(),
  /** What the video is about, such as a game or horror. */
  category: text(40).optional(),
  /** What is done and what is left, while it is being made. */
  progress: text(200).optional(),
  seconds: z.number().min(0).max(86_400).optional(),
  youtubeTitle: text(200).optional(),
  otherTitles: z.array(text(200).min(1)).max(6).optional(),
  description: text(6000).optional(),
  tags: text(1500).optional(),
  comment: text(1000).optional(),
  caption: text(3000).optional(),
  script: text(30_000).optional(),
  notes: text(5000).optional(),
  /** Only what the user said is up already. */
  uploaded: z.array(z.enum(['youtube', 'instagram'])).max(2).optional(),
});
export type VideoInput = z.infer<typeof videoInputSchema>;
/** What can be filled in by hand. An empty text takes the old one away. */
export const videoTextsSchema = videoInputSchema.pick({ category: true, progress: true, youtubeTitle: true, description: true, tags: true, caption: true, script: true });
export type VideoTexts = z.infer<typeof videoTextsSchema>;
export const MOST_VIDEOS = 300;
export const videoImportSchema = z.object({ videos: z.array(videoInputSchema).min(1).max(MOST_VIDEOS) });

/** Where a video without a series is listed. */
export const NO_SERIES = 'Single videos';
export const plainName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
/** What makes two entries the same video: the part of a series, or the name where there are no parts. */
export const videoKey = (v: { series?: string; part?: number | null; name: string }) =>
  v.series && v.part ? `${plainName(v.series)}#${v.part}` : `${plainName(v.series || NO_SERIES)}|${plainName(v.name)}`;

/** Finds the videos in an answer that may have words around it, a missing end or line breaks where JSON allows none. */
export function parseVideos(answer: string): { videos: VideoInput[]; unread: number; cut: boolean } {
  const byKey = new Map<string, VideoInput>();
  let unread = 0;
  const { found, cut } = objectsIn(answer);
  for (const raw of found) {
    const read = videoInputSchema.safeParse(tidy(raw));
    if (!read.success) unread++;
    else byKey.set(videoKey(read.data), { ...byKey.get(videoKey(read.data)), ...read.data });
  }
  return { videos: [...byKey.values()].slice(0, MOST_VIDEOS), unread, cut };
}

type Raw = Record<string, unknown>;
const STAGE: Record<string, (typeof IDEA_STAGES)[number]> = { idea: 'idea', script: 'idea', planned: 'idea', making: 'making', editing: 'making', inprogress: 'making', ready: 'ready', done: 'ready', finished: 'ready', complete: 'ready', completed: 'ready' };

/** Empty fields count as left out, and near misses in how a value is written are forgiven. */
function tidy(raw: Raw): Raw {
  const out: Raw = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null && v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v;
  for (const k of ['part', 'seconds']) if (typeof out[k] === 'string') out[k] = Number.parseFloat(/[\d.]+/.exec(out[k])?.[0] ?? '') || undefined;
  if (typeof out.seconds === 'number') out.seconds = Math.round(out.seconds);
  if (typeof out.stage === 'string') out.stage = STAGE[plainName(out.stage)] ?? 'idea';
  if (Array.isArray(out.tags)) out.tags = out.tags.join(', ');
  if (typeof out.version === 'number') out.version = `v${out.version}`;
  if (typeof out.otherTitles === 'string') out.otherTitles = [out.otherTitles];
  if (typeof out.uploaded === 'string') out.uploaded = [out.uploaded];
  if (Array.isArray(out.uploaded)) out.uploaded = [...new Set(out.uploaded.map((p) => String(p).toLowerCase()).filter((p) => p === 'youtube' || p === 'instagram'))];
  else delete out.uploaded;
  return out;
}

/** Every innermost {…} that has a name, read one by one, so one broken entry or a cut-off end does not cost the others. */
function objectsIn(s: string): { found: Raw[]; cut: boolean } {
  const found: Raw[] = [];
  const starts: number[] = [];
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = starts.length > 0;
    else if (c === '{') starts.push(i);
    else if (c === '}' && starts.length) {
      const read = json(s.slice(starts.pop(), i + 1));
      if (read && typeof read.name === 'string') found.push(read);
    }
  }
  return { found, cut: starts.length > 0 };
}

function json(s: string): Raw | null {
  // A copied answer can hold real line breaks inside a text, and a comma after the last field.
  const mended = () => s.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (q) => q.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t')).replace(/,(\s*[}\]])/g, '$1');
  for (const text of [() => s, mended])
    try {
      return JSON.parse(text()) as Raw;
    } catch {
      // Tried the next way, or given up on this entry.
    }
  return null;
}
