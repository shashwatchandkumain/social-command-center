import type { FindingDto, Metrics, Platform, TimingDto } from '@scc/shared';
import { DateTime } from 'luxon';

/**
 * Looks for what an account's better posts have in common. Every post is measured against the posts
 * around it, so a channel that has grown does not make all recent posts look good. Only differences
 * that are large next to the usual scatter are reported, because with few posts chance finds a
 * "pattern" in anything.
 */
export interface Sample {
  id: string;
  platform: Platform;
  title: string;
  caption: string;
  publishedAt: Date;
  views: number;
  kind: string | null;
  seconds: number | null;
  metrics: Metrics;
}
export interface Judged extends Sample {
  at: DateTime;
  /** Natural log of views against its neighbours. 0 is as usual. */
  log: number;
  format: string;
  gapHours: number | null;
}

/** Neighbours on each side that a post is compared with. */
const AROUND = 10;
const MIN_POSTS = 12;
const MIN_GROUP = 5;
/** How many standard errors apart two groups have to be. Words get a higher bar, since there are so many of them. */
const SURE = { plain: 3, word: 3.6 };

export function median(values: number[]): number {
  const s = values.toSorted((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const group = out.get(key(item));
    if (group) group.push(item);
    else out.set(key(item), [item]);
  }
  return out;
}
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const clamp = (v: number, by: number) => Math.max(-by, Math.min(by, v));

/** YouTube shows videos of up to three minutes as Shorts, which live by other numbers than long ones. */
export const formatOf = (s: Pick<Sample, 'platform' | 'seconds' | 'kind'>) => (s.platform === 'youtube' ? (s.seconds === null ? 'Video' : s.seconds <= 180 ? 'Short' : 'Long video') : (s.kind ?? 'Post'));

/** `samples` belong to one account and are old enough to have collected most of their early views. */
export function judge(samples: Sample[], zone: string): Judged[] {
  const sorted = samples.toSorted((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  const byFormat = groupBy(sorted, formatOf);
  return sorted.map((s, n) => {
    const format = formatOf(s);
    const mates = byFormat.get(format)!;
    const pool = mates.length >= 8 ? mates : sorted;
    const i = pool.indexOf(s);
    const near = [...pool.slice(Math.max(0, i - AROUND), i), ...pool.slice(i + 1, i + 1 + AROUND)];
    const usual = near.length ? median(near.map((x) => x.views)) : s.views;
    return {
      ...s,
      format,
      at: DateTime.fromJSDate(s.publishedAt, { zone }),
      log: clamp(Math.log((s.views + 1) / (usual + 1)), 3),
      gapHours: n ? (s.publishedAt.getTime() - sorted[n - 1]!.publishedAt.getTime()) / 3_600_000 : null,
    };
  });
}

const farFromHour = (p: Judged, hour: number) => Math.min((p.at.hour - hour + 24) % 24, (hour - p.at.hour + 24) % 24);

/**
 * What each hour and weekday adds. Only what stands out from chance counts, everything else is 0, and few
 * posts pull a figure towards zero.
 */
export function timingOf(posts: Judged[]): TimingDto | null {
  if (posts.length < MIN_POSTS) return null;
  /** Two or three posts around an hour say more than one, so the hours next to it count too. */
  const effect = (group: Judged[]) => {
    const rest = posts.filter((p) => !group.includes(p));
    if (group.length < MIN_GROUP || rest.length < MIN_GROUP) return 0;
    const { lift, t } = compare(group.map((p) => p.log), rest.map((p) => p.log));
    return Math.abs(t) >= SURE.plain ? Math.log(lift) * (group.length / (group.length + 4)) : 0;
  };
  const hours: TimingDto['hours'] = [];
  for (let hour = 0; hour < 24; hour++) {
    const exact = posts.filter((p) => p.at.hour === hour);
    if (exact.length < 2) continue;
    const near = posts.filter((p) => farFromHour(p, hour) <= 1);
    const minute = Math.min(45, Math.round(median(exact.map((p) => p.at.minute)) / 15) * 15);
    hours.push({ hour, minute, posts: near.length, effect: Math.max(effect(exact), effect(near)) || Math.min(effect(exact), effect(near)) });
  }
  return { hours, weekdays: WEEKDAYS.map((_, d) => effect(posts.filter((p) => p.at.weekday === d + 1))) };
}

export function gridOf(posts: Judged[]) {
  const cells = groupBy(posts, (p) => `${p.at.weekday}:${Math.floor(p.at.hour / 3)}`);
  return [...cells].map(([key, group]) => {
    const [weekday, block] = key.split(':').map(Number) as [number, number];
    return { weekday, block, posts: group.length, lift: Math.exp(median(group.map((p) => p.log))) };
  });
}

const HOUR_NAME = (h: number) => (h % 24 === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`);
const WEEKDAYS = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const LENGTHS: Record<string, Array<[from: number, to: number, name: string]>> = {
  Short: [
    [0, 20, 'under 20 seconds'],
    [20, 35, '20 to 35 seconds long'],
    [35, 60, '35 to 60 seconds long'],
    [60, 181, 'over a minute long'],
  ],
  'Long video': [
    [181, 300, 'under 5 minutes'],
    [300, 600, '5 to 10 minutes long'],
    [600, 1200, '10 to 20 minutes long'],
    [1200, Infinity, 'over 20 minutes long'],
  ],
};
const COMMON = new Set(
  ('the and for with that this you your are was were have has had his her him she they them from what when who why how not but all can will just like one out into about its our get got did does than then there here ' +
    'kya hai hain aur main mein mera meri mere tera teri kar karna karo raha rahi rahe hota hoti koi kuch bhi nahi nhi toh jab tak par pe woh voh yeh yai apna apni apne video videos short shorts reel reels viral trending ytshorts youtube instagram').split(' '),
);
const wordsOf = (title: string) => new Set((title.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => [...w].length >= 3 && !COMMON.has(w) && !/^\d+$/.test(w)));

interface Trait {
  key: string;
  text: string;
  has: (p: Judged) => boolean;
  /** Whom the group is compared with. Everyone else, unless a length only makes sense among its own kind. */
  among?: (p: Judged) => boolean;
  bar?: number;
}

function traits(posts: Judged[]): Trait[] {
  const out: Trait[] = [];
  for (let b = 0; b < 8; b++) out.push({ key: `time:${b}`, text: `Posting between ${HOUR_NAME(b * 3)} and ${HOUR_NAME(b * 3 + 3)}`, has: (p) => Math.floor(p.at.hour / 3) === b });
  WEEKDAYS.forEach((name, i) => out.push({ key: `day:${i + 1}`, text: `Posting on ${name}`, has: (p) => p.at.weekday === i + 1 }));
  for (const [format, ranges] of Object.entries(LENGTHS))
    for (const [from, to, name] of ranges)
      out.push({ key: `length:${format}:${from}`, text: `${format}s ${name}`, has: (p) => p.seconds! >= from && p.seconds! < to, among: (p) => p.format === format && p.seconds !== null });
  if (posts[0]?.platform === 'youtube') {
    out.push({ key: 'title:short', text: 'Titles of up to 40 characters', has: (p) => [...p.title].length <= 40 });
    out.push({ key: 'title:question', text: 'Titles that ask a question', has: (p) => /[?？]/.test(p.title) });
    out.push({ key: 'title:number', text: 'Titles with a number in them', has: (p) => /\d/.test(p.title.replace(/#\S+/g, '')) });
    out.push({ key: 'title:emoji', text: 'Titles with an emoji', has: (p) => /\p{Extended_Pictographic}/u.test(p.title) });
    out.push({ key: 'title:tags', text: 'Titles with hashtags', has: (p) => /#[\p{L}\p{N}]/u.test(p.title) });
  } else {
    out.push({ key: 'caption:short', text: 'Captions of up to 80 characters', has: (p) => [...p.caption].length <= 80 });
    out.push({ key: 'caption:tags', text: 'Captions with more than five hashtags', has: (p) => (p.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 5 });
  }
  out.push({ key: 'gap', text: 'A second post within 6 hours of the last', has: (p) => p.gapHours !== null && p.gapHours < 6 });

  const words = new Map<string, number>();
  for (const p of posts) for (const w of wordsOf(p.title)) words.set(w, (words.get(w) ?? 0) + 1);
  for (const [word, n] of words) if (n >= MIN_GROUP && n <= posts.length * 0.6) out.push({ key: `word:${word}`, text: `Titles with “${word}”`, has: (p) => wordsOf(p.title).has(word), bar: SURE.word });
  return out;
}

export interface Finding extends FindingDto {
  has: (id: string) => boolean;
}

/** Welch's t on log views: how far apart two groups are, in units of their own noise. */
function compare(a: number[], b: number[]): { lift: number; t: number } {
  const variance = (v: number[], m: number) => v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
  const [ma, mb] = [mean(a), mean(b)];
  // A floor under the spread, so that a few posts that happen to agree do not look certain.
  const error = Math.sqrt(Math.max(variance(a, ma), 0.1) / a.length + Math.max(variance(b, mb), 0.1) / b.length);
  return { lift: Math.exp(ma - mb), t: (ma - mb) / error };
}

export function findingsOf(posts: Judged[]): Finding[] {
  if (posts.length < MIN_POSTS) return [];
  const found: Array<Finding & { t: number; ids: Set<string> }> = [];
  for (const trait of traits(posts)) {
    const pool = trait.among ? posts.filter(trait.among) : posts;
    const group = pool.filter(trait.has);
    const rest = pool.filter((p) => !trait.has(p));
    if (group.length < MIN_GROUP || rest.length < MIN_GROUP) continue;
    const { lift, t } = compare(group.map((p) => p.log), rest.map((p) => p.log));
    if (Math.abs(t) < (trait.bar ?? SURE.plain) || (lift < 1.2 && lift > 0.83)) continue;
    const ids = new Set(group.map((p) => p.id));
    found.push({ key: trait.key, text: trait.text, lift, posts: group.length, t, ids, has: (id) => ids.has(id) });
  }
  const kept: typeof found = [];
  for (const f of found.sort((a, b) => Math.abs(b.t) - Math.abs(a.t))) {
    // Two names for the same posts, such as two words that always come together, say one thing.
    const twin = kept.some((k) => [...f.ids].filter((id) => k.ids.has(id)).length >= 0.8 * Math.min(f.ids.size, k.ids.size) && f.lift > 1 === k.lift > 1);
    if (!twin) kept.push(f);
  }
  return kept.slice(0, 6);
}

const n = (v: number) => new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
const times = (v: number) => `${Number(v.toFixed(v >= 10 ? 0 : 1))}×`;

interface Signal {
  key: string;
  value: (p: Judged) => number | null;
  /** How far from usual it has to be, both ways. */
  from: number;
  up: (now: number, usual: number) => string;
  down: (now: number, usual: number) => string;
  tip?: string;
}
const perThousand = (key: 'likes' | 'shares' | 'saves' | 'comments') => (p: Judged) => (p.views >= 100 && p.metrics[key] !== null ? (p.metrics[key] / p.views) * 1000 : null);
const SIGNALS: Signal[] = [
  {
    key: 'watched',
    value: (p) => p.metrics.avgViewPercent,
    from: 1.12,
    up: (v, u) => `People watched ${Math.round(v)}% of it. Usually it is ${Math.round(u)}%.`,
    down: (v, u) => `People left early: they watched ${Math.round(v)}% of it. Usually it is ${Math.round(u)}%.`,
    tip: 'Start with the strongest moment, so the first seconds hold people.',
  },
  {
    key: 'seconds',
    value: (p) => (p.metrics.avgViewPercent === null ? p.metrics.avgViewSeconds : null),
    from: 1.2,
    up: (v, u) => `People watched for ${Math.round(v)} seconds. Usually it is ${Math.round(u)}.`,
    down: (v, u) => `People left early, after ${Math.round(v)} seconds. Usually it is ${Math.round(u)}.`,
    tip: 'Start with the strongest moment, so the first seconds hold people.',
  },
  {
    // Shorts are mostly watched from the feed, where no thumbnail is shown.
    key: 'impressions',
    value: (p) => (p.format === 'Long video' ? p.metrics.impressions : null),
    from: 1.4,
    up: (v, u) => `YouTube showed its thumbnail ${n(v)} times. Usually it is ${n(u)}.`,
    down: (v, u) => `YouTube showed its thumbnail only ${n(v)} times. Usually it is ${n(u)}.`,
    tip: 'Try a clearer title and thumbnail. YouTube lets you change both.',
  },
  { key: 'shares', value: perThousand('shares'), from: 1.6, up: (v, u) => `It was shared ${times(v / u)} as often as usual.`, down: () => 'Hardly anyone shared it.' },
  { key: 'saves', value: perThousand('saves'), from: 1.6, up: (v, u) => `It was saved ${times(v / u)} as often as usual.`, down: () => 'Hardly anyone saved it.' },
  {
    key: 'likes',
    value: perThousand('likes'),
    from: 1.35,
    up: (v, u) => `${Math.round(v)} likes per 1,000 views. Usually it is ${Math.round(u)}.`,
    down: (v, u) => `Only ${Math.round(v)} likes per 1,000 views. Usually it is ${Math.round(u)}.`,
  },
];

/** What was different about one post, as far as the numbers can tell. */
export function reasonsFor(post: Judged, posts: Judged[], findings: Finding[], good: boolean): { reasons: string[]; tip: string | null } {
  const peers = posts.filter((p) => p.id !== post.id && p.format === post.format);
  const out: Array<{ weight: number; text: string; tip?: string }> = [];
  for (const s of SIGNALS) {
    const value = s.value(post);
    const known = peers.map(s.value).filter((v) => v !== null);
    if (value === null || known.length < 5) continue;
    const usual = median(known);
    if (usual <= 0) continue;
    const ratio = value / usual;
    if (good ? ratio < s.from : ratio > 1 / s.from) continue;
    out.push({ weight: Math.abs(Math.log(Math.max(ratio, 0.05))) / Math.log(s.from), text: good ? s.up(value, usual) : s.down(value, usual), tip: s.tip });
  }
  for (const f of findings) if (f.has(post.id) && f.lift > 1 === good) out.push({ weight: 1.5, text: `${f.text}: that ${good ? `usually gets ${times(f.lift)} the views` : `usually gets only ${Math.round(f.lift * 100)}% of the views`}.` });
  out.sort((a, b) => b.weight - a.weight);
  return { reasons: out.slice(0, 3).map((r) => r.text), tip: good ? null : (out.find((r) => r.tip)?.tip ?? null) };
}
