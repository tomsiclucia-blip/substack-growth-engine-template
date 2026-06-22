import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent } from '../../../lib/claude';

const AXES = ['likes', 'restacks', 'replies'];

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function sum(values) {
  return values.reduce((s, v) => s + v, 0);
}

function avg(values) {
  return values.length ? Math.round((sum(values) / values.length) * 10) / 10 : 0;
}

function topOnAxis(notes, axis) {
  const sorted = [...notes].sort((a, b) => (b[axis] || 0) - (a[axis] || 0));
  const t = sorted[0];
  if (!t) return null;
  return {
    axis,
    value: t[axis] || 0,
    first_line: (t.content || '').split(/\n/)[0].slice(0, 100),
    subtype: t.subtype || null,
    bucket: t.bucket || null,
    format: t.format || null,
    scheduled_at: t.scheduled_at || null,
  };
}

function statsForGroup(notes) {
  if (!notes.length) return { count: 0 };
  const stats = { count: notes.length };
  for (const axis of AXES) {
    const values = notes.map((n) => n[axis] || 0);
    stats[`${axis}_total`] = sum(values);
    stats[`${axis}_median`] = median(values);
    stats[`${axis}_avg`] = avg(values);
    stats[`${axis}_max`] = Math.max(...values);
  }
  return stats;
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const { run_id } = req.body || {};
    if (!run_id) return res.status(400).json({ error: 'run_id is required' });

    const { data: run } = await supabase.from('runs').select('*').eq('id', run_id).maybeSingle();
    if (!run) return res.status(404).json({ error: 'run not found' });
    if (!run.notes_jsonb?.length) return res.status(400).json({ error: 'run has no notes_jsonb' });

    // Edit-learning: pair each published note with Claude's original draft by
    // index (the dashboard edits in place — never reorders/adds/deletes — so
    // index alignment holds) and keep only the ones whose CONTENT changed.
    // Date shifts rewrite scheduled_at on every note, so diff on content only.
    const originals = run.notes_jsonb_original || [];
    const edited_notes = run.notes_jsonb
      .map((edited, i) => {
        const original = originals[i];
        if (!original || normContent(original.content) === normContent(edited.content)) return null;
        return {
          subtype: edited.subtype || edited.source || null,
          original: original.content,
          edited: edited.content,
        };
      })
      .filter(Boolean);

    // Prior rolling voice-corrections doc, from the most recent OTHER run that
    // has one. This is what the new run accumulates onto.
    const { data: priorCorr } = await supabase
      .from('runs')
      .select('voice_corrections_md')
      .neq('id', run_id)
      .not('voice_corrections_md', 'is', null)
      .order('triggered_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const prior_voice_corrections_md = priorCorr?.voice_corrections_md || null;

    const { data: actualNotes } = await supabase
      .from('my_notes')
      .select('content, likes, restacks, replies, published_at')
      .gte('published_at', run.triggered_at)
      .order('published_at', { ascending: true });

    const matched = run.notes_jsonb.map((planned) => {
      const found = (actualNotes || []).find((a) => similarText(a.content, planned.content));
      return {
        content: planned.content,
        format: planned.format,
        angle: planned.angle,
        source: planned.source || null,
        subtype: planned.subtype || planned.source || null,
        bucket: planned.bucket || null,
        scheduled_at: planned.scheduled_at,
        likes: found?.likes || 0,
        restacks: found?.restacks || 0,
        replies: found?.replies || 0,
      };
    });

    // Per-axis overall stats + winners.
    const overall = statsForGroup(matched);
    const winners_by_axis = AXES.reduce((acc, axis) => {
      acc[axis] = topOnAxis(matched, axis);
      return acc;
    }, {});

    // Per-subtype breakdown — so identity/story/etc. don't get penalized for
    // weakness on an axis they don't optimize for.
    const subtypeKeys = [...new Set(matched.map((n) => n.subtype).filter(Boolean))];
    const by_subtype = subtypeKeys.reduce((acc, st) => {
      const notes = matched.filter((n) => n.subtype === st);
      acc[st] = {
        ...statsForGroup(notes),
        winner_on_likes: topOnAxis(notes, 'likes'),
        winner_on_restacks: topOnAxis(notes, 'restacks'),
        winner_on_replies: topOnAxis(notes, 'replies'),
      };
      return acc;
    }, {});

    const stats = {
      total_matched: matched.length,
      overall,
      winners_by_axis,
      by_subtype,
    };

    const userInput = [
      `## brief_md\n${run.brief_md || '(missing)'}`,
      '',
      '## notes_with_actuals',
      JSON.stringify(matched, null, 2),
      '',
      '## stats',
      JSON.stringify(stats, null, 2),
      '',
      '## edited_notes (Claude original vs the writer\'s published version - only notes that changed)',
      edited_notes.length ? JSON.stringify(edited_notes, null, 2) : '(none - every note was published unchanged this week)',
      '',
      '## prior_voice_corrections_md (the rolling doc to accumulate onto)',
      prior_voice_corrections_md || '(none yet — this is the first week with edit data)',
    ].join('\n');

    const { text } = await runAgent({
      systemPromptPath: 'system/learn.md',
      userInput,
      maxTokens: 4000,
    });

    const recommended_mix = extractMixJson(text);
    const edit_patterns_md = extractSection(text, 'Edit patterns this week');
    const voice_corrections_md = extractSection(text, 'Voice corrections (rolling)');
    // Strip the appended machine-parsed sections from the human-facing retro.
    const retro_md = text
      .replace(/## Edit patterns this week[\s\S]*$/, '')
      .replace(/## Voice corrections \(rolling\)[\s\S]*$/, '')
      .replace(/## Recommended mix adjustments \(JSON\)[\s\S]*$/, '')
      .trim();

    // If the agent emitted no new rolling doc, carry the prior one forward
    // unchanged so the accumulation never silently resets to null.
    const rolling = voice_corrections_md || prior_voice_corrections_md || null;

    await supabase
      .from('runs')
      .update({ retro_md, recommended_mix, edit_patterns_md, voice_corrections_md: rolling })
      .eq('id', run_id);

    return res
      .status(200)
      .json({ retro_md, recommended_mix, edit_patterns_md, voice_corrections_md: rolling, run_id, stats });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}

function similarText(a, b) {
  if (!a || !b) return false;
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);
  return norm(a) === norm(b);
}

function normContent(s) {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Pulls the body of a `## {heading}` section to end-of-text (or next `## `).
function extractSection(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`## ${escaped}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`);
  const m = text.match(re);
  return m ? m[1].trim() || null : null;
}

function extractMixJson(text) {
  const m = text.match(/```(?:json)?\n?(\{[\s\S]*?"community_pct"[\s\S]*?\})\n?```/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (_) { return null; }
}
