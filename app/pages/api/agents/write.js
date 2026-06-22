import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent, readPrompt } from '../../../lib/claude';
import { config, totalNotes } from '../../../lib/config';
import { tomorrowInTz } from '../../../lib/dates';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const {
      brief_md,
      posting_times_json,
      article_angles_md,
      competitor_signals_md,
      older_articles_md,
      past_patterns_md,
      community_sub,
      batch_start_date,
      voice_corrections_md,
    } = req.body || {};

    if (!brief_md) return res.status(400).json({ error: 'brief_md is required' });
    if (!posting_times_json) return res.status(400).json({ error: 'posting_times_json is required' });

    const startDate = batch_start_date || tomorrowInTz();

    const noteWriting = readPrompt('note-writing.md');
    const aboutMe = readPrompt('about-me.md');
    const identityBuckets = readPrompt('identity-buckets.md');

    const { data: approvedBuckets } = await supabase
      .from('proposed_buckets')
      .select('kind, name, description')
      .eq('status', 'approved');

    const approvedIdentity = (approvedBuckets || []).filter((b) => b.kind === 'identity_bucket');
    const approvedFormats = (approvedBuckets || []).filter((b) => b.kind === 'note_format');

    const userInputParts = [
      `TOTAL_NOTES: ${totalNotes()}`,
      `NOTES_PER_DAY: ${config.notesPerDay}`,
      `DAYS: ${config.daysPerBatch}`,
      `BATCH_START_DATE: ${startDate}`,
      `TIMEZONE: ${config.timezone}`,
      `community_sub_allocation: ${JSON.stringify(community_sub || {})}`,
      '',
      '## note-writing.md (master prompt — obey)',
      noteWriting,
      '',
      '## voice_corrections_md (the writer\'s recurring edits - PRE-APPLY these, do not make them fix it again)',
      voice_corrections_md || '(none yet)',
      '',
      '## brief_md',
      brief_md,
      '',
      '## posting_times_json',
      JSON.stringify(posting_times_json, null, 2),
      '',
      '## article_angles_md (this week)',
      article_angles_md || '(none)',
      '',
      '## older_articles_md (evergreen pool)',
      older_articles_md || '(none)',
      '',
      '## competitor_signals_md',
      competitor_signals_md || '(none)',
      '',
      '## past_patterns_md',
      past_patterns_md || '(none)',
      '',
      '## about_me_md',
      aboutMe,
      '',
      '## identity_buckets_md',
      identityBuckets,
    ];

    if (approvedIdentity.length) {
      userInputParts.push('', '## Approved additional identity buckets (from competitor analysis)');
      userInputParts.push(approvedIdentity.map((b) => `- **${b.name}**: ${b.description}`).join('\n'));
    }
    if (approvedFormats.length) {
      userInputParts.push('', '## Approved additional note formats (from competitor analysis)');
      userInputParts.push(approvedFormats.map((b) => `- **${b.name}**: ${b.description}`).join('\n'));
    }

    const userInput = userInputParts.join('\n');

    const { text } = await runAgent({
      systemPromptPath: 'system/write.md',
      userInput,
      maxTokens: 16000,
    });

    const parsed = extractJson(text);
    if (!parsed?.notes?.length) {
      return res.status(500).json({ error: 'write agent did not return notes JSON', raw: text.slice(0, 500) });
    }
    if (parsed.notes.length !== totalNotes()) {
      console.warn(`write agent returned ${parsed.notes.length}, expected ${totalNotes()}`);
    }

    return res.status(200).json({ notes: parsed.notes });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\n?([\s\S]*?)\n?```/);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch (_) {} }
  const braces = text.match(/(\{[\s\S]*\})/);
  if (braces) { try { return JSON.parse(braces[1]); } catch (_) {} }
  try { return JSON.parse(text); } catch (_) {}
  return null;
}
