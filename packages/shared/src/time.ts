import { DateTime } from 'luxon';

/** Every instant is stored in UTC. These helpers are the only place wall-clock time is interpreted. */

export function isValidTimezone(zone: string): boolean {
  return DateTime.now().setZone(zone).isValid;
}

/** "2026-12-24" + "17:00" in Asia/Kolkata -> UTC ISO string. Returns null for an invalid date or time. */
export function zonedToUtcIso(date: string, time: string, zone: string): string | null {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone });
  return dt.isValid ? dt.toUTC().toISO({ suppressMilliseconds: true }) : null;
}

export function utcToZonedParts(iso: string, zone: string): { date: string; time: string } {
  const dt = DateTime.fromISO(iso, { zone });
  return { date: dt.toFormat('yyyy-MM-dd'), time: dt.toFormat('HH:mm') };
}

export function zonedDateKey(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone }).toFormat('yyyy-MM-dd');
}

/** Short zone label for the interface: IST for India, otherwise an abbreviation or a UTC offset. */
export function zoneLabel(zone: string, at: string = new Date().toISOString()): string {
  if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'IST';
  return DateTime.fromISO(at, { zone }).offsetNameShort ?? zone;
}

export function formatInZone(iso: string, zone: string, format: string): string {
  return DateTime.fromISO(iso, { zone }).setLocale('en-IN').toFormat(format);
}

/** Replaces the calendar date of an instant while keeping its wall-clock time in the given zone. */
export function moveToDate(iso: string, date: string, zone: string): string | null {
  return zonedToUtcIso(date, utcToZonedParts(iso, zone).time, zone);
}
