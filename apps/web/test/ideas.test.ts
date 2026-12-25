import { describe, expect, it } from 'vitest';
import { nextPart } from '../src/features/coach/next-part.ts';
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
