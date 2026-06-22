import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const { id, action } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id required' });
  if (action !== 'approve' && action !== 'dismiss') return res.status(400).json({ error: 'action must be approve or dismiss' });

  try {
    const { data, error } = await supabase
      .from('proposed_buckets')
      .update({ status: action === 'approve' ? 'approved' : 'dismissed', reviewed_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'proposal not found' });
    return res.status(200).json({ proposal: data });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
