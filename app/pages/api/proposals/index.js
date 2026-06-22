import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') return res.status(405).end();

  const { run_id } = req.query;
  if (!run_id) return res.status(400).json({ error: 'run_id required' });

  try {
    const { data, error } = await supabase
      .from('proposed_buckets')
      .select('*')
      .eq('run_id', run_id)
      .order('created_at', { ascending: true });

    if (error) throw error;
    return res.status(200).json({ proposals: data || [] });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
