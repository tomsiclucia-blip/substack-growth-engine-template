import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { notesToCsv } from '../../../lib/csv';
import { DateTime } from 'luxon';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).end();

  const run_id = req.query.run_id || req.body?.run_id;
  if (!run_id) return res.status(400).json({ error: 'run_id is required' });

  const { data: run } = await supabase.from('runs').select('*').eq('id', run_id).maybeSingle();
  if (!run) return res.status(404).json({ error: 'run not found' });
  if (!run.notes_jsonb?.length) return res.status(400).json({ error: 'run has no notes' });

  const invalid = [];
  const notes = run.notes_jsonb.map((n, i) => {
    const raw = n.scheduled_at_utc || n.scheduled_at;
    const parsed = DateTime.fromISO(raw);
    if (!raw || !parsed.isValid) {
      invalid.push({ index: i, raw });
    }
    return {
      content: n.content,
      scheduled_at: parsed.isValid ? parsed.toISO() : raw,
    };
  });

  if (invalid.length) {
    console.error('export-csv: invalid scheduled_at values', invalid);
    return res.status(500).json({
      error: `${invalid.length} note(s) have an unparseable scheduled_at. Fix in the dashboard and try again.`,
      invalid,
    });
  }

  const csv = notesToCsv(notes);

  if (req.method === 'POST') {
    await supabase
      .from('runs')
      .update({ csv_blob: csv, approved_at: new Date().toISOString(), status: 'approved' })
      .eq('id', run_id);
  }

  res.setHeader('content-type', 'text/csv');
  res.setHeader('content-disposition', `attachment; filename="run-${run_id}.csv"`);
  return res.status(200).send(csv);
}
