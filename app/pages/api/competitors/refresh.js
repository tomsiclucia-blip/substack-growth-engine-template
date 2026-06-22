import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { getProfileWithMeta } from '../../../lib/substack-client';

// Free refresh: hits Substack via the library, upserts competitor_notes.
// No Claude calls. Use this to verify handles before triggering a full pipeline run.
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const { data: competitors, error: fetchErr } = await supabase
    .from('competitors')
    .select('id, display_name, handle, active')
    .eq('active', true);
  if (fetchErr) return res.status(500).json({ error: fetchErr.message });

  const results = [];
  for (const comp of competitors || []) {
    const result = {
      id: comp.id,
      name: comp.display_name,
      handle: comp.handle,
      count: 0,
      error: null,
      resolved_url: null,
      resolved_handle: null,
      resolved_id: null,
    };
    if (!comp.handle) {
      result.error = 'no handle';
      results.push(result);
      continue;
    }
    try {
      const { meta, notes, resolveError } = await getProfileWithMeta(comp.handle, { limit: 15 });
      if (meta) {
        result.resolved_url = meta.url || null;
        result.resolved_handle = meta.handle || meta.slug || null;
        result.resolved_id = meta.id ?? null;
      }
      if (!notes.length) {
        if (!meta) {
          result.error = resolveError
            ? `profile did not resolve — library said: ${resolveError}`
            : 'profile did not resolve';
        } else {
          result.error = `profile resolved (${meta.url || meta.handle || meta.id}) but notes iterator returned 0`;
        }
      } else {
        const rows = notes.map((n) => ({ ...n, competitor_id: comp.id }));
        const { error: upsertErr } = await supabase
          .from('competitor_notes')
          .upsert(rows, { onConflict: 'substack_note_id' });
        if (upsertErr) {
          result.error = `db: ${upsertErr.message}`;
        } else {
          result.count = rows.length;
        }
      }
    } catch (err) {
      result.error = err.message;
    }
    results.push(result);
  }

  const total = results.reduce((sum, r) => sum + r.count, 0);
  const failed = results.filter((r) => r.error).length;

  return res.status(200).json({
    total_notes_fetched: total,
    competitors_checked: results.length,
    competitors_failed: failed,
    per_competitor: results,
  });
}
