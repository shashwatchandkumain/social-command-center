import { describe, expect, it } from 'vitest';
import { parseQuick } from '../src/index.ts';

const accounts = [
  { id: 'y1', platform: 'youtube', slot: 1, label: 'shashxOP', username: '@shashxOP' },
  { id: 'y2', platform: 'youtube', slot: 2, label: 'Nights with Pip', username: '@NightswithPip' },
  { id: 'i1', platform: 'instagram', slot: 1, label: 'Instagram Account 1', username: 'nightswithpip' },
  { id: 'i2', platform: 'instagram', slot: 2, label: 'Instagram Account 2', username: 'shashxop_official' },
] as const;
// Friday, 25 December 2026, 1:00 pm in India.
const read = (text: string, now = '2026-12-25T07:30:00Z') => {
  const { title, when, accounts: a } = parseQuick(text, { accounts: [...accounts], now: new Date(now), zone: 'Asia/Kolkata', defaultTime: '18:00' });
  return [title, when && `${when.date} ${when.time}`, a && a.join()];
};
const [YT, IG, ALL] = ['y1,y2', 'i1,i2', 'y1,y2,i1,i2'];

describe('a plan in one sentence', () => {
  it.each([
    // Hinglish
    ['Goa vlog kal shaam 7 baje dono insta', ['Goa vlog', '2026-12-26 19:00', IG]],
    ['Goa vlog part 2 parso subah 9 baje youtube pe post karna hai', ['Goa vlog part 2', '2026-12-27 09:00', YT]],
    ['aaj raat saade 9 baje The doll that laughed insta par', ['The doll that laughed', '2026-12-25 21:30', IG]],
    ['Room 307 agle somvar ko sab jagah', ['Room 307', '2026-12-28 18:00', ALL]],
    ['BGMI montage 2 din baad youtube 1', ['BGMI montage', '2026-12-27 18:00', 'y1']],
    ['BGMI montage 3 ghante baad', ['BGMI montage', '2026-12-25 16:00', null]],
    ['kal raat 12 baje new year special', ['new year special', '2026-12-27 00:00', null]],
    ['Horror story 28 tarikh ko paune 8 baje', ['Horror story', '2026-12-28 19:45', null]],
    ['wake up shaniwar dedh baje yt', ['wake up', '2026-12-26 13:30', YT]],
    ['Doll video kal 7 baje nights with pip pe daal do', ['Doll video', '2026-12-26 19:00', 'y2,i1']],
    ['Doll video kal 7 baje pip insta', ['Doll video', '2026-12-26 19:00', 'i1']],
    ['shaam ko 6 baje gaming clip', ['gaming clip', '2026-12-25 18:00', null]],
    // Hindi, the way speech recognition writes it
    ['गोवा व्लॉग कल शाम सात बजे दोनों इंस्टाग्राम पर', ['गोवा व्लॉग', '2026-12-26 19:00', IG]],
    ['डरावनी कहानी परसों रात साढ़े ९ बजे यूट्यूब पर पोस्ट करना है', ['डरावनी कहानी', '2026-12-27 21:30', YT]],
    ['नया वीडियो रविवार को सब जगह', ['नया वीडियो', '2026-12-27 18:00', ALL]],
    // English
    ['Goa vlog tomorrow at 7:30 pm on instagram and youtube', ['Goa vlog', '2026-12-26 19:30', ALL]],
    ['Goa vlog on 2 jan 7pm', ['Goa vlog', '2027-01-02 19:00', null]],
    ['Goa vlog Dec 31, 11.45pm', ['Goa vlog', '2026-12-31 23:45', null]],
    ['Goa vlog 5/1 at 20:15', ['Goa vlog', '2027-01-05 20:15', null]],
    ['Goa vlog day after tomorrow evening', ['Goa vlog', '2026-12-27 18:00', null]],
    ['Goa vlog tonight', ['Goa vlog', '2026-12-25 21:00', null]],
    ['Goa vlog in 2 days', ['Goa vlog', '2026-12-27 18:00', null]],
    ['Goa vlog fri 6pm', ['Goa vlog', '2027-01-01 18:00', null]],
  ])('%s', (text, expected) => expect(read(text)).toEqual(expected));

  it('takes the reading that is still ahead', () => {
    expect(read('clip 11 baje')).toEqual(['clip', '2026-12-25 23:00', null]);
    expect(read('clip 1 baje')).toEqual(['clip', '2026-12-26 13:00', null]);
    expect(read('clip aaj subah 9 baje')[1]).toBe('2026-12-25 09:00'); // Passed, and the form says so.
    expect(read('clip at 6 pm', '2026-12-25T15:00:00Z')[1]).toBe('2026-12-26 18:00');
  });

  it.each(['Goa vlog, part 1', 'Horror night vlog', 'Top 7 horror games', 'How to grow on YouTube fast', '10 things to do in Goa', 'Sun temple', 'Room 307', 'I survived 24 hours in a haunted house', 'The May I never forgot', 'Do ajnabi', 'Sab kuch theek hai', 'Things to do', 'He laughed at the doll until it laughed back'])(
    'leaves a plain title alone: %s',
    (text) => expect(read(text)).toEqual([text, null, null]),
  );

  it('knows places without a time only at the end', () => {
    expect(read('Goa vlog dono insta')).toEqual(['Goa vlog', null, IG]);
    expect(read('Goa vlog shashxop')).toEqual(['Goa vlog', null, 'y1']);
  });

  it('survives anything', () => {
    for (const text of ['', '   ', 'kal', '7 baje', '99/99', '31/2 x', '25:99 pm', '0 baje', '\u0000 कल कल कल', 'at', 'in 2'.repeat(50)]) expect(() => read(text)).not.toThrow();
    expect(read('kal')).toEqual(['', '2026-12-26 18:00', null]);
  });
});
