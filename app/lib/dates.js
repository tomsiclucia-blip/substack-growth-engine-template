import { DateTime } from 'luxon';

const DEFAULT_TZ = process.env.TIMEZONE || 'Europe/Berlin';

export function todayInTz(tz = DEFAULT_TZ) {
  return DateTime.now().setZone(tz).toISODate();
}

export function tomorrowInTz(tz = DEFAULT_TZ) {
  return DateTime.now().setZone(tz).plus({ days: 1 }).toISODate();
}

export function inferDay1(notes, tz = DEFAULT_TZ) {
  if (!notes?.length) return null;
  const dates = notes
    .map((n) => n.scheduled_at)
    .filter(Boolean)
    .map((s) => DateTime.fromISO(s).setZone(tz));
  if (!dates.length) return null;
  const earliest = dates.reduce((a, b) => (a < b ? a : b));
  return earliest.toISODate();
}

export function shiftNotes(notes, deltaDays, tz = DEFAULT_TZ) {
  if (!deltaDays) return notes;
  return notes.map((n) => {
    const local = DateTime.fromISO(n.scheduled_at, { setZone: true })
      .setZone(tz)
      .plus({ days: deltaDays });
    const utc = local.toUTC();
    return {
      ...n,
      scheduled_at: local.toISO({ suppressMilliseconds: true }),
      scheduled_at_utc: utc.toISO({ suppressMilliseconds: true }),
    };
  });
}

export function countPastSlots(notes, tz = DEFAULT_TZ) {
  const now = DateTime.now();
  return (notes || []).filter((n) => {
    const dt = DateTime.fromISO(n.scheduled_at_utc || n.scheduled_at);
    return dt.isValid && dt < now;
  }).length;
}

export function daysBetween(fromIsoDate, toIsoDate) {
  const a = DateTime.fromISO(fromIsoDate);
  const b = DateTime.fromISO(toIsoDate);
  if (!a.isValid || !b.isValid) return 0;
  return Math.round(b.diff(a, 'days').days);
}

export function formatDayHeader(isoDate, tz = DEFAULT_TZ) {
  const dt = DateTime.fromISO(isoDate).setZone(tz);
  return dt.toFormat('cccc LLLL d');
}
