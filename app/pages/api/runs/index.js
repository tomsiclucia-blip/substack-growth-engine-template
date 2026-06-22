import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'GET') {
    const id = req.query.id;
    if (id) {
      const { data, error } = await supabase.from('runs').select('*').eq('id', id).maybeSingle();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ run: data });
    }
    const { data, error } = await supabase
      .from('runs')
      .select('id, triggered_at, trigger_type, status, brief_md, approved_at, pushed_at, error')
      .order('triggered_at', { ascending: false })
      .limit(20);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ runs: data });
  }

  if (req.method === 'PATCH') {
    const { id, ...updates } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id required' });
    const allowed = ['status', 'brief_md', 'notes_jsonb', 'approved_at', 'pushed_at', 'batch_start_date'];
    const sanitized = Object.fromEntries(Object.entries(updates).filter(([k]) => allowed.includes(k)));
    const { data, error } = await supabase.from('runs').update(sanitized).eq('id', id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ run: data });
  }

  if (req.method === 'DELETE') {
    const id = req.query.id;
    if (!id) return res.status(400).json({ error: 'id required' });
    const { error } = await supabase.from('runs').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).end();
}
