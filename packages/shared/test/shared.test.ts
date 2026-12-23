import { describe, expect, it } from 'vitest';
import {
  checkTarget,
  composeInstagramCaption,
  instagramMetadataSchema,
  isYoutubeShort,
  moveToDate,
  parseHashtags,
  parsePlatformUrl,
  utcToZonedParts,
  youtubeMetadataSchema,
  youtubeTagLength,
  zonedDateKey,
  zonedToUtcIso,
  type RuleMedia,
} from '../src/index.ts';

const video: RuleMedia = { kind: 'video', mimeType: 'video/mp4', sizeBytes: 50e6, durationSeconds: 30, width: 1080, height: 1920 };
const yt = (title: string, caption = '', tags: string[] = []) => ({ platform: 'youtube' as const, title, caption, metadata: youtubeMetadataSchema.parse({ tags }) });
const ig = (caption: string, meta: object = {}) => ({ platform: 'instagram' as const, title: '', caption, metadata: instagramMetadataSchema.parse(meta) });
const errors = (...args: Parameters<typeof checkTarget>) => checkTarget(...args).filter((i) => i.severity === 'error').map((i) => i.field);

describe('time', () => {
  it('converts IST to UTC and back', () => {
    expect(zonedToUtcIso('2026-12-24', '17:00', 'Asia/Kolkata')).toBe('2026-12-24T11:30:00Z');
    expect(utcToZonedParts('2026-12-24T11:30:00Z', 'Asia/Kolkata')).toEqual({ date: '2026-12-24', time: '17:00' });
    expect(zonedToUtcIso('2026-02-30', '10:00', 'Asia/Kolkata')).toBeNull();
  });
  it('puts late-night posts on the right day', () => {
    expect(zonedDateKey('2026-12-24T19:00:00Z', 'Asia/Kolkata')).toBe('2026-12-25');
    expect(zonedDateKey('2026-12-24T18:00:00Z', 'Asia/Kolkata')).toBe('2026-12-24');
  });
  it('keeps the clock time when a post moves across a daylight-saving change', () => {
    expect(moveToDate('2026-10-24T09:00:00Z', '2026-10-26', 'Europe/London')).toBe('2026-10-26T10:00:00Z');
  });
});

describe('platform rules', () => {
  it('accepts normal posts', () => {
    expect(errors(yt('Title', 'Text', ['a tag']), video)).toEqual([]);
    expect(errors(ig('Hello #a', { hashtags: ['b'] }), video)).toEqual([]);
  });
  it('counts YouTube tags the way YouTube does', () => {
    expect(youtubeTagLength(['foo bar', 'baz'])).toBe(7 + 2 + 3 + 1);
    expect(errors(yt('T', '', Array.from({ length: 60 }, () => 'eight888')), video)).toEqual(['tags']);
  });
  it('finds YouTube problems', () => {
    expect(errors(yt(''), video)).toEqual(['title']);
    expect(errors(yt('a <b>'), video)).toEqual(['title']);
    expect(errors(yt('T'), { ...video, kind: 'image', mimeType: 'image/jpeg' })).toEqual(['media']);
    expect(errors(yt('T'), null)).toEqual(['media']);
    expect(errors(yt('🎬'.repeat(100)), video)).toEqual([]);
  });
  it('finds Instagram problems', () => {
    expect(errors(ig('x'.repeat(2195), { hashtags: ['toolong'] }), video)).toEqual(['caption']);
    expect(errors(ig(Array.from({ length: 16 }, (_, i) => `#a${i}`).join(' '), { hashtags: Array.from({ length: 15 }, (_, i) => `b${i}`) }), video)).toEqual(['hashtags']);
    expect(errors(ig(''), { ...video, durationSeconds: 2 })).toEqual(['media']);
    expect(errors(ig(''), { ...video, sizeBytes: 301 * 1024 * 1024 })).toEqual(['media']);
    expect(errors(ig(''), { ...video, mimeType: 'video/webm' })).toEqual(['media']);
    expect(errors(ig('', { mediaType: 'IMAGE' }), { ...video, kind: 'image', mimeType: 'image/png', sizeBytes: 1e6 })).toEqual(['media']);
  });
  it('recognises Shorts', () => {
    expect(isYoutubeShort(video)).toBe(true);
    expect(isYoutubeShort({ ...video, width: 1920, height: 1080 })).toBe(false);
    expect(isYoutubeShort({ ...video, durationSeconds: 181 })).toBe(false);
  });
});

describe('text and links', () => {
  it('cleans hashtags, including Indian scripts', () => {
    expect(parseHashtags('#Mumbai, mumbai nights! #नमस्ते')).toEqual(['Mumbai', 'nights', 'नमस्ते']);
    expect(composeInstagramCaption('Hi ', ['a', '#b'])).toBe('Hi\n\n#a #b');
    expect(composeInstagramCaption('', [])).toBe('');
  });
  it('only accepts real post links', () => {
    expect(parsePlatformUrl('youtube', 'https://youtu.be/dQw4w9WgXcQ?t=1')?.postId).toBe('dQw4w9WgXcQ');
    expect(parsePlatformUrl('youtube', 'https://www.youtube.com/shorts/dQw4w9WgXcQ')?.postId).toBe('dQw4w9WgXcQ');
    expect(parsePlatformUrl('youtube', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parsePlatformUrl('youtube', 'https://www.youtube.com/@channel')).toBeNull();
    expect(parsePlatformUrl('instagram', 'https://www.instagram.com/reel/Cabc123/?igsh=1')?.url).toBe('https://www.instagram.com/reel/Cabc123/');
    expect(parsePlatformUrl('instagram', 'javascript:alert(1)')).toBeNull();
  });
});
