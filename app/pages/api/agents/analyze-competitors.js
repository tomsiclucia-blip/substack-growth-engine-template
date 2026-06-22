import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent } from '../../../lib/claude';
import { getProfileNotes } from '../../../lib/substack-client';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const { data: competitors } = await supabase
      .from('competitors')
      .select('id, display_name, handle, tier, active')
      .eq('active', true);

    if (!competitors?.length) {
      return res.status(200).json({ competitor_signals_md: 'No active competitors in DB. Add some via the dashboard.', sample_size: 0 });
    }

    let totalFetched = 0;
    for (const comp of competitors) {
      if (!comp.handle) continue;
      try {
        const notes = await getProfileNotes(comp.handle, { limit: 15 });
        if (!notes.length) continue;
        const rows = notes.map((n) => ({ ...n, competitor_id: comp.id }));
        await supabase.from('competitor_notes').upsert(rows, { onConflict: 'substack_note_id' });
        totalFetched += rows.length;
      } catch (err) {
        console.warn(`fetch failed for ${comp.handle}:`, err.message);
      }
    }

    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const { data: notesForAgent } = await supabase
      .from('competitor_notes')
      .select('content, likes, restacks, replies, published_at, competitors!inner(display_name, tier)')
      .gte('published_at', fourteenDaysAgo)
      .order('likes', { ascending: false })
      .limit(100);

    const currentIdentityBuckets = [
      'women-in-ai', 'non-technical-pros', 'career-changers', 'solo-creators-with-day-jobs',
      'european-builders', 'consultants-who-actually-ship', 'learn-by-breaking', 'write-about-ai-without-coding',
    ];
    const currentNoteFormats = [
      'Imperative Command', 'Bold Claim + Reality Check', 'Definitional Framework',
      'The Confession', 'Quick Tip', 'Ultra-Short Truth', 'Data Truth',
    ];

    const userInput = JSON.stringify({
      notes: (notesForAgent || []).map((n) => ({
        competitor_name: n.competitors.display_name,
        tier: n.competitors.tier,
        content: n.content,
        likes: n.likes,
        restacks: n.restacks,
        replies: n.replies,
        published_at: n.published_at,
      })),
      current_identity_buckets: currentIdentityBuckets,
      current_note_formats: currentNoteFormats,
    }, null, 2);

    const { text } = await runAgent({
      systemPromptPath: 'system/analyze-competitors.md',
      userInput,
      maxTokens: 4000,
    });

    return res.status(200).json({ competitor_signals_md: text, sample_size: notesForAgent?.length || 0, fetched_this_run: totalFetched });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
