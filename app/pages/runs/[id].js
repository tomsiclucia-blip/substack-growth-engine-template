import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import { apiFetch } from '../../lib/api-fetch';
import NotesGrid from '../../components/NotesGrid';
import { inferDay1, shiftNotes, daysBetween, countPastSlots } from '../../lib/dates';



export default function RunDetail() {
  const router = useRouter();
  const id = router.query.id;
  const [run, setRun] = useState(null);
  const [notes, setNotes] = useState([]);
  const [day1, setDay1] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [msgTone, setMsgTone] = useState('success');
  const [pushComplete, setPushComplete] = useState(false);
  const [proposals, setProposals] = useState([]);
  const [proposalsBusy, setProposalsBusy] = useState(false);

  const deleteRun = async () => {
    if (!confirm('Delete this run permanently? This cannot be undone.')) return;
    setBusy(true);
    const res = await apiFetch(`/api/runs?id=${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setMsg(`Delete failed: ${err.error || res.status}`);
      setBusy(false);
      return;
    }
    router.push('/');
  };

  const load = async () => {
    if (!id) return;
    const r = await apiFetch(`/api/runs?id=${id}`).then((x) => x.json());
    setRun(r.run);
    const loadedNotes = r.run?.notes_jsonb || [];
    setNotes(loadedNotes);
    const day1Resolved = r.run?.batch_start_date || inferDay1(loadedNotes);
    setDay1(day1Resolved || '');
    setDirty(false);

    const status = r.run?.status;
    if (status === 'awaiting_approval' || status === 'approved' || status === 'pushed') {
      loadProposals(id, r.run?.competitor_signals_md);
    }
  };
  useEffect(() => { load(); }, [id]);

  const loadProposals = async (runId, hasCompetitorMd) => {
    if (!runId || !hasCompetitorMd) return;
    setProposalsBusy(true);
    try {
      await apiFetch('/api/proposals/extract', { method: 'POST', body: JSON.stringify({ run_id: runId }) });
      const r = await apiFetch(`/api/proposals?run_id=${runId}`).then((x) => x.json());
      setProposals(r.proposals || []);
    } catch (_) {}
    setProposalsBusy(false);
  };

  const reviewProposal = async (proposalId, action) => {
    const r = await apiFetch('/api/proposals/review', { method: 'POST', body: JSON.stringify({ id: proposalId, action }) }).then((x) => x.json());
    if (r.proposal) {
      setProposals((prev) => prev.map((p) => p.id === proposalId ? r.proposal : p));
    }
  };

  const pastCount = useMemo(() => countPastSlots(notes), [notes]);

  const onDay1Change = (e) => {
    const newDay1 = e.target.value;
    if (!newDay1 || !day1) { setDay1(newDay1); return; }
    const delta = daysBetween(day1, newDay1);
    if (!delta) { setDay1(newDay1); return; }
    setNotes((prev) => shiftNotes(prev, delta));
    setDay1(newDay1);
    setDirty(true);
  };

  const persistRun = async () => {
    return apiFetch('/api/runs', {
      method: 'PATCH',
      body: JSON.stringify({ id, notes_jsonb: notes, batch_start_date: day1 || null }),
    });
  };

  const save = async () => {
    setBusy(true);
    setPushComplete(false);
    const res = await persistRun();
    setBusy(false);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setMsgTone('error');
      setMsg(`Save failed: ${err.error || res.status}`);
      return;
    }
    setDirty(false);
    setMsgTone('success');
    setMsg('Saved.');
    setTimeout(() => setMsg(''), 2000);
  };

  const retryRun = async () => {
    if (!confirm('Retry this run? Only failed agents will re-run.')) return;
    setBusy(true);
    setMsg('');
    setMsgTone('success');
    const res = await apiFetch('/api/pipeline/retry', {
      method: 'POST',
      body: JSON.stringify({ run_id: id }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsgTone('error');
      setMsg(`Retry failed: ${json.error || res.status}`);
      await load();
      return;
    }
    setMsgTone('success');
    setMsg('Retry complete.');
    await load();
  };

  const approveAndDownload = async () => {
    setBusy(true);
    setPushComplete(false);
    const saveRes = await persistRun();
    if (!saveRes.ok) {
      const err = await saveRes.json().catch(() => ({}));
      setMsgTone('error');
      setMsg(`Save failed: ${err.error || saveRes.status}`);
      setBusy(false);
      return;
    }
    setDirty(false);
    const res = await apiFetch(`/api/pipeline/export-csv?run_id=${id}`, { method: 'POST' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'export failed' }));
      setMsgTone('error');
      setMsg(`Export error: ${err.error || res.status}`);
      setBusy(false);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `run-${id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setBusy(false);
    load();
  };

  const approveAndPush = async () => {
    setBusy(true);
    setMsg('');
    setPushComplete(false);
    const saveRes = await persistRun();
    if (!saveRes.ok) {
      const err = await saveRes.json().catch(() => ({}));
      setMsgTone('error');
      setMsg(`Save failed: ${err.error || saveRes.status}`);
      setBusy(false);
      return;
    }
    setDirty(false);
    const res = await apiFetch(`/api/pipeline/push-to-scheduler`, {
      method: 'POST',
      body: JSON.stringify({ run_id: id }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);

    if (!res.ok) {
      const expired = json.status === 403 || /403|cf_clearance|cookie/i.test(json.error || '');
      setMsgTone('error');
      if (expired) {
        setMsg(
          `Scheduler's SUBSTACK_COOKIE expired. Refresh it in the scheduler's Vercel env (Settings > Environment Variables > SUBSTACK_COOKIE), redeploy, then open the Scheduler tab and click "Push pending".`,
        );
      } else if (json.step === 'push' && json.imported) {
        const failedCount = json.pushed?.failed?.length || 0;
        const firstError = json.error || json.pushed?.failed?.[0]?.error || 'unknown error';
        setMsg(`Imported ${json.imported.imported || 0}, but push failed for ${failedCount || 'some'} note(s): ${firstError}`);
      } else {
        setMsg(`Push failed (${json.step || 'unknown step'}): ${json.error || res.status}`);
      }
      load();
      return;
    }

    const importedCount = json.imported?.imported ?? 0;
    const pushedCount = json.pushed?.pushed?.length ?? 0;
    setMsgTone('success');
    setPushComplete(true);
    setMsg(`Imported ${importedCount}, pushed ${pushedCount} to Substack. Opening Scheduler tab...`);
    await load();
    setTimeout(() => router.push('/scheduler'), 1200);
  };

  if (!run) return <main className="max-w-5xl mx-auto p-6">Loading...</main>;

  return (
    <>
      <Head>
        <title>Run {String(id).slice(0, 8)} · Substack growth engine</title>
        <link rel="icon" href="/favicon.png" />
      </Head>
      <main className="max-w-6xl mx-auto p-6">
        <header className="flex justify-between items-start mb-6">
          <div>
            <Link href="/" className="text-sm text-ink/60 hover:text-teal">&larr; back</Link>
            <h1 className="text-2xl font-bold mt-1">Run {String(id).slice(0, 8)}</h1>
            <p className="text-sm text-ink/60">{new Date(run.triggered_at).toLocaleString()} | {run.status}</p>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={deleteRun}
              disabled={busy}
              className="text-xs text-orange hover:underline disabled:opacity-50"
              title="Permanently delete this run"
            >
              delete run
            </button>
            <span className="text-base font-bold tracking-tight text-teal">engine</span>
          </div>
        </header>

        {run.error && (
          <section className="mb-8">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-lg font-bold text-orange">Error</h2>
              {run.status === 'failed' && (
                <button
                  onClick={retryRun}
                  disabled={busy}
                  className="px-4 py-1 bg-teal text-cream rounded text-sm font-bold disabled:opacity-50"
                >
                  Retry failed run
                </button>
              )}
            </div>
            <pre className="border border-orange/50 bg-orange/5 rounded p-4 whitespace-pre-wrap text-sm text-orange overflow-x-auto">
              {run.error}
            </pre>
            <p className="text-xs text-ink/60 mt-2">
              For the full stack trace, open Vercel, then Deployments, latest, Logs, and filter by /api/pipeline/run.
            </p>
          </section>
        )}

        <section className="mb-8">
          <h2 className="text-lg font-bold mb-2">Brief</h2>
          <article className="border border-ink/10 rounded p-4 whitespace-pre-wrap text-sm">
            {run.brief_md || '(no brief)'}
          </article>
        </section>

        {run.article_angles_md && (
          <section className="mb-8">
            <h2 className="text-lg font-bold mb-2">Article angles</h2>
            <article className="border border-ink/10 rounded p-4 whitespace-pre-wrap text-sm">
              {run.article_angles_md}
            </article>
          </section>
        )}

        <section className="mb-8">
          <div className="flex items-center justify-between mb-3 gap-4 flex-wrap">
            <div className="flex items-center gap-4">
              <h2 className="text-lg font-bold">Notes ({notes.length})</h2>
              <label className="flex items-center gap-2 text-sm">
                <span className="text-ink/70">Day 1:</span>
                <input
                  type="date"
                  value={day1}
                  onChange={onDay1Change}
                  className="border border-ink/20 rounded px-2 py-1 text-sm"
                />
              </label>
            </div>
            <div className="flex gap-2 items-center">
              {dirty && <span className="text-xs text-orange">unsaved</span>}
              <button onClick={save} disabled={busy} className="px-3 py-1 border border-ink/20 rounded text-sm disabled:opacity-50">
                Save edits
              </button>
              <button onClick={approveAndDownload} disabled={busy} className="px-3 py-1 border border-ink/20 rounded text-sm disabled:opacity-50" title="Download CSV without pushing to scheduler">
                Just download CSV
              </button>
              <button onClick={approveAndPush} disabled={busy} className="px-4 py-1 bg-teal text-cream rounded text-sm font-bold disabled:opacity-50" title="Approve, push CSV to scheduler, trigger Substack push">
                Approve and push to scheduler
              </button>
            </div>
          </div>

          {pastCount > 0 && (
            <div className="mb-3 px-3 py-2 border border-orange/40 bg-orange/5 rounded text-sm text-orange">
              {pastCount} of {notes.length} slots are in the past. Substack will publish them immediately. Shift Day 1 forward to fix.
            </div>
          )}
          {msg && (
            <div className={`text-xs mb-2 ${msgTone === 'error' ? 'text-orange' : 'text-teal'}`}>
              {msg}
              {pushComplete && (
                <>
                  {' '}
                  <Link href="/scheduler" className="underline">Open scheduler</Link>
                </>
              )}
            </div>
          )}

          <NotesGrid notes={notes} onChange={(next) => { setNotes(next); setDirty(true); }} />
        </section>

        {proposals.length > 0 && (
          <section className="mb-8">
            <h2 className="text-lg font-bold mb-3">New patterns found{proposalsBusy ? ' ...' : ''}</h2>
            <div className="space-y-3">
              {proposals.map((p) => (
                <div key={p.id} className={`border rounded p-4 text-sm ${p.status === 'pending' ? 'border-teal/40 bg-teal/5' : p.status === 'approved' ? 'border-teal/60 bg-teal/10' : 'border-ink/10 bg-ink/5 opacity-60'}`}>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs px-2 py-0.5 rounded bg-ink/10 text-ink/70">{p.kind === 'identity_bucket' ? 'identity bucket' : 'note format'}</span>
                        <span className="font-semibold">{p.name}</span>
                        {p.status !== 'pending' && (
                          <span className={`text-xs px-2 py-0.5 rounded ${p.status === 'approved' ? 'bg-teal/20 text-teal' : 'bg-ink/10 text-ink/50'}`}>{p.status}</span>
                        )}
                      </div>
                      <p className="text-ink/80 mb-1">{p.description}</p>
                      <p className="text-ink/50 text-xs">{p.evidence}</p>
                    </div>
                    {p.status === 'pending' && (
                      <div className="flex gap-2 shrink-0">
                        <button
                          onClick={() => reviewProposal(p.id, 'approve')}
                          className="px-3 py-1 bg-teal text-cream rounded text-xs font-bold"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => reviewProposal(p.id, 'dismiss')}
                          className="px-3 py-1 border border-ink/20 rounded text-xs text-ink/60"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {run.retro_md && (
          <section className="mb-8">
            <h2 className="text-lg font-bold mb-2">Last week's retro</h2>
            <article className="border border-ink/10 rounded p-4 whitespace-pre-wrap text-sm">
              {run.retro_md}
            </article>
          </section>
        )}
      </main>
    </>
  );
}
