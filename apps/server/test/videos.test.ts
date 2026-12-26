import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, IdeaDto, ImportedDto, PostDto } from '@scc/shared';
import { cluesOf, likeness, uploadWords } from '../src/lib/same-video.ts';
import type { HistoryItem } from '../src/platforms/types.ts';
import { matchPlans } from '../src/services/imports.ts';
import { at, createHarness, HOUR, igTarget, makePost, ytTarget, type Client, type Harness } from './harness.ts';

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

  it('ties a plan to its video, whatever the plan is called, until it is up', async () => {
    const [yt, ig] = [own.find((a) => a.platform === 'youtube' && a.slot === 2)!, own.find((a) => a.platform === 'instagram' && a.slot === 1)!];
    const [yt1] = own.filter((a) => a.platform === 'youtube');
    await send([{ series: 'Flat 12', part: 3, name: 'The Lease', channel: 'Nights with Pip', stage: 'ready', youtubeTitle: 'He signed it in his sleep (Part 3)' }, { series: 'Flat 12', part: 4, name: 'The Keys', channel: 'Nights with Pip', stage: 'ready', youtubeTitle: 'Two keys and no door at all (Part 4)' }]);
    const get = async (part: number) => (await list()).find((v) => v.part === part && v.series === 'Flat 12')!;
    const on = async (part: number, a: AccountDto) => (await get(part)).uploads.find((u) => u.accountId === a.id)!;
    const video = await get(3);
    const when = { publishMethod: 'manual', scheduledAt: at(h, 2 * HOUR) };
    const post = await makePost(h.alice, { videoId: video.id, title: 'Other words', targets: [ytTarget(yt.id, { ...when, title: 'Other words' }), ytTarget(yt1!.id, { ...when, title: 'Other words' }), igTarget(ig.id, when)] });
    expect(post).toMatchObject({ videoId: video.id, targets: [{ videoId: video.id }, { videoId: video.id }, { videoId: video.id }] });
    expect(await on(3, yt)).toMatchObject({ state: 'todo', post: { kind: 'planned' } });
    // It was not meant for this channel before. Planning it there says otherwise.
    expect(await on(3, yt1!)).toMatchObject({ state: 'todo', post: { kind: 'planned' } });
    // At the planned time another video goes up instead, and then the right one.
    const { sql } = h.app;
    const item = (title: string, n: string) => ({ platformPostId: n, title, caption: '', url: null, thumbnailUrl: null, publishedAt: new Date(h.clock.now + 2 * HOUR), details: {} }) as unknown as HistoryItem;
    const account = { id: yt.id, userId: h.alice.userId, platform: 'youtube' as const };
    expect((await sql.begin((tx) => matchPlans(tx, account, [item('Two keys and no door at all (Part 4) #shorts', 'k1')]))).size).toBe(0);
    expect((await sql.begin((tx) => matchPlans(tx, account, [item('A completely new title', 'k2')]))).size).toBe(1);
    const mine = post.targets.find((t) => t.accountId === yt.id)!;
    await h.alice.post(`/targets/${mine.id}/mark-posted`, {});
    expect(await on(3, yt)).toMatchObject({ state: 'done', post: { id: mine.id, kind: 'published' } });
    // Edits that do not mention the video keep it, and null lets go of it.
    const other = await makePost(h.alice, { videoId: (await get(4)).id, targets: [ytTarget(yt.id, { ...when, title: 'Keys' })] });
    const edit = (over: object) => h.alice.put<PostDto>(`/posts/${other.id}`, { action: 'schedule', targets: [ytTarget(yt.id, { ...when, title: 'Keys' })], ...over });
    expect((await edit({})).videoId).toBe((await get(4)).id);
    expect((await edit({ videoId: null })).videoId).toBeNull();
    expect((await on(4, yt)).post).toBeNull();
    await expect(makePost(h.bob, { videoId: video.id, targets: [ytTarget((await h.bob.get<AccountDto[]>('/accounts')).find((a) => a.platform === 'youtube')!.id, when)] })).rejects.toMatchObject({ status: 404 });
  });

  it('counts an upload made after the user said there was none', async () => {
    const yt = own.find((a) => a.platform === 'youtube' && a.slot === 2)!;
    const video = (await list()).find((v) => v.series === 'Flat 12' && v.part === 4)!;
    await h.alice.post('/ideas/uploads', { ids: [video.id], accountId: yt.id, state: 'todo' });
    const post = await makePost(h.alice, { videoId: video.id, targets: [ytTarget(yt.id, { publishMethod: 'manual', scheduledAt: at(h, 3 * HOUR) })] });
    const { sql } = h.app;
    const state = async () => (await list()).find((v) => v.id === video.id)!.uploads.find((u) => u.accountId === yt.id)!;
    await sql`update scc.post_targets set status = 'published', published_via = 'manual', published_at = now() + interval '1 minute' where id = ${post.targets[0]!.id}`;
    expect((await state()).state).toBe('done');
    await sql`update scc.post_targets set published_at = now() - interval '1 day' where id = ${post.targets[0]!.id}`;
    expect(await state()).toMatchObject({ state: 'todo', post: null });
  });

  it('keeps texts written by hand, and takes emptied ones away', async () => {
    const made = await h.alice.post<IdeaDto>('/ideas', { title: 'By hand', stage: 'ready', details: { caption: 'Say hi', tags: '' } });
    expect(made).toMatchObject({ series: '', details: { caption: 'Say hi' } });
    expect(made.details).not.toHaveProperty('tags');
    expect(made.uploads).toHaveLength(own.length);
    const changed = await h.alice.patch<IdeaDto>(`/ideas/${made.id}`, { details: { caption: '', tags: 'a, b' } });
    expect(changed.details).toEqual({ tags: 'a, b' });
    // The same video in a list is not a second one.
    expect(await send([{ name: 'By hand', category: 'Horror', progress: 'Done' }])).toEqual({ added: 0, changed: 1, same: 0 });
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
