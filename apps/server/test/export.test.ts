import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto } from '@scc/shared';
import { serial, xlsx } from '../src/lib/xlsx.ts';
import { createHarness, type Client, type Harness } from './harness.ts';

const DAY = 86_400_000;

/** Reads a workbook back as { sheet name: rows of cell texts }. */
function read(file: Buffer): Record<string, string[][]> {
  const parts = new Map<string, string>();
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50; ) {
    const [size, name] = [file.readUInt32LE(at + 18), file.readUInt16LE(at + 26)];
    parts.set(file.toString('utf8', at + 30, at + 30 + name), inflateRawSync(file.subarray(at + 30 + name, at + 30 + name + size)).toString());
    at += 30 + name + size;
  }
  const plain = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const names = [...parts.get('xl/workbook.xml')!.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]!);
  return Object.fromEntries(
    names.map((n, i) => [
      n,
      [...parts.get(`xl/worksheets/sheet${i + 1}.xml`)!.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((row) => {
        const cells: string[] = [];
        for (const c of row[1]!.matchAll(/<c r="([A-Z]+)\d+"[^>]*>(.*?)<\/c>/gs)) cells[[...c[1]!].reduce((sum, l) => sum * 26 + l.charCodeAt(0) - 64, 0) - 1] = plain(c[2]!);
        return Array.from(cells, (v) => v ?? '');
      }),
    ]),
  );
}
const table = (rows: string[][]) => rows.slice(1).map((r) => Object.fromEntries(rows[0]!.map((title, i) => [title, r[i] ?? ''])));

describe('Exporting everything', () => {
  let h: Harness;
  beforeAll(async () => void (h = await createHarness()));
  afterAll(() => h.close());

  const get = async (who: Client) => {
    const res = await fetch(`${h.baseUrl}/api/export`, { headers: { cookie: `scc_access=${who.userId}|${who.email}` } });
    return { res, sheets: read(Buffer.from(await res.arrayBuffer())) };
  };

  it('writes text exactly as it is, never as a formula', () => {
    const text = '=HYPERLINK("x") <b> & “हिन्दी” 🎬\nline \u0001two';
    const file = xlsx([{ name: 'A & B', columns: [{ title: 'T', width: 9 }, { title: 'N', width: 9 }], rows: [[text, 0], [null, 1.5]] }]);
    expect(read(file)).toEqual({ 'A &amp; B': [['T', 'N'], [text.replace('\u0001', ''), '0'], ['', '1.5']] });
    expect(serial(Date.UTC(2026, 11, 25))).toBe(46_381);
  });

  it('has each post with its time, numbers and result, and only for its owner', async () => {
    await h.alice.get('/me');
    await h.bob.get('/me');
    await h.alice.patch('/settings', { timezone: 'Asia/Kolkata' });
    const yt = (await h.alice.get<AccountDto[]>('/accounts')).find((a) => a.platform === 'youtube')!;
    const { sql } = h.app;
    // 20:00 UTC is already the next day in India.
    const start = Math.floor(h.clock.now / DAY) * DAY - 20 * DAY + 20 * 3_600_000;
    for (const [i, views] of [100, 200, 300, 400, 1000, null].entries()) {
      const at = new Date(start + i * DAY);
      const [post] = await sql`insert into scc.posts (user_id, title, source) values (${h.alice.userId}, 'x', 'imported') returning id`;
      const [t] = await sql`
        insert into scc.post_targets (post_id, user_id, account_id, platform, title, caption, status, published_via, published_at, platform_post_id, details)
        values (${post!.id}, ${h.alice.userId}, ${yt.id}, 'youtube', ${`Video ${i}`}, 'Words', 'published', 'imported', ${at}, ${`v${i}`}, '{"kind": "Video", "seconds": 65, "tags": ["a", "b"]}') returning id`;
      if (views !== null) await sql`insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics) values (${h.alice.userId}, ${yt.id}, ${t!.id}, ${new Date(at.getTime() + 2 * DAY)}, ${sql.json({ views, likes: 10 })})`;
    }
    await sql`insert into scc.analytics_snapshots (user_id, account_id, target_id, metric_date, metrics) values (${h.alice.userId}, ${yt.id}, null, '2026-12-01', ${sql.json({ views: 77, followers: -2 })})`;

    const { res, sheets } = await get(h.alice);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="?social-data-\d{4}-\d\d-\d\d\.xlsx"?$/);
    const posts = table(sheets.Posts!);
    expect(posts.map((p) => [p.Title, p.Views, p.Result, p['Times usual views']])).toEqual([
      ['Video 5', '', '', ''],
      ['Video 4', '1000', 'Hit', '3.33'],
      ['Video 3', '400', 'Hit', '1.33'],
      ['Video 2', '300', 'Usual', '1'],
      ['Video 1', '200', 'Flop', '0.67'],
      ['Video 0', '100', 'Flop', '0.33'],
    ]);
    expect(posts[1]).toMatchObject({ 'Length (seconds)': '65', Tags: 'a, b', Reach: '', 'Likes per 1000 views': '10', 'Hours since previous post': '24', 'Posted on': String(serial(Math.floor((start + 4 * DAY) / DAY) * DAY + DAY)) });
    expect(Number(posts[1]!['Posted at']) * 24).toBeCloseTo(1.5);
    expect(table(sheets['Post growth']!)).toHaveLength(5);
    expect(table(sheets['Post growth']!)[0]).toMatchObject({ Title: 'Video 4', 'Days since posting': '2', Views: '1000' });
    expect(table(sheets['Account days']!)).toMatchObject([{ Views: '77', 'Followers gained': '-2', Likes: '' }]);
    expect(JSON.stringify(sheets)).not.toContain(h.alice.email);

    const other = (await get(h.bob)).sheets;
    expect([other.Posts!.length, other['Post growth']!.length, other['Account days']!.length]).toEqual([1, 1, 1]);
    expect((await fetch(`${h.baseUrl}/api/export`)).status).toBe(401);
  });
});
