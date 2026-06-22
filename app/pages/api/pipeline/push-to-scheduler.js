import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { notesToCsv } from '../../../lib/csv';
import { DateTime } from 'luxon';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const run_id = req.body?.run_id;
  if (!run_id) return res.status(400).json({ error: 'run_id is required' });

  const schedulerUrl = process.env.SCHEDULER_URL;
  const schedulerKey = process.env.SCHEDULER_API_KEY;
  if (!schedulerUrl || !schedulerKey) {
    return res.status(500).json({ error: 'SCHEDULER_URL or SCHEDULER_API_KEY not configured' });
  }

  const { data: run, error: runErr } = await supabase.from('runs').select('*').eq('id', run_id).maybeSingle();
  if (runErr) return res.status(500).json({ error: runErr.message });
  if (!run) return res.status(404).json({ error: 'run not found' });
  if (!run.notes_jsonb?.length) return res.status(400).json({ error: 'run has no notes' });

  const notes = run.notes_jsonb
    .map((n) => {
      const raw = n.scheduled_at_utc || n.scheduled_at;
      const parsed = DateTime.fromISO(raw);
      if (!raw || !parsed.isValid) return null;
      return { content: n.content, scheduled_at: parsed.toISO() };
    })
    .filter(Boolean);

  if (!notes.length) {
    return res.status(500).json({ error: 'no notes had a parseable scheduled_at' });
  }

  const csv = notesToCsv(notes);

  // Step A: import into scheduler
  let importRes;
  let importJson = {};
  try {
    importRes = await fetch(`${schedulerUrl.replace(/\/$/, '')}/api/notes/import`, {
      method: 'POST',
      headers: { 'content-type': 'text/csv', 'x-api-key': schedulerKey },
      body: csv,
    });
    importJson = await importRes.json().catch(() => ({}));
  } catch (err) {
    return res.status(502).json({ step: 'import', error: `Network error reaching scheduler: ${err.message}` });
  }

  if (!importRes.ok) {
    return res.status(importRes.status).json({
      step: 'import',
      status: importRes.status,
      error: importJson.error || `Scheduler import returned ${importRes.status}`,
    });
  }

  // Step B: trigger Substack push
  let pushRes;
  let pushJson = {};
  try {
    pushRes = await fetch(`${schedulerUrl.replace(/\/$/, '')}/api/push-to-substack`, {
      method: 'POST',
      headers: { 'x-api-key': schedulerKey },
    });
    pushJson = await pushRes.json().catch(() => ({}));
  } catch (err) {
    return res.status(502).json({ step: 'push', imported: importJson, error: `Network error: ${err.message}` });
  }

  if (!pushRes.ok) {
    return res.status(pushRes.status).json({
      step: 'push',
      status: pushRes.status,
      imported: importJson,
      error: pushJson.error || `Scheduler push returned ${pushRes.status}`,
    });
  }

  const failed = Array.isArray(pushJson.failed) ? pushJson.failed : [];
  if (pushJson.aborted || failed.length > 0) {
    const firstFailure = failed[0] || {};
    const status = firstFailure.status || (String(pushJson.aborted || '').includes('403') ? 403 : 502);
    return res.status(status).json({
      step: 'push',
      status,
      imported: importJson,
      pushed: pushJson,
      error: pushJson.aborted || firstFailure.error || `${failed.length} scheduler push item(s) failed`,
    });
  }

  const { error: updateErr } = await supabase
    .from('runs')
    .update({ status: 'pushed', pushed_at: new Date().toISOString(), csv_blob: csv })
    .eq('id', run_id);
  if (updateErr) return res.status(500).json({ error: updateErr.message });

  return res.status(200).json({
    ok: true,
    imported: importJson,
    pushed: pushJson,
  });
}
