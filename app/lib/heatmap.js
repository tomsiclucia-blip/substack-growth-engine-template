import { DateTime } from 'luxon';

const DEFAULT_TZ = process.env.TIMEZONE || 'Europe/Berlin';

// Engagement score weights — matches the success metric the operator picked.
function score(n) {
  return (n.likes || 0) + (n.restacks || 0) * 2 + (n.replies || 0) * 3;
}

// Builds a 7-day x 24-hour grid keyed by Sunday=0, where each cell holds
// total engagement and note count. Only cells with at least one note appear
// in the array; consumers should treat absence as zero.
export function buildHeatmap(notes, tz = DEFAULT_TZ) {
  const grid = new Map();
  for (const n of notes || []) {
    if (!n.published_at) continue;
    const dt = DateTime.fromISO(n.published_at).setZone(tz);
    if (!dt.isValid) continue;
    const dow = dt.weekday % 7; // luxon: Mon=1..Sun=7 → Sun=0..Sat=6
    const hour = dt.hour;
    const key = `${dow}-${hour}`;
    const cell = grid.get(key) || { day_of_week: dow, hour_of_day: hour, engagement: 0, note_count: 0 };
    cell.engagement += score(n);
    cell.note_count += 1;
    grid.set(key, cell);
  }
  return [...grid.values()].sort((a, b) =>
    a.day_of_week - b.day_of_week || a.hour_of_day - b.hour_of_day
  );
}

// Returns the 5 best slots by engagement-per-note ratio (averaged so
// frequently-posted-but-mediocre slots don't dominate).
export function topSlots(heatmap, n = 5) {
  return [...heatmap]
    .filter((c) => c.note_count > 0)
    .sort((a, b) => (b.engagement / b.note_count) - (a.engagement / a.note_count))
    .slice(0, n);
}

export function isHeatmapThin(heatmap, minNotes = 10) {
  const total = heatmap.reduce((sum, c) => sum + c.note_count, 0);
  return total < minNotes;
}
