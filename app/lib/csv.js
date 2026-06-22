import { stringify } from 'csv-stringify/sync';
import { DateTime } from 'luxon';

const TZ = process.env.TIMEZONE || 'Europe/Berlin';

export function notesToCsv(notes) {
  const rows = notes.map((n) => {
    const dt = DateTime.fromISO(n.scheduled_at, { zone: 'utc' }).setZone(TZ);
    return {
      content: n.content,
      scheduled_at: dt.toFormat('yyyy-LL-dd HH:mm:ss'),
    };
  });
  return stringify(rows, { header: true, columns: ['content', 'scheduled_at'] });
}
