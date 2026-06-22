import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { resolveProfileHandle } from '../../../lib/substack-client';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('competitors')
      .select('*, competitor_notes(id, content, fetched_at, published_at)')
      .order('tier', { ascending: true })
      .order('display_name', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });

    const enriched = (data || []).map((c) => {
      const notes = c.competitor_notes || [];
      const lastFetched = notes.reduce((latest, n) => {
        const t = n.fetched_at ? new Date(n.fetched_at).getTime() : 0;
        return t > latest ? t : latest;
      }, 0);
      const mostRecent = notes
        .filter((n) => n.published_at)
        .sort((a, b) => new Date(b.published_at) - new Date(a.published_at))[0];
      const sample = mostRecent?.content?.split(/\n/)[0]?.slice(0, 60) || '';
      const { competitor_notes, ...rest } = c;
      return {
        ...rest,
        notes_fetched: notes.length,
        last_fetched_at: lastFetched ? new Date(lastFetched).toISOString() : null,
        sample,
      };
    });
    return res.status(200).json({ competitors: enriched });
  }

  if (req.method === 'POST') {
    const { display_name, handle, tier = 3, source = 'approved' } = req.body || {};
    if (!display_name) return res.status(400).json({ error: 'display_name required' });

    let resolved = handle ? { handle } : null;
    if (!resolved) {
      try { resolved = await resolveProfileHandle(display_name); } catch (_) {}
    }

    const { data, error } = await supabase
      .from('competitors')
      .insert({
        display_name,
        handle: resolved?.handle || null,
        publication_url: resolved?.publicationUrl || null,
        tier,
        source,
        resolved_at: resolved?.handle ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ competitor: data });
  }

  if (req.method === 'PATCH') {
    const { id, ...updates } = req.body || {};
    if (!id) return res.status(400).json({ error: 'id required' });
    const { data, error } = await supabase.from('competitors').update(updates).eq('id', id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ competitor: data });
  }

  if (req.method === 'DELETE') {
    const id = req.query.id;
    if (!id) return res.status(400).json({ error: 'id required' });
    const { error } = await supabase.from('competitors').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).end();
}
