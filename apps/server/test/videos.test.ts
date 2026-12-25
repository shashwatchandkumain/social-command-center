import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, IdeaDto, ImportedDto } from '@scc/shared';
import { cluesOf, likeness, uploadWords } from '../src/lib/same-video.ts';
import { at, createHarness, HOUR, makePost, ytTarget, type Client, type Harness } from './harness.ts';

describe('Recognising an uploaded video', () => {
  const is = (d: Parameters<typeof cluesOf>[1], title: string, caption = '') => likeness(cluesOf('Working name', d), uploadWords({ title, caption })) > 0;
  it('goes by the title, whatever its decoration', () => {
    expect(is({ youtubeTitle: 'They Lent Me One Boat. I Sank 7 💀 | GTA 6' }, 'They lent me ONE boat. I sank SEVEN | GTA 6 #shorts')).toBe(true);
    expect(is({ youtubeTitle: 'Some title nobody used', otherTitles: ['Two Keys. One Locked Door (Part 6)'] }, 'Two Keys. One Locked Door (Part 6)')).toBe(true);
    expect(is({ youtubeTitle: 'She Told Me NOT to Dent Her $90,000,000 Yacht' }, 'She told me not to dent her $90000000 yacht')).toBe(true);
  });
  it('keeps parts and look-alikes apart', () => {
    expect(is({ youtubeTitle: 'The Last Bus (Part 1)' }, 'The Last Bus (Part 2)')).toBe(false);
    expect(is({ youtubeTitle: 'POV: Day 1 as an Bus Driver 💀 | GTA 6' }, 'POV: Day 1 as a Taxi Driver 💀 | GTA 6')).toBe(false);
    expect(is({ youtubeTitle: 'POV: Day 1 as a Pilot' }, 'GTA 6 funny moments')).toBe(false);
  });
  it('knows an Instagram post by how its caption starts', () => {
    const tail = '\n\nAn animated horror story in 4 parts. This story is fiction. #horrorstory #scarystories';
    const caption = `The kettle switched itself on behind Ravi. Comment STAY or RUN.${tail}`;
    expect(is({ caption }, '', caption)).toBe(true);
    expect(is({ caption }, '', `Every clock in the house stopped at noon. Comment WAIT or LEAVE.${tail}`)).toBe(false);
    expect(is({ youtubeTitle: 'She Locked 5 Doors. Then Only 4 (Part 1)' }, '', 'She locked 5 doors. Then only 4 (Part 1) 😨\nfollow for part 2')).toBe(true);
  });
});

describe('The list of videos', () => {
  let h: Harness;
  let own: AccountDto[];
  beforeAll(async () => {
    h = await createHarness();
    own = await h.alice.get<AccountDto[]>('/accounts');
    const names = { 'youtube 1': 'shashxOP', 'youtube 2': 'Nights with Pip', 'instagram 1': 'nightswithpip', 'instagram 2': 'shashxop_official' } as Record<string, string>;
    for (const a of own) await h.app.sql`update scc.social_accounts set label = ${names[`${a.platform} ${a.slot}`]!} where id = ${a.id}`;
  });
  afterAll(() => h.close());
  const list = (c: Client = h.alice) => c.get<IdeaDto[]>('/ideas');
  const send = (videos: unknown[], c: Client = h.alice) => c.post<ImportedDto>('/ideas/import', { videos });
  const states = (v: IdeaDto) => Object.fromEntries(v.uploads.map((u) => [`${own.find((a) => a.id === u.accountId)!.platform} ${own.find((a) => a.id === u.accountId)!.slot}`, u.state]));
  const room9 = { series: 'Flat 12', part: 1, name: 'The Tap Kept Running', channel: 'Nights with Pip', stage: 'ready', version: 'v3', youtubeTitle: 'Nobody Moves Into Flat 12 (Part 1)' };

  it('adds videos for the accounts of their channel, in the order given', async () => {
    expect(await send([room9, { ...room9, part: 2, name: 'Someone Upstairs', youtubeTitle: 'The Neighbour Is Not Real (Part 2)' }, { name: 'Pilot', series: 'Day 1', channel: '@shashxOP', uploaded: ['youtube'] }])).toEqual({ added: 3, changed: 0, same: 0 });
    const all = await list();
    expect(all.map((v) => v.title)).toEqual(['The Tap Kept Running', 'Someone Upstairs', 'Pilot']);
    expect(states(all[0]!)).toEqual({ 'youtube 1': 'skip', 'youtube 2': 'todo', 'instagram 1': 'todo', 'instagram 2': 'skip' });
    expect(states(all[2]!)).toEqual({ 'youtube 1': 'done', 'youtube 2': 'skip', 'instagram 1': 'skip', 'instagram 2': 'todo' });
  });

  it('updates what changed and leaves ticks and notes alone', async () => {
    const [first] = await list();
    const insta = own.find((a) => a.platform === 'instagram' && a.slot === 1)!;
    await h.alice.post('/ideas/uploads', { ids: [first!.id], accountId: insta.id, state: 'done' });
    await h.alice.patch(`/ideas/${first!.id}`, { notes: 'Mine' });
    expect(await send([{ ...room9, version: 'v4', notes: 'Theirs' }, { series: 'flat 12', part: 2, name: 'Someone Upstairs' }])).toEqual({ added: 0, changed: 1, same: 1 });
    const again = (await list()).find((v) => v.id === first!.id)!;
    expect(again).toMatchObject({ notes: 'Mine', details: { version: 'v4', youtubeTitle: room9.youtubeTitle } });
    expect(states(again)['instagram 1']).toBe('done');
    expect(await list()).toHaveLength(3);
  });

  it('ticks off what is on the account already, unless the user says otherwise', async () => {
    const yt = own.find((a) => a.platform === 'youtube' && a.slot === 2)!;
    const { sql } = h.app;
    const [p] = await sql`insert into scc.posts (user_id, title, source) values (${h.alice.userId}, 'x', 'imported') returning id`;
    const [t] = await sql`
      insert into scc.post_targets (post_id, user_id, account_id, platform, title, status, published_via, published_at, platform_post_id)
      values (${p!.id}, ${h.alice.userId}, ${yt.id}, 'youtube', 'Nobody moves into Flat 12 (Part 1) #shorts', 'published', 'imported', now(), ${randomBytes(5).toString('hex')}) returning id`;
    const upload = async () => (await list()).find((v) => v.part === 1)!.uploads.find((u) => u.accountId === yt.id)!;
    expect(await upload()).toMatchObject({ state: 'done', post: { id: t!.id, kind: 'published' } });
    expect((await list()).find((v) => v.part === 2)!.uploads.find((u) => u.accountId === yt.id)).toMatchObject({ state: 'todo', post: null });
    await h.alice.post('/ideas/uploads', { ids: [(await list()).find((v) => v.part === 1)!.id], accountId: yt.id, state: 'todo' });
    expect((await upload()).state).toBe('todo');
  });

  it('shows a plan as planned, not as uploaded', async () => {
    const yt = own.find((a) => a.platform === 'youtube' && a.slot === 2)!;
    await makePost(h.alice, { title: 'The Neighbour Is Not Real (Part 2)', targets: [ytTarget(yt.id, { title: 'The Neighbour Is Not Real (Part 2)', caption: '', publishMethod: 'manual', scheduledAt: at(h, 24 * HOUR) })] });
    expect((await list()).find((v) => v.part === 2)!.uploads.find((u) => u.accountId === yt.id)).toMatchObject({ state: 'todo', post: { kind: 'planned' } });
  });

  it('hides, and keeps strangers and nonsense out', async () => {
    const [v] = await list();
    expect(await h.alice.patch(`/ideas/${v!.id}`, { hidden: true })).toMatchObject({ hidden: true });
    expect(await list(h.bob)).toEqual([]);
    const bobs = (await h.bob.get<AccountDto[]>('/accounts'))[0]!;
    await expect(h.bob.post('/ideas/uploads', { ids: [v!.id], accountId: bobs.id, state: 'done' })).rejects.toMatchObject({ status: 404 });
    await expect(h.alice.post('/ideas/uploads', { ids: [v!.id], accountId: bobs.id, state: 'done' })).rejects.toMatchObject({ status: 404 });
    await expect(send([])).rejects.toMatchObject({ status: 422 });
    await expect(send([{ name: '' }])).rejects.toMatchObject({ status: 422 });
    await expect(send(Array.from({ length: 301 }, (_, i) => ({ name: `v${i}` })))).rejects.toMatchObject({ status: 422 });
  });
});
