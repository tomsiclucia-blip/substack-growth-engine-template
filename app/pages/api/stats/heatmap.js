import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { buildHeatmap } from '../../../lib/heatmap';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') return res.status(405).end();

  const { data: notes, error } = await supabase
    .from('my_notes')
    .select('published_at, likes, restacks, replies')
    .order('published_at', { ascending: false })
    .limit(500);

  if (error) return res.status(500).json({ error: error.message });

  const heatmap = buildHeatmap(notes || []);
  return res.status(200).json({ heatmap, sample_size: notes?.length || 0 });
}
