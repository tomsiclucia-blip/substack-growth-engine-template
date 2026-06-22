#!/usr/bin/env node
/**
 * run-pipeline.js
 *
 * Standalone pipeline runner for GitHub Actions (and local use).
 * No HTTP, no Vercel, no 60s timeout. Writes to the same Supabase DB
 * the dashboard reads from.
 *
 * Usage:
 *   node scripts/run-pipeline.js               # real run
 *   node scripts/run-pipeline.js --dry-run     # stubs Claude calls (free)
 *
 * Env vars: from process.env. Load a .env file first if running locally:
 *   node --env-file=app/.env.local scripts/run-pipeline.js        (Node 20.6+)
 *   node -r dotenv/config scripts/run-pipeline.js dotenv_config_path=app/.env.local
 *
 * Note: this file lives in scripts/ which has its own package.json with
 * "type": "module" so ESM imports work. The script imports lib/* modules
 * lazily (dynamic import) to avoid the process.cwd() issue in claude.js.
 * Anthropic SDK is called directly here — no dependency on app/lib/claude.js.
 */

import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import { DateTime } from 'luxon';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(__dirname, '..', 'app');
const PROMPTS_DIR = path.join(APP_DIR, 'prompts');

// ---------------------------------------------------------------------------
// Core shims (inline — avoids process.cwd() issues in app/lib/claude.js)
// ---------------------------------------------------------------------------

const supabase = createClient(
  process.env.SUPABASE_URL || (() => { throw new Error('SUPABASE_URL not set'); })(),
  process.env.SUPABASE_SECRET_KEY || (() => { throw new Error('SUPABASE_SECRET_KEY not set'); })(),
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function readPrompt(relativePath) {
  return fs.readFileSync(path.join(PROMPTS_DIR, relativePath), 'utf8');
}

// FAKE_CLAUDE mode: exercises every real call (Drive, Substack, Supabase,
// brief->write wiring, JSON parsing) but returns canned agent text instead of
// paying for the Claude API. Set FAKE_CLAUDE=1. Used for free integration tests.
const FAKE_CLAUDE = process.env.FAKE_CLAUDE === '1';

function fakeAgentText(systemPromptPath) {
  if (systemPromptPath.includes('analyze-audience')) {
    return '```json\n' + JSON.stringify({ rationale_md: '[FAKE] posting times rationale', slots: defaultSlots() }) + '\n```';
  }
  if (systemPromptPath.includes('write')) {
    const notes = Array.from({ length: totalNotes() }, (_, i) => {
      const day = Math.floor(i / config.notesPerDay) + 1;
      const isCommunity = i % 5 === 4; // sprinkle some community notes to exercise community_state insert
      return {
        day,
        slot_index_in_day: (i % config.notesPerDay) + 1,
        scheduled_at: DateTime.now().setZone(config.timezone).plus({ days: day }).set({ hour: 8 + (i % 5) * 3, minute: 0, second: 0 }).toISO(),
        scheduled_at_utc: DateTime.now().toUTC().plus({ days: day }).set({ hour: 6 + (i % 5) * 3, minute: 0, second: 0 }).toISO(),
        content: `[FAKE] Note ${i + 1} for integration test`,
        format: 'Quick Tip',
        angle: '[fake]',
        source: isCommunity ? 'community' : 'article',
        subtype: isCommunity ? 'identity' : 'article',
        bucket: isCommunity ? 'non-technical-pros' : null,
        word_count: 6,
      };
    });
    return '```json\n' + JSON.stringify({ notes }) + '\n```';
  }
  if (systemPromptPath.includes('learn')) {
    return '## Retro\n[FAKE] learn retro\n\n' +
      '## Edit patterns this week\n- [FAKE] Cut throat-clearing openers.\n\n' +
      '## Voice corrections (rolling)\n- [FAKE] Start cold on the claim.\n- [FAKE] No closing CTA.\n\n' +
      '## Recommended mix adjustments (JSON)\n```json\n' +
      JSON.stringify({ article_pct: 30, evergreens_pct: 30, competitors_pct: 20, community_pct: 20, reasoning: '[fake] defaults' }) + '\n```';
  }
  // all other text-only agents
  const name = systemPromptPath.replace(/^system\//, '').replace(/\.md$/, '');
  return `[FAKE] ${name} markdown output for integration test`;
}

// Per-agent model selection — MIRRORS app/lib/config.js::haikuAgents.
// These 3 low-reasoning analysis agents run on Haiku; everything else Sonnet.
// Keep this set in sync with app/lib/config.js if it changes.
const HAIKU_AGENTS = new Set([
  'system/analyze-past.md',
  'system/analyze-audience.md',
  'system/analyze-older-articles.md',
]);
function modelForAgent(systemPromptPath) {
  return HAIKU_AGENTS.has(systemPromptPath) ? 'claude-haiku-4-5' : 'claude-sonnet-4-6';
}

async function runAgent({ systemPromptPath, userInput, maxTokens = 16000 }) {
  const system = readPrompt(systemPromptPath); // still reads the real prompt file — verifies path resolution
  if (FAKE_CLAUDE) {
    return { text: fakeAgentText(systemPromptPath) };
  }
  const res = await anthropic.messages.create({
    model: modelForAgent(systemPromptPath),
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: userInput }],
  });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text };
}

// ---------------------------------------------------------------------------
// Config (mirrors app/lib/config.js)
// ---------------------------------------------------------------------------

const config = {
  notesPerDay: Number(process.env.NOTES_PER_DAY || 5),
  daysPerBatch: Number(process.env.DAYS_PER_BATCH || 7),
  timezone: process.env.TIMEZONE || 'Europe/Berlin',
  driveArticleFolder: process.env.GOOGLE_DRIVE_ARTICLE_FOLDER || 'Newsletter/Published',
  rssUrl: process.env.SUBSTACK_RSS_URL || 'https://your-substack.substack.com/feed',
};
const sourceMix = {
  article: Number(process.env.MIX_ARTICLE_PCT || 40),
  evergreens: Number(process.env.MIX_EVERGREENS_PCT || 30),
  competitors: Number(process.env.MIX_COMPETITORS_PCT || 20),
  community: Number(process.env.MIX_COMMUNITY_PCT || 10),
};
const communityMix = {
  identity: Number(process.env.MIX_COMMUNITY_IDENTITY || 1),
  story: Number(process.env.MIX_COMMUNITY_STORY || 1),
  reply: Number(process.env.MIX_COMMUNITY_REPLY || 2),
  wildcard: Number(process.env.MIX_COMMUNITY_WILDCARD || 1),
};
const totalNotes = () => config.notesPerDay * config.daysPerBatch;

function allocateBySource(total, mix) {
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

function allocateCommunitySubtypes(communityTotal, mix) {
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

function tomorrowInTz() {
  return DateTime.now().setZone(config.timezone).plus({ days: 1 }).toISODate();
}

function promptVersion(relPaths) {
  const content = relPaths
    .map((p) => { try { return fs.readFileSync(path.join(APP_DIR, p), 'utf8'); } catch { return ''; } })
    .join('');
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------------------
// Dry-run
// ---------------------------------------------------------------------------

const IS_DRY_RUN = process.argv.includes('--dry-run');

// --catch-up: this invocation is the safety-net cron that fires ~60min after
// the primary scheduled run, to cover GitHub Actions silently dropping the
// primary. It must NOT double-spend: if a non-failed run already exists for
// today (Berlin), exit before any Claude call. The primary run never passes
// this flag, so it always proceeds.
const IS_CATCH_UP = process.argv.includes('--catch-up');

if (IS_DRY_RUN) {
  console.log('[dry-run] All external calls stubbed — no tokens, no Drive, no Substack fetch.');
}

// Returns true if a non-failed run already exists for today in config.timezone.
// Gated on triggered_at (defaults to now() on insert, indexed). Used only by
// the catch-up cron so it no-ops when the primary already ran.
async function runAlreadyExistsToday() {
  const startOfDayUtc = DateTime.now().setZone(config.timezone).startOf('day').toUTC().toISO();
  const { data, error } = await supabase
    .from('runs')
    .select('id, status, triggered_at')
    .gte('triggered_at', startOfDayUtc)
    .neq('status', 'failed')
    .limit(1);
  if (error) {
    // Fail safe: if the guard query errors, do NOT proceed — a missed run is
    // recoverable (run manually), a double-spend is not.
    console.error('[catch-up] guard query failed, refusing to run to avoid double-spend:', error.message);
    process.exit(1);
  }
  return data.length > 0;
}

function defaultSlots() {
  const times = ['08:00', '12:00', '15:00', '19:00', '22:00'];
  const slots = [];
  for (let d = 0; d < 7; d++) {
    for (const t of times) {
      slots.push({ day_offset: d, local_time: t, tz: 'Europe/Berlin', reason: 'default fallback' });
    }
  }
  return slots;
}

const DRY_RUN_STUBS = {
  learn: { retro_md: '[DRY RUN] learn stub', recommended_mix: null },
  'analyze-past': { past_patterns_md: '[DRY RUN] analyze-past stub' },
  'analyze-audience': {
    audience_md: '[DRY RUN] audience stub',
    posting_times_json: { slots: defaultSlots(), rationale_md: '[DRY RUN]' },
  },
  'analyze-competitors': { competitor_signals_md: '[DRY RUN] competitors stub' },
  'analyze-article': { article_angles_md: '[DRY RUN] article angles stub' },
  'analyze-older-articles': { older_articles_md: '[DRY RUN] older articles stub' },
};

// brief and write stubs are functions so they can read config at call time
function dryBrief() {
  const alloc = allocateBySource(totalNotes(), sourceMix);
  const comm = allocateCommunitySubtypes(alloc.community || 0, communityMix);
  return { brief_md: '[DRY RUN] brief stub', allocation: alloc, community_sub: comm, recent_buckets_used: { identity: [], story: [] } };
}
function dryWrite() {
  return {
    notes: Array.from({ length: totalNotes() }, (_, i) => ({
      day: Math.floor(i / config.notesPerDay) + 1,
      slot_index_in_day: (i % config.notesPerDay) + 1,
      scheduled_at: DateTime.now().setZone(config.timezone).plus({ days: Math.floor(i / config.notesPerDay) + 1 }).set({ hour: 8, minute: 0, second: 0 }).toISO(),
      scheduled_at_utc: DateTime.now().toUTC().plus({ days: Math.floor(i / config.notesPerDay) + 1 }).set({ hour: 6, minute: 0, second: 0 }).toISO(),
      content: `[DRY RUN] Note ${i + 1}`,
      format: 'Quick Tip',
      angle: '[dry-run]',
      source: 'article',
      subtype: 'article',
      bucket: null,
      word_count: 5,
    })),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\n?([\s\S]*?)\n?```/);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch (_) {} }
  const braces = text.match(/(\{[\s\S]*\})/);
  if (braces) { try { return JSON.parse(braces[1]); } catch (_) {} }
  try { return JSON.parse(text); } catch (_) {}
  return null;
}

function extractMixJson(text) {
  const m = text.match(/```(?:json)?\n?(\{[\s\S]*?"community_pct"[\s\S]*?\})\n?```/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (_) { return null; }
}

function clampAndNormalize(raw) {
  const map = { article: raw.article_pct, evergreens: raw.evergreens_pct, competitors: raw.competitors_pct, community: raw.community_pct };
  const clamped = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, Math.max(10, Math.min(50, v || 0))]));
  const total = Object.values(clamped).reduce((s, v) => s + v, 0);
  const normalized = Object.fromEntries(Object.entries(clamped).map(([k, v]) => [k, Math.round((v / total) * 100)]));
  const sum = Object.values(normalized).reduce((s, v) => s + v, 0);
  if (sum !== 100) normalized.article += (100 - sum);
  return normalized;
}

function similarText(a, b) {
  if (!a || !b) return false;
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);
  return norm(a) === norm(b);
}

function normContent(s) {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractSection(text, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`## ${escaped}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`);
  const m = text.match(re);
  return m ? m[1].trim() || null : null;
}

// ---------------------------------------------------------------------------
// Agent runners
// ---------------------------------------------------------------------------

async function agentLearn(lastRun) {
  if (IS_DRY_RUN) {
    await supabase.from('runs').update({ retro_md: DRY_RUN_STUBS.learn.retro_md }).eq('id', lastRun.id);
    return DRY_RUN_STUBS.learn;
  }

  const { data: actualNotes } = await supabase
    .from('my_notes')
    .select('content, likes, restacks, replies, published_at')
    .gte('published_at', lastRun.triggered_at)
    .order('published_at', { ascending: true });

  const matched = (lastRun.notes_jsonb || []).map((planned) => {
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

  // Edit-learning: diff Claude's original draft against the writer's published notes by
  // index (dashboard edits in place), keep only content changes.
  const originals = lastRun.notes_jsonb_original || [];
  const edited_notes = (lastRun.notes_jsonb || [])
    .map((edited, i) => {
      const original = originals[i];
      if (!original || normContent(original.content) === normContent(edited.content)) return null;
      return { subtype: edited.subtype || edited.source || null, original: original.content, edited: edited.content };
    })
    .filter(Boolean);

  const { data: priorCorr } = await supabase
    .from('runs').select('voice_corrections_md')
    .neq('id', lastRun.id).not('voice_corrections_md', 'is', null)
    .order('triggered_at', { ascending: false }).limit(1).maybeSingle();
  const prior_voice_corrections_md = priorCorr?.voice_corrections_md || null;

  const userInput = [
    `## brief_md\n${lastRun.brief_md || '(missing)'}`, '',
    '## notes_with_actuals', JSON.stringify(matched, null, 2), '',
    '## edited_notes (Claude original vs the writer\'s published version - only notes that changed)',
    edited_notes.length ? JSON.stringify(edited_notes, null, 2) : '(none - every note was published unchanged this week)', '',
    '## prior_voice_corrections_md (the rolling doc to accumulate onto)',
    prior_voice_corrections_md || '(none yet — this is the first week with edit data)',
  ].join('\n');
  const { text } = await runAgent({ systemPromptPath: 'system/learn.md', userInput, maxTokens: 4000 });
  const recommended_mix = extractMixJson(text);
  const edit_patterns_md = extractSection(text, 'Edit patterns this week');
  const voice_corrections_md = extractSection(text, 'Voice corrections (rolling)');
  const retro_md = text
    .replace(/## Edit patterns this week[\s\S]*$/, '')
    .replace(/## Voice corrections \(rolling\)[\s\S]*$/, '')
    .replace(/## Recommended mix adjustments \(JSON\)[\s\S]*$/, '')
    .trim();
  const rolling = voice_corrections_md || prior_voice_corrections_md || null;
  await supabase.from('runs').update({ retro_md, recommended_mix, edit_patterns_md, voice_corrections_md: rolling }).eq('id', lastRun.id);
  return { retro_md, recommended_mix, voice_corrections_md: rolling };
}

async function agentAnalyzePast() {
  if (IS_DRY_RUN) return DRY_RUN_STUBS['analyze-past'];
  const { data: notes } = await supabase
    .from('my_notes')
    .select('content, likes, restacks, replies, published_at, topic, format, word_count')
    .order('published_at', { ascending: false })
    .limit(60);
  const { text } = await runAgent({ systemPromptPath: 'system/analyze-past.md', userInput: JSON.stringify({ notes }, null, 2), maxTokens: 4000 });
  return { past_patterns_md: text };
}

async function agentAnalyzeAudience() {
  if (IS_DRY_RUN) return DRY_RUN_STUBS['analyze-audience'];

  const currentVersion = promptVersion(['prompts/system/analyze-audience.md', 'lib/heatmap.js']);
  const { data: cached } = await supabase
    .from('insights').select('data, computed_at').eq('kind', 'posting_times')
    .order('computed_at', { ascending: false }).limit(1).maybeSingle();

  const ageMs = cached?.computed_at ? Date.now() - new Date(cached.computed_at).getTime() : Infinity;
  if (cached?.data && ageMs < 7 * 24 * 60 * 60 * 1000 && cached.data.prompt_version === currentVersion) {
    return { audience_md: cached.data.rationale_md, posting_times_json: cached.data, cached: true };
  }

  const { buildHeatmap, topSlots, isHeatmapThin } = await import(path.join(APP_DIR, 'lib', 'heatmap.js'));
  const { data: notes } = await supabase.from('my_notes').select('published_at, likes, restacks, replies').order('published_at', { ascending: false }).limit(200);
  const heatmap = buildHeatmap(notes || []);
  const userInput = JSON.stringify({ engagement_heatmap: heatmap, top_slots_by_engagement_per_note: topSlots(heatmap, 7), heatmap_thin: isHeatmapThin(heatmap), sample_size: notes?.length || 0, NOTES_PER_DAY: config.notesPerDay, DAYS_PER_BATCH: config.daysPerBatch, TOTAL_NOTES: totalNotes() }, null, 2);
  const { text } = await runAgent({ systemPromptPath: 'system/analyze-audience.md', userInput });
  const parsed = extractJson(text);
  if (!parsed) throw new Error('audience agent returned non-JSON');
  await supabase.from('insights').insert({ kind: 'posting_times', data: { ...parsed, prompt_version: currentVersion } });
  return { audience_md: parsed.rationale_md, posting_times_json: parsed, cached: false };
}

async function agentAnalyzeCompetitors(getProfileNotes) {
  if (IS_DRY_RUN) return DRY_RUN_STUBS['analyze-competitors'];

  const { data: competitors } = await supabase.from('competitors').select('id, display_name, handle, tier, active').eq('active', true);
  if (!competitors?.length) return { competitor_signals_md: 'No active competitors in DB.' };

  for (const comp of competitors) {
    if (!comp.handle) continue;
    try {
      const notes = await getProfileNotes(comp.handle, { limit: 15 });
      if (notes.length) await supabase.from('competitor_notes').upsert(notes.map((n) => ({ ...n, competitor_id: comp.id })), { onConflict: 'substack_note_id' });
    } catch (err) { console.warn(`fetch failed for ${comp.handle}:`, err.message); }
  }

  const { data: notesForAgent } = await supabase
    .from('competitor_notes')
    .select('content, likes, restacks, replies, published_at, competitors!inner(display_name, tier)')
    .gte('published_at', new Date(Date.now() - 14 * 86400000).toISOString())
    .order('likes', { ascending: false }).limit(100);

  const userInput = JSON.stringify({
    notes: (notesForAgent || []).map((n) => ({ competitor_name: n.competitors.display_name, tier: n.competitors.tier, content: n.content, likes: n.likes, restacks: n.restacks, replies: n.replies, published_at: n.published_at })),
    current_identity_buckets: ['women-in-ai', 'non-technical-pros', 'career-changers', 'solo-creators-with-day-jobs', 'european-builders', 'consultants-who-actually-ship', 'learn-by-breaking', 'write-about-ai-without-coding'],
    current_note_formats: ['Imperative Command', 'Bold Claim + Reality Check', 'Definitional Framework', 'The Confession', 'Quick Tip', 'Ultra-Short Truth', 'Data Truth'],
  }, null, 2);

  const { text } = await runAgent({ systemPromptPath: 'system/analyze-competitors.md', userInput, maxTokens: 4000 });
  return { competitor_signals_md: text };
}

async function agentAnalyzeArticle() {
  if (IS_DRY_RUN) return DRY_RUN_STUBS['analyze-article'];
  const { data: article } = await supabase.from('articles').select('*').order('ingested_at', { ascending: false }).limit(1).maybeSingle();
  if (!article) throw new Error('no article found after ingest');
  const { text } = await runAgent({ systemPromptPath: 'system/analyze-article.md', userInput: `TITLE: ${article.title}\n\nBODY:\n${article.body}`, maxTokens: 4000 });
  return { article_angles_md: text };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function agentAnalyzeOlderArticles(excludeFileId, readOlderArticles) {
  if (IS_DRY_RUN) return DRY_RUN_STUBS['analyze-older-articles'];
  const olderArticles = await withTimeout(
    readOlderArticles(config.driveArticleFolder, { excludeFileId, limit: 8 }),
    60000, 'readOlderArticles'
  );
  if (!olderArticles.length) return { older_articles_md: '(no evergreen pool yet)' };
  const { text } = await runAgent({ systemPromptPath: 'system/analyze-older-articles.md', userInput: JSON.stringify(olderArticles, null, 2), maxTokens: 4000 });
  return { older_articles_md: text };
}

async function agentBrief({ past_patterns_md, audience_md, competitor_signals_md, article_angles_md, older_articles_md, prior_retro_md, recommended_mix }) {
  if (IS_DRY_RUN) return dryBrief();

  // Bulletproof mix: config sourceMix is the single source of truth. learn's
  // recommended_mix only overrides when MIX_ADAPTIVE is explicitly on (off by
  // default, until engagement data is real and trusted), so the mix can never
  // silently drift from config.
  const MIX_ADAPTIVE = process.env.MIX_ADAPTIVE === 'true';
  const baseMix = (MIX_ADAPTIVE && recommended_mix) ? clampAndNormalize(recommended_mix) : sourceMix;
  const allocation = allocateBySource(totalNotes(), baseMix);
  const community_sub = allocateCommunitySubtypes(allocation.community || 0, communityMix);

  const [idCutoff, storyCutoff] = [new Date(Date.now() - 21 * 86400000).toISOString(), new Date(Date.now() - 28 * 86400000).toISOString()];
  const [{ data: idRows }, { data: storyRows }] = await Promise.all([
    supabase.from('community_state').select('bucket_name').eq('bucket_kind', 'identity').gte('used_at', idCutoff),
    supabase.from('community_state').select('bucket_name').eq('bucket_kind', 'story').gte('used_at', storyCutoff),
  ]);
  const recent_buckets_used = {
    identity: [...new Set((idRows || []).map((r) => r.bucket_name))],
    story: [...new Set((storyRows || []).map((r) => r.bucket_name))],
  };

  const { data: approvedBuckets } = await supabase.from('proposed_buckets').select('kind, name, description').eq('status', 'approved');
  const approvedIdentity = (approvedBuckets || []).filter((b) => b.kind === 'identity_bucket');
  const approvedFormats = (approvedBuckets || []).filter((b) => b.kind === 'note_format');

  const parts = [
    `TOTAL_NOTES: ${totalNotes()}`, `DAYS: ${config.daysPerBatch}`,
    `source_allocation: ${JSON.stringify(allocation)}`, `community_sub_allocation: ${JSON.stringify(community_sub)}`,
    `recent_buckets_used: ${JSON.stringify(recent_buckets_used)}`, '',
    '## prior_retro_md (carry forward the hypotheses below)', prior_retro_md || '(no prior retro)', '',
    '## past_patterns_md', past_patterns_md || '(none)', '',
    '## audience_md', audience_md || '(none)', '',
    '## competitor_signals_md', competitor_signals_md || '(none)', '',
    '## article_angles_md (this week)', article_angles_md || '(none)', '',
    '## older_articles_md (evergreen pool)', older_articles_md || '(no evergreen pool yet)', '',
    '## identity_buckets_md', readPrompt('identity-buckets.md'), '',
    '## about_me_md', readPrompt('about-me.md'),
  ];
  if (approvedIdentity.length) { parts.push('', '## Approved additional identity buckets (from competitor analysis)', approvedIdentity.map((b) => `- **${b.name}**: ${b.description}`).join('\n')); }
  if (approvedFormats.length) { parts.push('', '## Approved additional note formats (from competitor analysis)', approvedFormats.map((b) => `- **${b.name}**: ${b.description}`).join('\n')); }

  const { text } = await runAgent({ systemPromptPath: 'system/brief.md', userInput: parts.join('\n'), maxTokens: 8000 });
  return { brief_md: text, allocation, community_sub, recent_buckets_used };
}

async function agentWrite({ brief_md, posting_times_json, article_angles_md, competitor_signals_md, older_articles_md, past_patterns_md, community_sub, batch_start_date, voice_corrections_md }) {
  if (IS_DRY_RUN) return dryWrite();

  const { data: approvedBuckets } = await supabase.from('proposed_buckets').select('kind, name, description').eq('status', 'approved');
  const approvedIdentity = (approvedBuckets || []).filter((b) => b.kind === 'identity_bucket');
  const approvedFormats = (approvedBuckets || []).filter((b) => b.kind === 'note_format');

  const parts = [
    `TOTAL_NOTES: ${totalNotes()}`, `NOTES_PER_DAY: ${config.notesPerDay}`, `DAYS: ${config.daysPerBatch}`,
    `BATCH_START_DATE: ${batch_start_date}`, `TIMEZONE: ${config.timezone}`,
    `community_sub_allocation: ${JSON.stringify(community_sub || {})}`, '',
    '## note-writing.md (master prompt — obey)', readPrompt('note-writing.md'), '',
    '## voice_corrections_md (the writer\'s recurring edits - PRE-APPLY these, do not make them fix it again)', voice_corrections_md || '(none yet)', '',
    '## brief_md', brief_md, '',
    '## posting_times_json', JSON.stringify(posting_times_json, null, 2), '',
    '## article_angles_md (this week)', article_angles_md || '(none)', '',
    '## older_articles_md (evergreen pool)', older_articles_md || '(none)', '',
    '## competitor_signals_md', competitor_signals_md || '(none)', '',
    '## past_patterns_md', past_patterns_md || '(none)', '',
    '## about_me_md', readPrompt('about-me.md'), '',
    '## identity_buckets_md', readPrompt('identity-buckets.md'),
  ];
  if (approvedIdentity.length) { parts.push('', '## Approved additional identity buckets (from competitor analysis)', approvedIdentity.map((b) => `- **${b.name}**: ${b.description}`).join('\n')); }
  if (approvedFormats.length) { parts.push('', '## Approved additional note formats (from competitor analysis)', approvedFormats.map((b) => `- **${b.name}**: ${b.description}`).join('\n')); }

  const { text } = await runAgent({ systemPromptPath: 'system/write.md', userInput: parts.join('\n'), maxTokens: 16000 });
  const parsed = extractJson(text);
  if (!parsed?.notes?.length) throw new Error(`write agent did not return notes JSON. Raw: ${text.slice(0, 300)}`);
  if (parsed.notes.length !== totalNotes()) console.warn(`write agent returned ${parsed.notes.length} notes, expected ${totalNotes()}`);
  return { notes: parsed.notes };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  // Catch-up safety net: if the primary scheduled run already landed today,
  // exit before spending any tokens. Skipped for dry runs (they're free and
  // deliberate).
  if (IS_CATCH_UP && !IS_DRY_RUN) {
    if (await runAlreadyExistsToday()) {
      console.log('[catch-up] a non-failed run already exists for today — nothing to do, exiting.');
      return;
    }
    console.log('[catch-up] no run found for today — primary was likely dropped, proceeding.');
  }

  const batchStartDate = tomorrowInTz();
  console.log(`[pipeline] starting${IS_DRY_RUN ? ' [DRY RUN]' : ''}${IS_CATCH_UP ? ' [CATCH-UP]' : ''} — batch_start_date: ${batchStartDate}`);

  // Load lib modules with dynamic import (avoids process.cwd() at load time issue)
  const [substackMod, driveMod, notifyMod] = await Promise.all([
    import(path.join(APP_DIR, 'lib', 'substack-client.js')),
    import(path.join(APP_DIR, 'lib', 'drive.js')),
    import(path.join(APP_DIR, 'lib', 'notify.js')),
  ]);
  const { getMyRecentNotes, getProfileNotes } = substackMod;
  const { readArticleFromFolder, readArticleFromRss, readOlderArticles } = driveMod;
  const { notifyAwaitingApproval } = notifyMod;

  const { data: run, error: runErr } = await supabase
    .from('runs')
    .insert({ trigger_type: 'cron', status: 'running', batch_start_date: batchStartDate, ...(IS_DRY_RUN ? { error: '[DRY RUN] safe to delete' } : {}) })
    .select().single();

  if (runErr) { console.error('[pipeline] failed to create run row:', runErr.message); process.exit(1); }
  console.log(`[pipeline] run created: ${run.id}`);

  let article_id = null, article_drive_file_id = null;
  let past = null, audience = null, competitors = null, articleAngles = null, olderArticles = null;
  let brief = null, write = null;

  try {
    const { data: lastRun } = await supabase
      .from('runs').select('id, status, notes_jsonb, notes_jsonb_original, retro_md, recommended_mix, voice_corrections_md, triggered_at, brief_md')
      .neq('id', run.id).in('status', ['approved', 'pushed']).order('triggered_at', { ascending: false }).limit(1).maybeSingle();

    // Ingest article
    let article = null;
    if (IS_DRY_RUN) {
      article = { source: 'drive', title: '[DRY RUN] stub article', body: '[DRY RUN] stub body — no real Drive or RSS call made.', url: null, drive_path: null, drive_file_id: null, published_at: null };
    } else {
      try { article = await withTimeout(readArticleFromFolder(config.driveArticleFolder), 60000, 'readArticleFromFolder'); }
      catch (err) { console.warn('[pipeline] drive ingest failed, falling back to RSS:', err.message); }
      if (!article || !article.body || article.body.length < 200) {
        article = await readArticleFromRss(config.rssUrl);
      }
      if (!article || !article.body || article.body.length < 200) {
        throw new Error('no article found — add an article to the Drive folder');
      }
    }

    const { data: articleRow, error: articleErr } = await supabase
      .from('articles').insert({ source: article.source, title: article.title, body: article.body, url: article.url || null, drive_path: article.drive_path || null, drive_file_id: article.drive_file_id || null, published_at: article.published_at || null })
      .select().single();
    if (articleErr) throw new Error(`article insert failed: ${articleErr.message}`);
    article_id = articleRow.id;
    article_drive_file_id = articleRow.drive_file_id;
    console.log(`[pipeline] article ingested: "${articleRow.title}"`);

    console.log('[pipeline] running parallel agents...');

    const [, learnRes, pastRes, audienceRes, competitorsRes, articleAnglesRes, olderArticlesRes] = await Promise.all([
      // Slot 0: fetch+upsert my notes once (used by both learn and analyze-past)
      IS_DRY_RUN
        ? Promise.resolve()
        : getMyRecentNotes({ limit: 60 })
            .then(async (fresh) => {
              if (fresh.length) await supabase.from('my_notes').upsert(fresh, { onConflict: 'substack_note_id' });
              console.log(`[pipeline] my notes fetched: ${fresh.length}`);
            })
            .catch((err) => { console.warn('[pipeline] my notes fetch failed:', err.message); }),

      // Slot 1: learn (retro on last run)
      lastRun?.id
        ? agentLearn(lastRun).catch((err) => { console.warn('[pipeline] learn failed:', err.message); return { retro_md: lastRun.retro_md || null, recommended_mix: lastRun.recommended_mix || null, voice_corrections_md: lastRun.voice_corrections_md || null }; })
        : Promise.resolve({ retro_md: null, recommended_mix: null, voice_corrections_md: null }),

      // Slot 2: analyze-past
      agentAnalyzePast().catch((err) => { console.warn('[pipeline] analyze-past failed:', err.message); return { past_patterns_md: '(analysis unavailable this run)' }; }),

      // Slot 3: analyze-audience
      agentAnalyzeAudience().catch((err) => { console.warn('[pipeline] analyze-audience failed:', err.message); return { audience_md: '(audience analysis unavailable this run)', posting_times_json: { slots: defaultSlots() } }; }),

      // Slot 4: analyze-competitors
      agentAnalyzeCompetitors(getProfileNotes).catch((err) => { console.warn('[pipeline] analyze-competitors failed:', err.message); return { competitor_signals_md: '(competitor analysis unavailable this run)' }; }),

      // Slot 5: analyze-article
      agentAnalyzeArticle().catch((err) => { console.warn('[pipeline] analyze-article failed:', err.message); return { article_angles_md: '(article analysis unavailable this run)' }; }),

      // Slot 6: analyze-older-articles
      agentAnalyzeOlderArticles(article_drive_file_id, readOlderArticles).catch((err) => { console.warn('[pipeline] analyze-older-articles failed — Drive error:', err.message); return { older_articles_md: '(older articles unavailable this run)' }; }),
    ]);

    past = pastRes; audience = audienceRes; competitors = competitorsRes; articleAngles = articleAnglesRes; olderArticles = olderArticlesRes;
    const priorRetro = learnRes?.retro_md || null;
    const recommendedMix = learnRes?.recommended_mix || lastRun?.recommended_mix || null;
    const voiceCorrections = learnRes?.voice_corrections_md || lastRun?.voice_corrections_md || null;

    console.log('[pipeline] parallel done. running brief...');
    brief = await agentBrief({ past_patterns_md: past.past_patterns_md, audience_md: audience.audience_md, competitor_signals_md: competitors.competitor_signals_md, article_angles_md: articleAngles.article_angles_md, older_articles_md: olderArticles.older_articles_md, prior_retro_md: priorRetro, recommended_mix: recommendedMix });

    console.log('[pipeline] brief done. running write...');
    write = await agentWrite({ brief_md: brief.brief_md, posting_times_json: audience.posting_times_json, article_angles_md: articleAngles.article_angles_md, competitor_signals_md: competitors.competitor_signals_md, older_articles_md: olderArticles.older_articles_md, past_patterns_md: past.past_patterns_md, community_sub: brief.community_sub, batch_start_date: batchStartDate, voice_corrections_md: voiceCorrections });

    console.log(`[pipeline] write done. ${write.notes.length} notes generated.`);

    await supabase.from('runs').update({
      status: 'awaiting_approval', error: IS_DRY_RUN ? '[DRY RUN] safe to delete' : null,
      article_id, past_patterns_md: past.past_patterns_md, audience_md: audience.audience_md,
      posting_times_json: audience.posting_times_json, competitor_signals_md: competitors.competitor_signals_md,
      article_angles_md: articleAngles.article_angles_md, older_articles_md: olderArticles.older_articles_md,
      brief_md: brief.brief_md, community_sub: brief.community_sub || null, notes_jsonb: write.notes,
      notes_jsonb_original: write.notes,
    }).eq('id', run.id);

    const stateRows = (write.notes || []).filter((n) => (n.subtype === 'identity' || n.subtype === 'story') && n.bucket).map((n) => ({ run_id: run.id, bucket_kind: n.subtype, bucket_name: n.bucket }));
    if (stateRows.length) { try { await supabase.from('community_state').insert(stateRows); } catch (err) { console.warn('[pipeline] community_state insert failed:', err.message); } }

    const dashboardUrl = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : (process.env.DASHBOARD_URL || 'https://localhost:3000');
    try {
      await notifyAwaitingApproval({ runId: run.id, briefSummary: (brief.brief_md || '').slice(0, 500), dashboardUrl });
      console.log('[pipeline] notification sent.');
    } catch (err) { console.warn('[pipeline] notify failed:', err.message); }

    console.log(`[pipeline] done. Run ${run.id} is awaiting_approval.${IS_DRY_RUN ? ' [DRY RUN — delete from dashboard]' : ''}`);
    process.exit(0);

  } catch (err) {
    const errStr = err?.message || String(err);
    console.error('[pipeline] FAILED:', errStr);
    await supabase.from('runs').update({
      status: 'failed', error: errStr,
      ...(article_id && { article_id }),
      ...(past && { past_patterns_md: past.past_patterns_md }),
      ...(audience && { audience_md: audience.audience_md, posting_times_json: audience.posting_times_json }),
      ...(competitors && { competitor_signals_md: competitors.competitor_signals_md }),
      ...(articleAngles && { article_angles_md: articleAngles.article_angles_md }),
      ...(olderArticles && { older_articles_md: olderArticles.older_articles_md }),
      ...(brief && { brief_md: brief.brief_md, community_sub: brief.community_sub || null }),
      ...(write && { notes_jsonb: write.notes, notes_jsonb_original: write.notes }),
    }).eq('id', run.id);
    process.exit(1);
  }
}

main();
