import { describe, expect, it } from 'vitest';
import { parseVideos, videoKey } from '../src/index.ts';

describe('reading a list of videos', () => {
  const good = '{"series": "Flat 12", "part": 1, "name": "The Tap Kept Running", "stage": "ready", "caption": "Say \\"OPEN\\" {or} LOCK"}';

  it('finds the videos between other words', () => {
    const { videos, unread, cut } = parseVideos(`Here you go, "boss":\n\`\`\`json\n{"videos": [${good}]}\n\`\`\`\nAnything else?`);
    expect(videos).toEqual([{ series: 'Flat 12', part: 1, name: 'The Tap Kept Running', stage: 'ready', caption: 'Say "OPEN" {or} LOCK' }]);
    expect([unread, cut]).toEqual([0, false]);
  });

  it('keeps what is whole when the end is missing', () => {
    const { videos, cut } = parseVideos(`{"videos": [${good}, {"name": "Half a vid`);
    expect(videos).toHaveLength(1);
    expect(cut).toBe(true);
  });

  it('forgives real line breaks, spare commas and near misses', () => {
    const { videos } = parseVideos('[{"name": "Pilot", "stage": "Script", "version": 3, "seconds": "41.6 s", "part": null, "series": "", "tags": ["a", "b"], "description": "one\ntwo", "uploaded": ["YouTube", "tiktok"],}]');
    expect(videos).toEqual([{ name: 'Pilot', stage: 'idea', version: 'v3', seconds: 42, tags: 'a, b', description: 'one\ntwo', uploaded: ['youtube'] }]);
  });

  it('counts what it cannot use and merges the same video sent twice', () => {
    const { videos, unread } = parseVideos(`${good} {"name": "", "x": 1} {"series": "flat 12", "part": 1, "name": "The Tap Kept Running", "version": "v4"} {"title": "not one of ours"}`);
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({ version: 'v4', stage: 'ready' });
    expect(unread).toBe(1);
    expect(parseVideos('nothing here {').videos).toEqual([]);
  });

  it('knows a part by its series and number, whatever it is called now', () => {
    expect(videoKey({ series: 'The 4:44 Caller', part: 2, name: 'a' })).toBe(videoKey({ series: 'the 4-44 caller', part: 2, name: 'b' }));
    expect(videoKey({ series: 'Day 1', name: 'Pilot' })).not.toBe(videoKey({ series: 'Day 1', name: 'Taxi' }));
  });
});
