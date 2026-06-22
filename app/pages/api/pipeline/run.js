import { requireAuth, checkCronAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { notifyAwaitingApproval } from '../../../lib/notify';
import { tomorrowInTz } from '../../../lib/dates';
import { getMyRecentNotes } from '../../../lib/substack-client';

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

async function callAgent(req, path, body) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = `${proto}://${host}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.API_SECRET_KEY || '',
    },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = typeof json.error === 'string' ? json.error : JSON.stringify(json.error ?? json) || String(res.status);
    throw new Error(`${path} failed: ${errMsg}`);
  }
  return json;
}

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  const isCron = checkCronAuth(req);

  const batchStartDate = tomorrowInTz();

  const { data: run, error: runErr } = await supabase
    .from('runs')
    .insert({
      trigger_type: isCron ? 'cron' : 'manual',
      status: 'running',
      batch_start_date: batchStartDate,
    })
    .select()
    .single();
  if (runErr) return res.status(500).json({ error: runErr.message });

  // Partial results — populated as each stage completes, saved on failure too.
  let article_id = null, article_drive_file_id = null;
  let past = null, audience = null, competitors = null, articleAngles = null, olderArticles = null;
  let brief = null, write = null;

  try {
    const { data: lastRun } = await supabase
      .from('runs')
      .select('id, status, notes_jsonb, retro_md, recommended_mix, voice_corrections_md, triggered_at, brief_md')
      .neq('id', run.id)
      .in('status', ['approved', 'pushed'])
      .order('triggered_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const overrideFileId = req.body?.article_drive_file_id || null;
    const ingestBody = overrideFileId ? { file_id: overrideFileId } : {};
    const ingest = await callAgent(req, '/api/articles/ingest?source=auto', ingestBody);
    article_id = ingest.article?.id;
    article_drive_file_id = ingest.article?.drive_file_id || overrideFileId;

    const [, learnRes, pastRes, audienceRes, competitorsRes, articleAnglesRes, olderArticlesRes] = await Promise.all([
      // Slot 0: fetch+upsert my notes once (shared by learn and analyze-past)
      getMyRecentNotes({ limit: 60 })
        .then(async (fresh) => {
          if (fresh.length) await supabase.from('my_notes').upsert(fresh, { onConflict: 'substack_note_id' });
        })
        .catch((err) => { console.warn('my notes fetch failed:', err.message); }),

      // Slot 1: learn
      lastRun?.id
        ? callAgent(req, '/api/agents/learn', { run_id: lastRun.id }).catch((err) => {
            console.warn('learn step failed:', err.message);
            return {
              retro_md: lastRun.retro_md || null,
              recommended_mix: lastRun.recommended_mix || null,
              voice_corrections_md: lastRun.voice_corrections_md || null,
            };
          })
        : Promise.resolve({ retro_md: null, recommended_mix: null, voice_corrections_md: null }),

      // Slot 2: analyze-past
      callAgent(req, '/api/agents/analyze-past', {}).catch((err) => {
        console.warn('analyze-past failed:', err.message);
        return { past_patterns_md: '(analysis unavailable this run)' };
      }),

      // Slot 3: analyze-audience
      callAgent(req, '/api/agents/analyze-audience', {}).catch((err) => {
        console.warn('analyze-audience failed:', err.message);
        return { audience_md: '(audience analysis unavailable this run)', posting_times_json: { slots: defaultSlots() } };
      }),

      // Slot 4: analyze-competitors
      callAgent(req, '/api/agents/analyze-competitors', {}).catch((err) => {
        console.warn('analyze-competitors failed:', err.message);
        return { competitor_signals_md: '(competitor analysis unavailable this run)' };
      }),

      // Slot 5: analyze-article
      callAgent(req, '/api/agents/analyze-article', {}).catch((err) => {
        console.warn('analyze-article failed:', err.message);
        return { article_angles_md: '(article analysis unavailable this run)' };
      }),

      // Slot 6: analyze-older-articles
      callAgent(req, '/api/agents/analyze-older-articles', {
        exclude_drive_file_id: article_drive_file_id,
      }).catch((err) => {
        console.warn('analyze-older-articles failed:', err.message);
        return { older_articles_md: '(no evergreen pool yet — agent failed)' };
      }),
    ]);

    past = pastRes; audience = audienceRes; competitors = competitorsRes;
    articleAngles = articleAnglesRes; olderArticles = olderArticlesRes;
    const priorRetro = learnRes?.retro_md || null;
    const recommendedMix = learnRes?.recommended_mix || lastRun?.recommended_mix || null;
    const voiceCorrections = learnRes?.voice_corrections_md || lastRun?.voice_corrections_md || null;

    brief = await callAgent(req, '/api/agents/brief', {
      past_patterns_md: past.past_patterns_md,
      audience_md: audience.audience_md,
      competitor_signals_md: competitors.competitor_signals_md,
      article_angles_md: articleAngles.article_angles_md,
      older_articles_md: olderArticles.older_articles_md,
      prior_retro_md: priorRetro,
      recommended_mix: recommendedMix,
    });

    write = await callAgent(req, '/api/agents/write', {
      brief_md: brief.brief_md,
      posting_times_json: audience.posting_times_json,
      article_angles_md: articleAngles.article_angles_md,
      competitor_signals_md: competitors.competitor_signals_md,
      older_articles_md: olderArticles.older_articles_md,
      past_patterns_md: past.past_patterns_md,
      community_sub: brief.community_sub,
      batch_start_date: batchStartDate,
      voice_corrections_md: voiceCorrections,
    });

    await supabase
      .from('runs')
      .update({
        status: 'awaiting_approval',
        article_id,
        past_patterns_md: past.past_patterns_md,
        audience_md: audience.audience_md,
        posting_times_json: audience.posting_times_json,
        competitor_signals_md: competitors.competitor_signals_md,
        article_angles_md: articleAngles.article_angles_md,
        older_articles_md: olderArticles.older_articles_md,
        brief_md: brief.brief_md,
        community_sub: brief.community_sub || null,
        notes_jsonb: write.notes,
        notes_jsonb_original: write.notes,
      })
      .eq('id', run.id);

    // Record which identity + story buckets this run used, so the next run's
    // brief can exclude them via cooldown (3 weeks identity, 4 weeks story).
    const stateRows = (write.notes || [])
      .filter((n) => (n.subtype === 'identity' || n.subtype === 'story') && n.bucket)
      .map((n) => ({
        run_id: run.id,
        bucket_kind: n.subtype,
        bucket_name: n.bucket,
      }));
    if (stateRows.length) {
      try {
        await supabase.from('community_state').insert(stateRows);
      } catch (err) {
        console.warn('community_state insert failed:', err.message);
      }
    }

    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const dashboardUrl = `${proto}://${host}`;
    try {
      await notifyAwaitingApproval({
        runId: run.id,
        briefSummary: (brief.brief_md || '').slice(0, 500),
        dashboardUrl,
      });
    } catch (err) {
      console.warn('notify failed:', err.message);
    }

    return res.status(200).json({ run_id: run.id, status: 'awaiting_approval' });
  } catch (err) {
    const errStr = err?.message || String(err);
    await supabase.from('runs').update({
      status: 'failed',
      error: errStr,
      ...(article_id && { article_id }),
      ...(past && { past_patterns_md: past.past_patterns_md }),
      ...(audience && { audience_md: audience.audience_md, posting_times_json: audience.posting_times_json }),
      ...(competitors && { competitor_signals_md: competitors.competitor_signals_md }),
      ...(articleAngles && { article_angles_md: articleAngles.article_angles_md }),
      ...(olderArticles && { older_articles_md: olderArticles.older_articles_md }),
      ...(brief && { brief_md: brief.brief_md, community_sub: brief.community_sub || null }),
      ...(write && { notes_jsonb: write.notes, notes_jsonb_original: write.notes }),
    }).eq('id', run.id);
    return res.status(500).json({ run_id: run.id, error: errStr });
  }
}
