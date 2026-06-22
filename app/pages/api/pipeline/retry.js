import { requireAuth } from '../../../lib/auth';
import { supabase } from '../../../lib/supabase';
import { notifyAwaitingApproval } from '../../../lib/notify';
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
  if (req.method !== 'POST') return res.status(405).end();

  const { run_id } = req.body || {};
  if (!run_id) return res.status(400).json({ error: 'run_id required' });

  const { data: run } = await supabase
    .from('runs')
    .select('*')
    .eq('id', run_id)
    .maybeSingle();

  if (!run) return res.status(404).json({ error: 'run not found' });
  if (run.status !== 'failed') return res.status(400).json({ error: 'only failed runs can be retried' });

  await supabase.from('runs').update({ status: 'running', error: null }).eq('id', run_id);

  let article_id = run.article_id;
  let article_drive_file_id = null;
  let past = null, audience = null, competitors = null, articleAngles = null, olderArticles = null;
  let brief = null, write = null;

  try {
    // Ingest — skip if article already saved
    if (!article_id) {
      const ingest = await callAgent(req, '/api/articles/ingest?source=auto', {});
      article_id = ingest.article?.id;
      article_drive_file_id = ingest.article?.drive_file_id || null;
    }

    // Parallel analyze agents — skip any whose output is already saved
    const [, pastRes, audienceRes, competitorsRes, articleAnglesRes, olderArticlesRes] = await Promise.all([
      // Slot 0: fetch+upsert my notes once
      getMyRecentNotes({ limit: 60 })
        .then(async (fresh) => {
          if (fresh.length) await supabase.from('my_notes').upsert(fresh, { onConflict: 'substack_note_id' });
        })
        .catch((err) => { console.warn('my notes fetch failed:', err.message); }),

      run.past_patterns_md
        ? Promise.resolve({ past_patterns_md: run.past_patterns_md })
        : callAgent(req, '/api/agents/analyze-past', {}).catch((err) => {
            console.warn('analyze-past failed:', err.message);
            return { past_patterns_md: '(analysis unavailable this run)' };
          }),
      (run.audience_md && run.posting_times_json)
        ? Promise.resolve({ audience_md: run.audience_md, posting_times_json: run.posting_times_json })
        : callAgent(req, '/api/agents/analyze-audience', {}).catch((err) => {
            console.warn('analyze-audience failed:', err.message);
            return { audience_md: '(audience analysis unavailable this run)', posting_times_json: { slots: defaultSlots() } };
          }),
      run.competitor_signals_md
        ? Promise.resolve({ competitor_signals_md: run.competitor_signals_md })
        : callAgent(req, '/api/agents/analyze-competitors', {}).catch((err) => {
            console.warn('analyze-competitors failed:', err.message);
            return { competitor_signals_md: '(competitor analysis unavailable this run)' };
          }),
      run.article_angles_md
        ? Promise.resolve({ article_angles_md: run.article_angles_md })
        : callAgent(req, '/api/agents/analyze-article', {}).catch((err) => {
            console.warn('analyze-article failed:', err.message);
            return { article_angles_md: '(article analysis unavailable this run)' };
          }),
      run.older_articles_md
        ? Promise.resolve({ older_articles_md: run.older_articles_md })
        : callAgent(req, '/api/agents/analyze-older-articles', {
            exclude_drive_file_id: article_drive_file_id,
          }).catch((err) => {
            console.warn('analyze-older-articles failed:', err.message);
            return { older_articles_md: '(no evergreen pool yet — agent failed)' };
          }),
    ]);

    past = pastRes; audience = audienceRes; competitors = competitorsRes;
    articleAngles = articleAnglesRes; olderArticles = olderArticlesRes;

    // Brief — skip if already saved (community_sub stored alongside brief_md)
    if (run.brief_md && run.community_sub) {
      brief = { brief_md: run.brief_md, community_sub: run.community_sub };
    } else {
      brief = await callAgent(req, '/api/agents/brief', {
        past_patterns_md: past.past_patterns_md,
        audience_md: audience.audience_md,
        competitor_signals_md: competitors.competitor_signals_md,
        article_angles_md: articleAngles.article_angles_md,
        older_articles_md: olderArticles.older_articles_md,
        prior_retro_md: run.retro_md || null,
      });
    }

    // Write — skip if notes already saved
    if (run.notes_jsonb?.length) {
      write = { notes: run.notes_jsonb };
    } else {
      write = await callAgent(req, '/api/agents/write', {
        brief_md: brief.brief_md,
        posting_times_json: audience.posting_times_json,
        article_angles_md: articleAngles.article_angles_md,
        competitor_signals_md: competitors.competitor_signals_md,
        older_articles_md: olderArticles.older_articles_md,
        past_patterns_md: past.past_patterns_md,
        community_sub: brief.community_sub,
        batch_start_date: run.batch_start_date,
      });
    }

    await supabase.from('runs').update({
      status: 'awaiting_approval',
      error: null,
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
    }).eq('id', run_id);

    // Record community bucket usage for cooldowns
    const stateRows = (write.notes || [])
      .filter((n) => (n.subtype === 'identity' || n.subtype === 'story') && n.bucket)
      .map((n) => ({ run_id, bucket_kind: n.subtype, bucket_name: n.bucket }));
    if (stateRows.length) {
      await supabase.from('community_state').insert(stateRows).catch((err) => {
        console.warn('community_state insert failed:', err.message);
      });
    }

    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    try {
      await notifyAwaitingApproval({
        runId: run_id,
        briefSummary: (brief.brief_md || '').slice(0, 500),
        dashboardUrl: `${proto}://${host}`,
      });
    } catch (err) {
      console.warn('notify failed:', err.message);
    }

    return res.status(200).json({ run_id, status: 'awaiting_approval' });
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
      ...(write && { notes_jsonb: write.notes }),
    }).eq('id', run_id);
    return res.status(500).json({ run_id, error: errStr });
  }
}
