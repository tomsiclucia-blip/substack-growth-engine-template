import { useEffect, useState } from 'react';
import Head from 'next/head';
import { apiFetch } from '../lib/api-fetch';
import RunCard from '../components/RunCard';
import CompetitorList from '../components/CompetitorList';
import EngagementHeatmap from '../components/EngagementHeatmap';
import TabNav from '../components/TabNav';

export default function Home() {
  const [runs, setRuns] = useState([]);
  const [competitors, setCompetitors] = useState([]);
  const [heatmap, setHeatmap] = useState(null);
  const [heatmapSampleSize, setHeatmapSampleSize] = useState(0);
  const [articleList, setArticleList] = useState(null);
  const [chosenArticleId, setChosenArticleId] = useState(null);
  const [running, setRunning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshSummary, setRefreshSummary] = useState(null);
  const [error, setError] = useState('');

  const loadRuns = async () => {
    const r = await apiFetch('/api/runs').then((x) => x.json());
    setRuns(r.runs || []);
  };
  const loadCompetitors = async () => {
    const r = await apiFetch('/api/competitors').then((x) => x.json());
    setCompetitors(r.competitors || []);
  };
  const loadHeatmap = async () => {
    const r = await apiFetch('/api/stats/heatmap').then((x) => x.json());
    setHeatmap(r.heatmap || []);
    setHeatmapSampleSize(r.sample_size || 0);
  };
  const loadArticles = async () => {
    const r = await apiFetch('/api/articles/list').then((x) => x.json());
    setArticleList(r);
    setChosenArticleId(r?.current?.id || null);
  };

  useEffect(() => { loadRuns(); loadCompetitors(); loadHeatmap(); loadArticles(); }, []);

  const triggerRun = async () => {
    setRunning(true);
    setError('');
    try {
      const body = chosenArticleId && chosenArticleId !== articleList?.current?.id
        ? { article_drive_file_id: chosenArticleId }
        : {};
      const r = await apiFetch('/api/pipeline/run', {
        method: 'POST',
        body: JSON.stringify(body),
      }).then((x) => x.json());
      if (r.error) setError(r.error);
      await loadRuns();
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  const addCompetitor = async (body) => {
    await apiFetch('/api/competitors', { method: 'POST', body: JSON.stringify(body) });
    loadCompetitors();
  };
  const updateCompetitor = async (body) => {
    await apiFetch('/api/competitors', { method: 'PATCH', body: JSON.stringify(body) });
    loadCompetitors();
  };
  const deleteCompetitor = async (id) => {
    await apiFetch(`/api/competitors?id=${id}`, { method: 'DELETE' });
    loadCompetitors();
  };

  const deleteRun = async (id) => {
    const res = await apiFetch(`/api/runs?id=${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(`Delete failed: ${err.error || res.status}`);
      return;
    }
    loadRuns();
  };

  const [recomputing, setRecomputing] = useState(false);
  const [recomputeMsg, setRecomputeMsg] = useState('');

  const recomputeAudience = async () => {
    if (!confirm('Recompute the audience analysis now? This calls Claude (~$0.10) and overwrites the cached posting times.')) return;
    setRecomputing(true);
    setRecomputeMsg('');
    try {
      const r = await apiFetch('/api/agents/analyze-audience?refresh=1', { method: 'POST' });
      const json = await r.json();
      if (!r.ok) {
        setRecomputeMsg(`Failed: ${json.error || r.status}`);
      } else {
        const slotCount = json.posting_times_json?.slots?.length || 0;
        setRecomputeMsg(`Done. ${slotCount} slots computed. Will be used by the next pipeline run.`);
        loadHeatmap();
      }
    } catch (err) {
      setRecomputeMsg(`Failed: ${err.message}`);
    } finally {
      setRecomputing(false);
    }
  };

  const refreshCompetitorNotes = async () => {
    setRefreshing(true);
    setRefreshSummary(null);
    try {
      const r = await apiFetch('/api/competitors/refresh', { method: 'POST' }).then((x) => x.json());
      setRefreshSummary(r);
      await loadCompetitors();
    } catch (err) {
      setRefreshSummary({ error: err.message });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Head>
        <title>Substack growth engine</title>
        <link rel="icon" href="/favicon.png" />
      </Head>
      <main className="max-w-5xl mx-auto p-6">
        <header className="flex justify-between items-start mb-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Substack growth engine</h1>
            <p className="text-ink/70 mt-1">Weekly briefs. 35 drafted notes. CSV out to the scheduler.</p>
          </div>
          <span className="text-xl font-bold tracking-tight text-teal">engine</span>
        </header>
        <TabNav />

        <section className="mb-10">
          <h2 className="text-xl font-bold mb-3">This week's article</h2>
          {!articleList ? (
            <div className="text-sm text-ink/60 italic">Loading from Drive…</div>
          ) : articleList.error ? (
            <div className="text-sm text-orange">
              Drive lookup failed: <code className="text-xs">{articleList.error}</code>
              <div className="text-ink/60 text-xs mt-1">
                If <code>invalid_grant</code>: regenerate GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN via OAuth Playground (refresh tokens for OAuth apps in Testing mode expire after 7 days).
                <br />
                If <code>Drive folder not found</code>: the path must be relative to your Drive root, no <code>/Users/.../My Drive/</code> prefix.
              </div>
            </div>
          ) : !articleList.current ? (
            <div className="text-sm text-orange">
              No articles found in <code className="text-xs">{articleList.folder || '(folder path missing)'}</code>. Add at least one .md or Google Doc with a date in the name.
            </div>
          ) : (
            <div className="border border-ink/10 rounded p-3">
              <div className="flex justify-between items-start gap-3 mb-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{articleList.current.name}</div>
                  <div className="text-xs text-ink/60">
                    {articleList.current.parsed_date
                      ? `filename date: ${articleList.current.parsed_date}`
                      : `no date in filename — using modified ${new Date(articleList.current.modifiedTime).toLocaleDateString()}`}
                    {articleList.current.is_stale && (
                      <span className="text-orange ml-2">stale (&gt; 14 days)</span>
                    )}
                  </div>
                </div>
                <span className="text-[10px] uppercase tracking-wide text-teal bg-teal/10 px-1.5 py-0.5 rounded shrink-0">auto-picked</span>
              </div>
              {articleList.candidates.length > 1 && (
                <div className="mt-2 text-xs">
                  <label className="text-ink/60 mr-2">Override:</label>
                  <select
                    value={chosenArticleId || ''}
                    onChange={(e) => setChosenArticleId(e.target.value || null)}
                    className="border border-ink/20 rounded px-2 py-1 text-xs max-w-md"
                  >
                    {articleList.candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.parsed_date ? `${c.parsed_date} — ` : ''}{c.name}
                      </option>
                    ))}
                  </select>
                  {chosenArticleId && chosenArticleId !== articleList.current.id && (
                    <span className="ml-2 text-orange">will be used on next run</span>
                  )}
                </div>
              )}
              <div className="text-[10px] text-ink/40 mt-2">
                Folder: {articleList.folder}
              </div>
            </div>
          )}
        </section>

        <section className="mb-10">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xl font-bold">When your audience engages</h2>
            <button
              onClick={recomputeAudience}
              disabled={recomputing}
              className="border border-ink/20 px-3 py-1 rounded text-sm hover:border-teal disabled:opacity-50"
              title="Recompute audience analysis from the latest heatmap and overwrite the cached posting times. Costs ~$0.10."
            >
              {recomputing ? 'Recomputing…' : 'Recompute audience'}
            </button>
          </div>
          <p className="text-sm text-ink/60 mb-3">
            Derived from your own notes. Substack doesn't expose subscriber timezones, so this is the best proxy: when notes you posted earned engagement. The audience agent uses this to pick next week's slots.
          </p>
          {recomputeMsg && (
            <div className={`text-xs mb-3 ${recomputeMsg.startsWith('Failed') ? 'text-orange' : 'text-teal'}`}>
              {recomputeMsg}
            </div>
          )}
          <EngagementHeatmap heatmap={heatmap || []} sampleSize={heatmapSampleSize} />
        </section>

        <section className="mb-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">Runs</h2>
            <button
              onClick={triggerRun}
              disabled={running}
              className="bg-teal text-cream px-4 py-2 rounded font-bold disabled:opacity-50"
            >
              {running ? 'Running...' : 'Trigger run now'}
            </button>
          </div>
          {error && <div className="mb-3 text-sm text-orange">{error}</div>}
          {runs.length === 0 ? (
            <div className="text-ink/60 italic">No runs yet. Wait for Thursday's cron or trigger one manually.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {runs.map((r) => <RunCard key={r.id} run={r} onDelete={deleteRun} />)}
            </div>
          )}
        </section>

        <section className="mb-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">Competitors</h2>
            <button
              onClick={refreshCompetitorNotes}
              disabled={refreshing}
              className="border border-ink/20 px-3 py-1 rounded text-sm hover:border-teal disabled:opacity-50"
              title="Fetches each competitor's recent notes from Substack. Free — no Claude calls."
            >
              {refreshing ? 'Refreshing...' : 'Refresh notes (free)'}
            </button>
          </div>
          {refreshSummary && !refreshSummary.error && (
            <div className="mb-3 border border-ink/10 rounded">
              <div className="text-sm text-ink/70 p-2 border-b border-ink/10">
                Fetched {refreshSummary.total_notes_fetched} notes across {refreshSummary.competitors_checked} competitors.{' '}
                {refreshSummary.competitors_failed > 0 && (
                  <span className="text-orange">{refreshSummary.competitors_failed} returned 0 or errored.</span>
                )}
              </div>
              <ul className="text-xs">
                {[...(refreshSummary.per_competitor || [])]
                  .sort((a, b) => (a.count === 0 ? -1 : 1) - (b.count === 0 ? -1 : 1) || a.name.localeCompare(b.name))
                  .map((r) => (
                    <li key={r.id} className="px-2 py-1 border-b border-ink/5 last:border-0">
                      <div className="flex gap-3">
                        <span className="w-48 truncate">{r.name}</span>
                        <span className="w-32 font-mono text-ink/60 truncate">{r.handle || '(none)'}</span>
                        <span className={`w-16 tabular-nums ${r.count > 0 ? 'text-teal' : 'text-orange'}`}>{r.count} notes</span>
                        <span className="flex-1 text-ink/60 truncate" title={r.error || ''}>{r.error || ''}</span>
                      </div>
                      {r.count === 0 && r.resolved_url && (
                        <div className="pl-48 ml-3 text-ink/50 italic">
                          library resolved to:{' '}
                          <a href={r.resolved_url} target="_blank" rel="noreferrer" className="underline">{r.resolved_url}</a>
                          {r.resolved_handle && r.resolved_handle !== r.handle && (
                            <span> (handle="{r.resolved_handle}")</span>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {refreshSummary?.error && (
            <div className="mb-3 text-sm text-orange">{refreshSummary.error}</div>
          )}
          <CompetitorList
            competitors={competitors}
            onAdd={addCompetitor}
            onUpdate={updateCompetitor}
            onDelete={deleteCompetitor}
          />
        </section>

        <footer className="text-center text-ink/50 text-sm py-8">
          Substack growth engine
        </footer>
      </main>
    </>
  );
}
