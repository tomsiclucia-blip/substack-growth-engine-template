import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  const { run_id } = req.body || {};
  if (!run_id) return res.status(400).json({ error: 'run_id required' });

  try {
    const { data: run } = await supabase
      .from('runs')
      .select('competitor_signals_md')
      .eq('id', run_id)
      .maybeSingle();

    if (!run) return res.status(404).json({ error: 'run not found' });
    if (!run.competitor_signals_md) return res.status(200).json({ proposals: [], extracted: 0 });

    const proposals = extractProposals(run.competitor_signals_md);
    if (!proposals.length) return res.status(200).json({ proposals: [], extracted: 0 });

    // Idempotent: skip proposals already recorded for this run
    const { data: existing } = await supabase
      .from('proposed_buckets')
      .select('name')
      .eq('run_id', run_id);

    const existingNames = new Set((existing || []).map((r) => r.name));
    const fresh = proposals.filter((p) => !existingNames.has(p.name));

    if (fresh.length) {
      const rows = fresh.map((p) => ({ run_id, kind: p.kind, name: p.name, description: p.description, evidence: p.evidence }));
      await supabase.from('proposed_buckets').insert(rows);
    }

    const { data: all } = await supabase
      .from('proposed_buckets')
      .select('*')
      .eq('run_id', run_id)
      .order('created_at', { ascending: true });

    return res.status(200).json({ proposals: all || [], extracted: fresh.length });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}

function extractProposals(text) {
  const m = text.match(/```(?:json)?\n?(\{[\s\S]*?"proposals"[\s\S]*?\})\n?```/);
  if (!m) return [];
  try {
    const parsed = JSON.parse(m[1]);
    if (!Array.isArray(parsed?.proposals)) return [];
    return parsed.proposals.filter(
      (p) => p && typeof p.kind === 'string' && typeof p.name === 'string' && typeof p.description === 'string' && typeof p.evidence === 'string'
    );
  } catch (_) {
    return [];
  }
}
