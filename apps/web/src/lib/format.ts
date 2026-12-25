import { formatInZone, utcToZonedParts, zonedDateKey, zoneLabel } from '@scc/shared';
import { DateTime } from 'luxon';
import { useEffect, useMemo, useState } from 'react';
import { useSettings } from './queries.ts';

/** Date and time formatting in the timezone from Settings. Everything on screen goes through here. */
export function useDates() {
  const { timezone } = useSettings();
  return useMemo(() => {
    const f = (format: string) => (iso: string) => formatInZone(iso, timezone, format);
    const today = () => DateTime.now().setZone(timezone).toFormat('yyyy-MM-dd');
    const day = (iso: string) => {
      const d = DateTime.fromISO(iso, { zone: timezone }).startOf('day');
      const diff = Math.round(d.diff(DateTime.now().setZone(timezone).startOf('day'), 'days').days);
      if (diff === 0) return 'Today';
      if (diff === 1) return 'Tomorrow';
      if (diff === -1) return 'Yesterday';
      return d.setLocale('en-IN').toFormat(d.year === DateTime.now().setZone(timezone).year ? 'ccc, d LLL' : 'ccc, d LLL yyyy');
    };
    const time = f('h:mm a');
    return {
      timezone,
      zone: zoneLabel(timezone),
      time,
      date: f('d LLL yyyy'),
      short: f('d LLL'),
      weekday: f('cccc'),
      full: f('ccc, d LLL yyyy, h:mm a'),
      key: (iso: string) => zonedDateKey(iso, timezone),
      parts: (iso: string) => utcToZonedParts(iso, timezone),
      today,
      /** "Today", "Tomorrow", "Fri, 26 Dec". */
      day,
      /** As short as it gets: "Today 7 pm", "Sat 8:30 pm". */
      chip: (iso: string) => {
        const near = day(iso);
        return `${/^[A-Z][a-z]+$/.test(near) ? near : f('ccc')(iso)} ${time(iso).replace(':00', '')}`;
      },
      /** Inside a sentence: "tomorrow, 6:00 pm", "Fri, 26 Dec, 6:00 pm". */
      inText: (iso: string) => `${day(iso).replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase())}, ${time(iso)}`,
    };
  }, [timezone]);
}

/** Re-renders on a clock tick, for countdowns and relative times. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** "2d 4h", "3h 12m", "4m 09s". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [d, h, m] = [Math.floor(s / 86_400), Math.floor((s % 86_400) / 3600), Math.floor((s % 3600) / 60)];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}
export function ago(iso: string, now = Date.now()): string {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function bytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 100 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
export function duration(seconds: number): string {
  const s = Math.round(seconds);
  const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return parts[0] ? `${parts[0]}:${String(parts[1]).padStart(2, '0')}:${String(parts[2]).padStart(2, '0')}` : `${parts[1]}:${String(parts[2]).padStart(2, '0')}`;
}
export const compact = (n: number) => new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
