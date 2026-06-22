export const config = {
  notesPerDay: Number(process.env.NOTES_PER_DAY || 5),
  daysPerBatch: Number(process.env.DAYS_PER_BATCH || 7),
  timezone: process.env.TIMEZONE || 'Europe/Berlin',
  articleDayOfWeek: Number(process.env.ARTICLE_DAY_OF_WEEK || 4),
  operatorHandle: process.env.OPERATOR_HANDLE || 'your-handle',
  operatorPubId: process.env.OPERATOR_PUB_ID || '',
  driveArticleFolder: process.env.GOOGLE_DRIVE_ARTICLE_FOLDER || 'Newsletter/Published',
  rssUrl: process.env.SUBSTACK_RSS_URL || 'https://your-substack.substack.com/feed',
};

// Source allocation policy. Percentages should sum to 100 (the brief enforces).
// 2026-06-17: community 20→10, article 30→40. The community share carries the
// bio/about-me story notes, which over-produced repetitive notes at 20%. This
// config is the SINGLE SOURCE OF TRUTH for the mix — learn's recommended_mix
// can only shift it when MIX_ADAPTIVE is explicitly enabled (see brief.js /
// run-pipeline.js), so the mix can never drift on its own.
export const sourceMix = {
  article: Number(process.env.MIX_ARTICLE_PCT || 40),
  evergreens: Number(process.env.MIX_EVERGREENS_PCT || 30),
  competitors: Number(process.env.MIX_COMPETITORS_PCT || 20),
  community: Number(process.env.MIX_COMMUNITY_PCT || 10),
};

// Within the community share, the 4 subtypes split as weighted integers.
// 2026-06-17: story weight 3→1. Story notes pull bio moments from
// about-me.md; at weight 3 they repeated (only ~11 buckets exist). This
// cuts bio-derived notes to ~1/week.
export const communityMix = {
  identity: Number(process.env.MIX_COMMUNITY_IDENTITY || 1),
  story: Number(process.env.MIX_COMMUNITY_STORY || 1),
  reply: Number(process.env.MIX_COMMUNITY_REPLY || 2),
  wildcard: Number(process.env.MIX_COMMUNITY_WILDCARD || 1),
};

export const totalNotes = () => config.notesPerDay * config.daysPerBatch;

// Per-agent model selection. Default is Sonnet (set in runAgent). These three
// analysis agents run on Haiku — they're low-reasoning (ranking, extraction,
// rule-driven slot mapping) and their output is filtered through the Sonnet
// brief+write steps downstream, so a small quality drop can't corrupt the
// final notes. analyze-article (the week's angle backbone) and
// analyze-competitors (hook-template abstraction + structured proposals,
// biggest input) deliberately stay on Sonnet. Keyed by systemPromptPath, which
// both call paths (app + scripts/run-pipeline.js) already pass.
export const haikuAgents = new Set([
  'system/analyze-past.md',
  'system/analyze-audience.md',
  'system/analyze-older-articles.md',
]);

const HAIKU_MODEL = 'claude-haiku-4-5';
const SONNET_MODEL = 'claude-sonnet-4-6';

export function modelForAgent(systemPromptPath) {
  return haikuAgents.has(systemPromptPath) ? HAIKU_MODEL : SONNET_MODEL;
}

// Compute integer note counts per source from the percentages. Largest
// remainder method so the counts sum to total exactly.
export function allocateBySource(total, mix = sourceMix) {
  const entries = Object.entries(mix);
  const raw = entries.map(([k, pct]) => [k, (pct / 100) * total]);
  const floors = raw.map(([k, v]) => [k, Math.floor(v), v - Math.floor(v)]);
  const allocated = Object.fromEntries(floors.map(([k, f]) => [k, f]));
  let remaining = total - floors.reduce((s, [, f]) => s + f, 0);
  const byRemainder = [...floors].sort((a, b) => b[2] - a[2]);
  for (const [k] of byRemainder) {
    if (remaining <= 0) break;
    allocated[k] += 1;
    remaining -= 1;
  }
  return allocated;
}

// Distribute a community-share total across the 4 subtype weights using the
// same largest-remainder method. communityMix values are integer weights, not
// percentages — preserves the meaningful 1/3/2/1 split for the default total
// of 7. For other totals, scales proportionally.
export function allocateCommunitySubtypes(communityTotal, mix = communityMix) {
  if (!communityTotal) return { identity: 0, story: 0, reply: 0, wildcard: 0 };
  const weightSum = Object.values(mix).reduce((s, v) => s + v, 0);
  if (!weightSum) return { identity: 0, story: 0, reply: 0, wildcard: 0 };
  const entries = Object.entries(mix);
  const raw = entries.map(([k, w]) => [k, (w / weightSum) * communityTotal]);
  const floors = raw.map(([k, v]) => [k, Math.floor(v), v - Math.floor(v)]);
  const allocated = Object.fromEntries(floors.map(([k, f]) => [k, f]));
  let remaining = communityTotal - floors.reduce((s, [, f]) => s + f, 0);
  const byRemainder = [...floors].sort((a, b) => b[2] - a[2]);
  for (const [k] of byRemainder) {
    if (remaining <= 0) break;
    allocated[k] += 1;
    remaining -= 1;
  }
  return allocated;
}
