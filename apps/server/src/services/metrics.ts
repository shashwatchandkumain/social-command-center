import type { Metrics } from '@scc/shared';

const EMPTY: Metrics = {
  views: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
  reach: null,
  impressions: null,
  interactions: null,
  followers: null,
  profileVisits: null,
  watchMinutes: null,
  avgViewSeconds: null,
  avgViewPercent: null,
};
export const METRIC_KEYS = Object.keys(EMPTY) as Array<keyof Metrics>;

/** Every number a platform did not give is null, which the interface shows as unavailable. */
export const toMetrics = (m: Record<string, number>): Metrics => Object.fromEntries(METRIC_KEYS.map((k) => [k, m[k] ?? null])) as unknown as Metrics;

/** Adds up days. A total stays null until at least one day reported that number. */
export function sumMetrics(days: Array<Record<string, number>>): Metrics {
  const out = { ...EMPTY };
  for (const d of days) for (const k of METRIC_KEYS) if (d[k] !== undefined) out[k] = (out[k] ?? 0) + d[k];
  return out;
}
