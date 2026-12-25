import { plainName } from '@scc/shared';

const core = (names: Array<string | null>) => names.map((n) => plainName(n ?? '').replace(/(official|channel|yt|tv)$/, '')).filter((s) => s.length >= 4);
/** "Nights with Pip" and "@nightswithpip" are one channel, and so are "shashxOP" and "shashxop_official". */
export const sameName = (a: Array<string | null>, b: Array<string | null>): boolean =>
  core(a).some((x) => core(b).some((y) => x === y || (Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x)))));
