import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { runAgent, readPrompt } from '../../../lib/claude';
import {
  config,
  totalNotes,
  sourceMix,
  communityMix,
  allocateBySource,
  allocateCommunitySubtypes,
} from '../../../lib/config';

const IDENTITY_COOLDOWN_DAYS = 21;
const STORY_COOLDOWN_DAYS = 28;

function clampAndNormalize(raw) {
  const map = { article: raw.article_pct, evergreens: raw.evergreens_pct, competitors: raw.competitors_pct, community: raw.community_pct };
  const clamped = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, Math.max(10, Math.min(50, v || 0))]));
  const total = Object.values(clamped).reduce((s, v) => s + v, 0);
  const normalized = Object.fromEntries(Object.entries(clamped).map(([k, v]) => [k, Math.round((v / total) * 100)]));
  const sum = Object.values(normalized).reduce((s, v) => s + v, 0);
  if (sum !== 100) normalized.article += (100 - sum);
  return normalized;
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();

  try {
    const {
      past_patterns_md,
      audience_md,
      competitor_signals_md,
      article_angles_md,
      older_articles_md,
      prior_retro_md,
      recommended_mix,
    } = req.body || {};

    // Bulletproof mix: config sourceMix is the single source of truth. learn's
    // recommended_mix only overrides when MIX_ADAPTIVE is explicitly on.
    const MIX_ADAPTIVE = process.env.MIX_ADAPTIVE === 'true';
    const baseMix = (MIX_ADAPTIVE && recommended_mix) ? clampAndNormalize(recommended_mix) : sourceMix;
    const allocation = allocateBySource(totalNotes(), baseMix);
    const community_sub = allocateCommunitySubtypes(allocation.community || 0, communityMix);

    const aboutMe = readPrompt('about-me.md');
    const identityBuckets = readPrompt('identity-buckets.md');

    const identityCutoff = new Date(Date.now() - IDENTITY_COOLDOWN_DAYS * 86400000).toISOString();
    const storyCutoff = new Date(Date.now() - STORY_COOLDOWN_DAYS * 86400000).toISOString();

    const [{ data: idRows }, { data: storyRows }] = await Promise.all([
      supabase
        .from('community_state')
        .select('bucket_name')
        .eq('bucket_kind', 'identity')
        .gte('used_at', identityCutoff),
      supabase
        .from('community_state')
        .select('bucket_name')
        .eq('bucket_kind', 'story')
        .gte('used_at', storyCutoff),
    ]);

    const recent_buckets_used = {
      identity: [...new Set((idRows || []).map((r) => r.bucket_name))],
      story: [...new Set((storyRows || []).map((r) => r.bucket_name))],
    };

    const { data: approvedBuckets } = await supabase
      .from('proposed_buckets')
      .select('kind, name, description')
      .eq('status', 'approved');

    const approvedIdentity = (approvedBuckets || []).filter((b) => b.kind === 'identity_bucket');
    const approvedFormats = (approvedBuckets || []).filter((b) => b.kind === 'note_format');

    const userInputParts = [
      `TOTAL_NOTES: ${totalNotes()}`,
      `DAYS: ${config.daysPerBatch}`,
      `source_allocation: ${JSON.stringify(allocation)}`,
      `community_sub_allocation: ${JSON.stringify(community_sub)}`,
      `recent_buckets_used: ${JSON.stringify(recent_buckets_used)}`,
      '',
      '## prior_retro_md (carry forward the hypotheses below)',
      prior_retro_md || '(no prior retro)',
      '',
      '## past_patterns_md',
      past_patterns_md || '(none)',
      '',
      '## audience_md',
      audience_md || '(none)',
      '',
      '## competitor_signals_md',
      competitor_signals_md || '(none)',
      '',
      '## article_angles_md (this week)',
      article_angles_md || '(none)',
      '',
      '## older_articles_md (evergreen pool)',
      older_articles_md || '(no evergreen pool yet — this is the first or second article)',
      '',
      '## identity_buckets_md',
      identityBuckets,
      '',
      '## about_me_md',
      aboutMe,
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
      systemPromptPath: 'system/brief.md',
      userInput,
      maxTokens: 8000,
    });

    return res.status(200).json({
      brief_md: text,
      allocation,
      community_sub,
      recent_buckets_used,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || String(err) });
  }
}
