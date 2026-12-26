import type { AccountDto, IdeaDto } from '@scc/shared';
import { describe, expect, it } from 'vitest';
import { nextPart } from '../src/features/coach/next-part.ts';
import { leftFor, listOf, matching, seriesOf } from '../src/features/ideas/lists.ts';
import { promptFor } from '../src/features/ideas/prompt.ts';
import { textsFor } from '../src/features/ideas/texts.ts';
import { shared } from '../src/features/ideas/shared.ts';

const from = (values: Record<string, string>) => shared(new URLSearchParams(values));

describe('sharing something to the app', () => {
  it('keeps the link in the notes and uses the words as the idea', () => {
    expect(from({ text: 'https://www.instagram.com/reel/abc/' })).toEqual({ title: '', notes: 'https://www.instagram.com/reel/abc/', stage: 'idea' });
    expect(from({ title: 'Haunted lift', text: 'Look at this https://youtu.be/x1', url: '' })).toEqual({ title: 'Haunted lift', notes: 'Look at this\nhttps://youtu.be/x1', stage: 'idea' });
    expect(from({ text: 'Haunted lift\nsecond line', url: 'https://youtu.be/x1' })).toEqual({ title: 'Haunted lift', notes: 'Haunted lift\nsecond line\nhttps://youtu.be/x1', stage: 'idea' });
    expect(from({ text: 'Haunted lift' })).toEqual({ title: 'Haunted lift', notes: '', stage: 'idea' });
  });
  it('opens nothing on an ordinary visit', () => {
    expect(from({ show: 'x' })).toBeNull();
    expect(from({ title: ' ' })).toBeNull();
  });
});

describe('naming a sequel', () => {
  it('counts on from the part that did well', () => {
    expect(nextPart('The doll laughed first #shorts #horror')).toBe('The doll laughed first, part 2');
    expect(nextPart('The doll, Part 2 #shorts')).toBe('The doll, Part 3');
    expect(nextPart('Part 9: Bro drove a truck')).toBe('Part 10: Bro drove a truck');
    expect(nextPart('#shorts')).toBe('#shorts, part 2');
  });
});

type Up = IdeaDto['uploads'][number];
const plan = { id: 'p', at: '2026-12-26T12:30:00.000Z', kind: 'planned' } as const;
const v = (title: string, states: Array<Up['state'] | 'planned'>, over: Partial<IdeaDto> = {}) =>
  ({ id: title, title, notes: '', stage: 'ready', series: 'Flat 12', part: null, channel: 'Tales', hidden: false, details: {}, uploads: states.map((s, i) => ({ accountId: `a${i}`, state: s === 'planned' ? 'todo' : s, post: s === 'planned' ? plan : null })), ...over }) as IdeaDto;

describe('the lists of videos', () => {
  it('puts each one where it belongs', () => {
    expect(listOf(v('x', ['done', 'todo']))).toBe('ready');
    expect(listOf(v('x', ['done', 'skip']))).toBe('up');
    expect(listOf(v('x', ['done', 'todo']), 'a0')).toBe('up');
    expect(listOf(v('x', ['skip', 'skip']))).toBe('hidden');
    expect(listOf(v('x', ['todo'], { stage: 'making' }))).toBe('making');
    // One that stands alone is not waiting for accounts nobody chose.
    const loose = { series: '', channel: '' };
    expect(listOf(v('x', ['done', 'todo'], loose))).toBe('up');
    expect(listOf(v('x', ['done', 'planned'], loose))).toBe('ready');
    expect(listOf(v('x', ['todo', 'planned'], loose))).toBe('ready');
  });
  it('offers only what is finished and still open on a chosen account', () => {
    const all = [v('left', ['todo', 'skip']), v('planned', ['planned', 'skip']), v('up', ['done', 'todo']), v('making', ['todo', 'todo'], { stage: 'making' }), v('hidden', ['todo', 'todo'], { hidden: true })];
    expect(leftFor(all, ['a0']).map((x) => x.title)).toEqual(['left']);
    expect(leftFor(all, ['a0', 'a1']).map((x) => x.title)).toEqual(['left', 'up']);
  });
  it('finds a video by series, part or upload title', () => {
    const all = [v('The Tap', [], { part: 1 }), v('Upstairs', [], { part: 12, details: { youtubeTitle: 'She heard steps' } })];
    expect(matching(all, 'flat 12 part 1').map((x) => x.title)).toEqual(['The Tap']);
    expect(matching(all, 'tap').map((x) => x.title)).toEqual(['The Tap']);
    expect(matching(all, 'heard ste').map((x) => x.title)).toEqual(['Upstairs']);
    expect(matching(all, 'goa vlog')).toEqual([]);
    expect(seriesOf(all.toReversed())[0]!.videos.map((x) => x.part)).toEqual([1, 12]);
  });
  it('has the texts of each platform in the order they are pasted', () => {
    const d = { youtubeTitle: 'T', description: 'D', tags: 'a, b', caption: 'C', comment: 'P' };
    expect(textsFor(v('x', [], { details: d }), 'youtube')).toEqual([['Title', 'T'], ['Description', 'D'], ['Tags', 'a, b'], ['Pinned comment', 'P']]);
    expect(textsFor(v('x', [], { details: d }), 'instagram')).toEqual([['Caption', 'C']]);
    expect(textsFor(v('x', [], { notes: 'n', details: { description: 'D' } }), 'instagram')).toEqual([]);
    expect(textsFor(v('x', [], { notes: 'n' }), 'instagram')).toEqual([['Caption', 'n']]);
  });
  it('asks for everything, or only for what is being made', () => {
    const accounts = [{ label: 'Tales', platform: 'youtube' }] as AccountDto[];
    const known = [v('The Tap', [], { part: 1 }), v('Alone', [], { series: '', stage: 'making' }), v('A thought', [], { series: '', stage: 'idea' })];
    expect(promptFor(accounts, known)).toMatch(/^Make a list of all[\s\S]+- Flat 12 \| 1 \| The Tap \| ready[\s\S]+- Single videos \| - \| Alone \| making/);
    expect(promptFor(accounts, known)).not.toContain('A thought');
    expect(promptFor(accounts, known, true)).toMatch(/^Tell me which videos we are making right now/);
  });
});
