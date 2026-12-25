import { DateTime } from 'luxon';
import type { AccountDto } from './dto.ts';

/**
 * Reads a plan out of one sentence, in English, Hindi or the mix people really type and say:
 * "Goa vlog kal shaam 7 baje dono insta" is a title, a moment and two accounts.
 */
export interface QuickPlan {
  title: string;
  when: { date: string; time: string } | null;
  /** Null when no account was named. */
  accounts: string[] | null;
}
export interface QuickContext {
  accounts: Array<Pick<AccountDto, 'id' | 'platform' | 'slot' | 'label' | 'username'>>;
  now: Date;
  zone: string;
  /** Used when only a day is named, and to guess whether "7 baje" means morning or evening. */
  defaultTime: string;
}

type Part = 'morning' | 'noon' | 'evening' | 'night';
interface Token {
  raw: string;
  /** Lower case, without punctuation around it, with ordinary digits. */
  w: string;
  used: boolean;
}

const list = (words: string) => words.split(' ');
const table = <T>(rows: Array<[T, string]>) => new Map(rows.flatMap(([value, words]) => list(words).map((w): [string, T] => [w, value])));

const NUMBER = table<number>([
  [1, 'ek one एक'],
  [2, 'do two दो'],
  [3, 'teen tin three तीन'],
  [4, 'char chaar four चार'],
  [5, 'paanch panch five पांच पाँच'],
  [6, 'chhe chhah chah che six छह छः छे छै'],
  [7, 'saat seven सात'],
  [8, 'aath ath eight आठ'],
  [9, 'nau nine नौ'],
  [10, 'das dus ten दस'],
  [11, 'gyarah gyara eleven ग्यारह'],
  [12, 'barah bara twelve बारह'],
]);
const DAY = table<number>([
  [0, 'today aaj aj आज'],
  [1, 'tomorrow tmrw tmr kal कल'],
  [2, 'parso parson परसों परसो'],
]);
const WEEKDAY = table<number>([
  [1, 'monday somvar somwar सोमवार'],
  [2, 'tuesday mangalvar mangalwar मंगलवार'],
  [3, 'wednesday budhvar budhwar बुधवार'],
  [4, 'thursday guruvar guruwar brihaspativar veervar गुरुवार गुरूवार बृहस्पतिवार'],
  [5, 'friday shukravar shukrawar शुक्रवार'],
  [6, 'saturday shanivar shaniwar शनिवार'],
  [7, 'sunday ravivar raviwar itvar itwar रविवार इतवार'],
]);
const SHORT_DAY = table<number>([[1, 'mon'], [2, 'tue tues'], [3, 'wed'], [4, 'thu thurs'], [5, 'fri'], [6, 'sat'], [7, 'sun']]);
const MONTH = table<number>([
  [1, 'jan january जनवरी'],
  [2, 'feb february फरवरी फ़रवरी'],
  [3, 'mar march मार्च'],
  [4, 'apr april अप्रैल'],
  [5, 'may मई'],
  [6, 'jun june जून'],
  [7, 'jul july जुलाई'],
  [8, 'aug august अगस्त'],
  [9, 'sep sept september सितंबर सितम्बर'],
  [10, 'oct october अक्टूबर'],
  [11, 'nov november नवंबर नवम्बर'],
  [12, 'dec december दिसंबर दिसम्बर'],
]);
const PART = table<Part>([
  ['morning', 'morning subah savere सुबह सवेरे'],
  ['noon', 'afternoon dopahar dopeher दोपहर'],
  ['evening', 'evening shaam sham shyam शाम'],
  ['night', 'night raat रात'],
]);
const PART_TIME: Record<Part, string> = { morning: '09:00', noon: '13:00', evening: '18:00', night: '21:00' };
const PLATFORM = table<'youtube' | 'instagram'>([
  ['youtube', 'youtube yt यूट्यूब यूटूब'],
  ['instagram', 'instagram insta ig इंस्टाग्राम इंस्टा इन्स्टाग्राम इन्स्टा'],
]);
const set = (words: string) => new Set(list(words));
const OCLOCK = set("baje bje bajey bajay बजे o'clock oclock");
const NEXT = set('next this coming agle agla is अगले अगला इस');
const LATER = set('baad later bad बाद');
const ALL = set('all sab sabhi saare sare every everywhere charo chaaro chaar char सब सभी सारे चारों');
const BOTH = set('both dono दोनों दोनो');
const PLACE = set('account accounts channel channels jagah platform platforms अकाउंट अकाउंट्स चैनल चैनल्स जगह');
/** Little words that belong to what comes after them, or to what came before. */
const LEADS = set('on at for in to by the from');
const FOLLOWS = set('ko ke ki ka mein me main par pe pr wale wala liye tak को के की का में पर पे वाले वाला लिए');
const AND = set('and aur & और');
/** "…post karna hai", "…schedule kar do". */
const TASK = set('post posting upload schedule plan daalna dalna daal dal daalni dalni lagana laga पोस्ट अपलोड शेड्यूल प्लान डालना डालनी डाल लगाना लगा');
const TASK_REST = set('karna krna karni krni karo kro kar kr krdo kardo krde karde do de dena hai h hain please plz करना करनी करो कर दो दे देना है हैं प्लीज');

const clean = (raw: string) =>
  raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/^[\s,.;:!?"'“”‘’()[\]|–—-]+|[\s,;:!?"'“”‘’()[\]|–—।-]+$/gu, '')
    .replace(/(?<![ap]\.m)\.$/, '');
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

interface Clock {
  hour: number;
  minute: number;
  /** Said as am, pm or on a 24-hour clock, so there is nothing to guess. */
  sure: boolean;
}

export function parseQuick(text: string, ctx: QuickContext): QuickPlan {
  const t: Token[] = text.split(/\s+/).filter(Boolean).map((raw) => ({ raw, w: clean(raw), used: false }));
  const now = DateTime.fromJSDate(ctx.now, { zone: ctx.zone });
  const at = (i: number) => (t[i] && !t[i].used ? t[i].w : '');
  const use = (from: number, count = 1) => t.slice(from, from + count).forEach((x) => (x.used = true));
  const number = (w: string) => (/^\d{1,2}$/.test(w) ? Number(w) : (NUMBER.get(w) ?? null));

  let date: DateTime | null = null;
  let clock: Clock | null = null;
  let part: Part | null = null;
  let exact: DateTime | null = null;

  // "2 din baad", "in 3 hours"
  for (let i = 0; i < t.length && !date && !exact; i++) {
    const n = number(at(i));
    const unit = /^(days?|din|दिन)$/.test(at(i + 1)) ? 'days' : /^(hours?|hrs?|ghante|ghanta|घंटे|घंटा)$/.test(at(i + 1)) ? 'hours' : /^(weeks?|hafte|hafta|हफ्ते|हफ़्ते)$/.test(at(i + 1)) ? 'weeks' : /^(minutes?|mins?|मिनट)$/.test(at(i + 1)) ? 'minutes' : null;
    if (n === null || !unit) continue;
    const after = LATER.has(at(i + 2));
    const before = at(i - 1) === 'in';
    if (!after && !before && !(unit !== 'days' && /^(mein|me|में)$/.test(at(i + 2)))) continue;
    const then = now.plus({ [unit]: n });
    if (unit === 'hours' || unit === 'minutes') exact = then;
    else date = then;
    use(before ? i - 1 : i, 2 + Number(before) + Number(!before));
  }

  // "7:30 pm", "saade 7 baje", "shaam 7", "at 7"
  for (let i = 0; i < t.length && !clock; i++) {
    const w = at(i);
    const joined = /^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a\.m\.?|p\.m\.?|baje|bje)?$/.exec(w);
    const shift = /^(saade|sade|saadhe|sadhe|साढ़े|साढे|साढ़े)$/.test(w) ? 30 : /^(sava|sawa|सवा)$/.test(w) ? 15 : /^(paune|pone|पौने)$/.test(w) ? -15 : 0;
    const special = /^(dedh|डेढ़|डेढ)$/.test(w) ? 90 : /^(dhai|dhaai|ढाई)$/.test(w) ? 150 : 0;
    if (/^(noon|midnight)$/.test(w) && (at(i - 1) === 'at' || DAY.has(t[i - 1]?.w ?? ''))) {
      clock = { hour: w === 'noon' ? 12 : 0, minute: 0, sure: true };
      if (w === 'midnight') clock.hour = 24;
      use(i);
      continue;
    }
    if (special && OCLOCK.has(at(i + 1))) {
      clock = { hour: Math.floor(special / 60), minute: special % 60, sure: false };
      use(i, 2);
      continue;
    }
    const start = shift ? i + 1 : i;
    const m = shift ? /^(\d{1,2})()(baje|bje)?$/.exec(at(start)) : joined;
    const hour = m ? Number(m[1]) : number(at(start));
    if (hour === null || hour > 23) continue;
    const minute = m?.[2] ? Number(m[2]) : 0;
    if (minute > 59) continue;
    const suffix = m?.[3] ?? '';
    const next = at(start + 1);
    const half = /^[ap]/.exec(suffix)?.[0] ?? (/^(am|pm|a\.m\.?|p\.m\.?)$/.test(next) ? next[0] : null);
    const said = OCLOCK.has(suffix) || OCLOCK.has(next);
    const written = Boolean(m?.[2]) && w.includes(':');
    const near = PART.has(at(start + 1)) || PART.has(at(i - 1)) || (FOLLOWS.has(at(i - 1)) && PART.has(at(i - 2)));
    const after = at(i - 1) === 'at';
    if (!half && !said && !written && !near && !after) continue;
    if ((near || after) && !half && !said && !written && hour > 12) continue;
    if (half && (hour === 0 || hour > 12)) continue;
    const total = (half ? (hour % 12) + (half === 'p' ? 12 : 0) : hour) * 60 + minute + shift;
    clock = { hour: Math.floor(total / 60), minute: total % 60, sure: Boolean(half) || hour > 12 || (hour === 0 && written) };
    use(i, start - i + 1 + Number(!suffix && (half !== null || said)));
  }

  // "kal", "parso", "agle somvar", "26 dec", "26/12", "28 tarikh"
  for (let i = 0; i < t.length && !date; i++) {
    const w = at(i);
    if (!w) continue;
    if (w === 'day' && at(i + 1) === 'after' && at(i + 2) === 'tomorrow') {
      date = now.plus({ days: 2 });
      use(i, 3);
    } else if (w === 'tonight') {
      [date, part] = [now, 'night'];
      use(i);
    } else if (DAY.has(w)) {
      date = now.plus({ days: DAY.get(w)! });
      use(i);
    } else if (NEXT.has(w) && /^(week|hafte|हफ्ते|हफ़्ते)$/.test(at(i + 1)) && !/^(is|this|इस)$/.test(w)) {
      date = now.plus({ weeks: 1 });
      use(i, 2);
    } else if (WEEKDAY.has(w) || (SHORT_DAY.has(w) && (['on', 'next', 'this', 'agle'].includes(at(i - 1)) || i === t.length - 1 || !at(i + 1) || /^\d/.test(at(i + 1))))) {
      const day = WEEKDAY.get(w) ?? SHORT_DAY.get(w)!;
      const ahead = (day - now.weekday + 7) % 7;
      const named = NEXT.has(at(i - 1));
      date = now.plus({ days: ahead || 7 });
      use(named ? i - 1 : i, named ? 2 : 1);
    } else {
      const day = Number(/^(\d{1,2})(?:st|nd|rd|th)?$/.exec(w)?.[1] ?? NaN);
      const slash = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(w);
      if (slash) {
        date = calendarDay(now, Number(slash[1]), Number(slash[2]), slash[3]);
        if (date) use(i);
      } else if (day && MONTH.has(at(i + 1))) {
        const year = /^\d{4}$/.exec(at(i + 2))?.[0];
        date = calendarDay(now, day, MONTH.get(at(i + 1))!, year);
        if (date) use(i, year ? 3 : 2);
      } else if (MONTH.has(w) && /^\d{1,2}(st|nd|rd|th)?$/.test(at(i + 1))) {
        date = calendarDay(now, parseInt(at(i + 1), 10), MONTH.get(w)!);
        if (date) use(i, 2);
      } else if (day && /^(tarikh|tareekh|tarik|तारीख)$/.test(at(i + 1))) {
        const month = day >= now.day ? now : now.plus({ months: 1 });
        date = day <= month.daysInMonth! ? month.set({ day }) : null;
        if (date) use(i, 2);
      }
    }
  }

  // "shaam" counts next to a day or a time. Elsewhere it is part of the title, as in "Horror night vlog".
  for (let i = 0; i < t.length && !part; i++) {
    const found = PART.get(at(i));
    if (!found) continue;
    if (!clock && !t[i - 1]?.used && !t[i + 1]?.used && !['ko', 'को'].includes(at(i + 1)) && !['this', 'in'].includes(at(i - 1))) continue;
    if (clock && !t[i - 1]?.used && !t[i + 1]?.used && !(FOLLOWS.has(at(i + 1)) && t[i + 2]?.used)) continue;
    part = found;
    use(i);
  }

  const moment = exact ?? resolve(now, date, clock, part, ctx.defaultTime);
  const accounts = readAccounts(t, ctx.accounts, moment !== null);
  return { title: titleOf(t), when: moment && { date: moment.toFormat('yyyy-MM-dd'), time: moment.toFormat('HH:mm') }, accounts };
}

/** Without a year, the next time that day comes around. */
function calendarDay(now: DateTime, day: number, month: number, year?: string): DateTime | null {
  const make = (y: number) => {
    const d = now.set({ year: y, month: 1, day: 1 }).set({ month }).set({ day: 1 });
    return month >= 1 && month <= 12 && day >= 1 && day <= d.daysInMonth! ? d.set({ day }) : null;
  };
  if (year) return make(Number(year.length === 2 ? `20${year}` : year));
  const d = make(now.year);
  return d && d.startOf('day') < now.startOf('day') ? make(now.year + 1) : d;
}

function resolve(now: DateTime, date: DateTime | null, clock: Clock | null, part: Part | null, defaultTime: string): DateTime | null {
  if (!date && !clock && !part) return null;
  const on = (day: DateTime, hour: number, minute: number) => day.startOf('day').plus({ days: Math.floor(hour / 24) }).set({ hour: hour % 24, minute });
  const usual = defaultTime.split(':').map(Number) as [number, number];
  if (!clock) {
    const [h, m] = part ? (PART_TIME[part].split(':').map(Number) as [number, number]) : usual;
    const at = on(date ?? now, h, m);
    return !date && at <= now ? at.plus({ days: 1 }) : at;
  }
  const { hour, minute, sure } = clock;
  let hours: number[];
  if (sure || hour === 0 || hour > 12) hours = [hour];
  else if (part === 'morning') hours = [hour === 12 ? 0 : hour];
  else if (part === 'noon') hours = [hour >= 10 ? hour : hour + 12];
  else if (part === 'evening') hours = [hour === 12 ? 12 : hour + 12];
  // "Raat 1 baje" is after midnight, so it belongs to the next date.
  else if (part === 'night') hours = [hour === 12 ? 24 : hour <= 4 ? hour + 24 : hour + 12];
  else {
    const far = (h: number) => Math.abs(h + minute / 60 - usual[0] - usual[1] / 60);
    hours = [hour % 12, (hour % 12) + 12].sort((a, b) => far(a) - far(b));
  }
  const days = date ? [date] : [now, now.plus({ days: 1 })];
  const options = days.flatMap((d) => hours.map((h) => on(d, h, minute)));
  return options.find((o) => o > now) ?? options[0]!;
}

function readAccounts(t: Token[], accounts: QuickContext['accounts'], timed: boolean): string[] | null {
  const free = (i: number) => (t[i] && !t[i].used ? t[i].w : '');
  /** Without a time in the sentence, only what stands at its end is a place. "Grow on YouTube fast" is a title. */
  const placed = (from: number, count: number) => timed || t.slice(from + count).every((x) => x.used || FOLLOWS.has(x.w) || PLATFORM.has(x.w) || AND.has(x.w) || TASK.has(x.w) || TASK_REST.has(x.w));
  const named = new Set<string>();
  const platforms = new Set<string>();
  const hits: Array<[from: number, count: number]> = [];

  // A full name, however it is spaced: "nights with pip", "nightswithpip".
  for (let i = 0; i < t.length; i++)
    for (let n = Math.min(6, t.length - i); n >= 1; n--) {
      const words = t.slice(i, i + n);
      if (words.some((x) => x.used)) continue;
      const said = letters(words.map((x) => x.w).join(''));
      const found = said.length >= 4 ? accounts.filter((a) => [a.label, a.username ?? ''].some((name) => letters(name) === said)) : [];
      if (!found.length || PLATFORM.has(said) || !placed(i, n)) continue;
      found.forEach((a) => named.add(a.id));
      hits.push([i, n]);
      break;
    }
  hits.forEach(([i, n]) => t.slice(i, i + n).forEach((x) => (x.used = true)));

  for (let i = 0; i < t.length; i++) {
    const platform = PLATFORM.get(free(i));
    if (platform && placed(i, 1)) {
      const slot = /^[1-9]$/.test(free(i + 1)) ? Number(free(i + 1)) : (NUMBER.get(free(i + 1)) ?? null);
      const mine = accounts.filter((a) => a.platform === platform);
      const one = slot && !(TASK_REST.has(free(i + 1)) && TASK.has(free(i - 1))) ? mine.find((a) => a.slot === slot) : undefined;
      // One word of a name, said next to the platform: "pip insta".
      const word = free(i - 1);
      const partly = word.length >= 3 && !FOLLOWS.has(word) && !BOTH.has(word) ? mine.filter((a) => a.label.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).includes(word) || letters(a.username ?? '').includes(word)) : [];
      if (one) named.add(one.id);
      else if (partly.length === 1 && mine.length > 1) named.add(partly[0]!.id);
      else platforms.add(platform);
      const from = !one && partly.length === 1 && mine.length > 1 ? i - 1 : BOTH.has(word) || ALL.has(word) ? i - 1 : i;
      for (let k = from; k <= i + (one ? 1 : 0); k++) t[k]!.used = true;
    } else if ((ALL.has(free(i)) || free(i) === 'har') && (PLACE.has(free(i + 1)) || FOLLOWS.has(free(i + 1)) || free(i) === 'everywhere') && !['ka', 'ki', 'ke', 'का', 'की', 'के'].includes(free(i + 1)) && placed(i, 2)) {
      platforms.add('youtube').add('instagram');
      t[i]!.used = true;
      if (PLACE.has(t[i + 1]?.w ?? '')) t[i + 1]!.used = true;
    }
  }
  const byName = accounts.filter((a) => named.has(a.id));
  const wide = accounts.filter((a) => platforms.has(a.platform));
  if (!byName.length && !wide.length) return null;
  // "shashxOP insta" narrows the name to one platform.
  const both = byName.filter((a) => platforms.has(a.platform));
  const names = both.length ? both : byName;
  const rest = wide.filter((a) => !names.some((b) => b.platform === a.platform));
  return accounts.filter((a) => names.includes(a) || (both.length ? false : rest.includes(a))).map((a) => a.id);
}

function titleOf(t: Token[]): string {
  // The little words around what was understood go with it.
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < t.length; i++) {
      const x = t[i]!;
      if (x.used) continue;
      const [before, after] = [t[i - 1]?.used ?? false, t[i + 1]?.used ?? false];
      if ((LEADS.has(x.w) && after) || (FOLLOWS.has(x.w) && before) || (AND.has(x.w) && before && (after || i === t.length - 1)) || !x.w) changed = x.used = true;
    }
  }
  const left = t.filter((x) => !x.used);
  const spoken = left.length < t.length;
  let end = left.length;
  while (end > 0 && (TASK.has(left[end - 1]!.w) || TASK_REST.has(left[end - 1]!.w))) end--;
  // "Things to do" is a title. "Goa vlog post karna hai" has a task at its end.
  if (end > 0 && left.slice(end).some((x) => TASK.has(x.w)) && (spoken || left.length - end > 1)) left.length = end;
  while (spoken && left.length > 1 && ['schedule', 'plan', 'शेड्यूल', 'प्लान'].includes(left[0]!.w)) left.shift();
  return left
    .map((x) => x.raw)
    .join(' ')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/gu, '');
}
