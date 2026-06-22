import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent } from '../../../lib/claude';
import { config, totalNotes } from '../../../lib/config';
import { buildHeatmap, topSlots, isHeatmapThin } from '../../../lib/heatmap';
import { promptVersion } from '../../../lib/prompt-version';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const currentVersion = promptVersion(['prompts/system/analyze-audience.md', 'lib/heatmap.js']);

    const { data: cached } = await supabase
      .from('insights')
      .select('data, computed_at')
      .eq('kind', 'posting_times')
      .order('computed_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const ageMs = cached?.computed_at ? Date.now() - new Date(cached.computed_at).getTime() : Infinity;
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
    if (cached?.data && ageMs < SEVEN_DAYS && !req.query.refresh && cached.data.prompt_version === currentVersion) {
      return res.status(200).json({ audience_md: cached.data.rationale_md, posting_times_json: cached.data, cached: true });
    }

    const { data: notes } = await supabase
      .from('my_notes')
      .select('published_at, likes, restacks, replies')
      .order('published_at', { ascending: false })
      .limit(200);

    const heatmap = buildHeatmap(notes || []);
    const thin = isHeatmapThin(heatmap);
    const best = topSlots(heatmap, 7);

    const userInput = JSON.stringify({
      engagement_heatmap: heatmap,
      top_slots_by_engagement_per_note: best,
      heatmap_thin: thin,
      sample_size: notes?.length || 0,
      NOTES_PER_DAY: config.notesPerDay,
      DAYS_PER_BATCH: config.daysPerBatch,
      TOTAL_NOTES: totalNotes(),
    }, null, 2);

    const { text } = await runAgent({
      systemPromptPath: 'system/analyze-audience.md',
      userInput,
    });

    const parsed = extractJson(text);
    if (!parsed) return res.status(500).json({ error: 'audience agent returned non-JSON', raw: text });

    await supabase.from('insights').insert({ kind: 'posting_times', data: { ...parsed, prompt_version: currentVersion } });

    return res.status(200).json({ audience_md: parsed.rationale_md, posting_times_json: parsed, cached: false });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}

function extractJson(text) {
  const m = text.match(/```json\n?([\s\S]*?)\n?```/);
  const candidate = m ? m[1] : text;
  try {
    return JSON.parse(candidate);
  } catch (_) {
    return null;
  }
}
