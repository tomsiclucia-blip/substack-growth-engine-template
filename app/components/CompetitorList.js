import { useState } from 'react';

function relativeTime(iso) {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}

function CompetitorRow({ c, onUpdate, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [handle, setHandle] = useState(c.handle || '');

  const save = () => {
    const trimmed = handle.trim();
    if (trimmed === (c.handle || '')) { setEditing(false); return; }
    onUpdate?.({ id: c.id, handle: trimmed || null, resolved_at: trimmed ? new Date().toISOString() : null });
    setEditing(false);
  };

  const cancel = () => {
    setHandle(c.handle || '');
    setEditing(false);
  };

  return (
    <li className="border-b border-ink/5 py-2">
      <div className="flex items-center gap-3 text-sm flex-wrap">
        <span className="flex-1 min-w-[140px] font-medium">{c.display_name}</span>

        {editing ? (
          <div className="flex items-center gap-1">
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') cancel(); }}
              autoFocus
              className="border border-teal rounded px-2 py-0.5 text-xs font-mono w-40"
            />
            <button onClick={save} className="text-xs text-teal font-bold">save</button>
            <button onClick={cancel} className="text-xs text-ink/60">cancel</button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <span className="text-ink/70 font-mono w-40 truncate">{c.handle || <span className="italic text-ink/40">no handle</span>}</span>
            <button onClick={() => setEditing(true)} className="text-xs text-ink/60 hover:text-teal">edit</button>
          </div>
        )}

        <span className={`text-xs tabular-nums ${c.notes_fetched > 0 ? 'text-ink/70' : 'text-orange'}`}>
          {c.notes_fetched ?? 0} notes
        </span>

        <span className="text-xs text-ink/50 w-20 text-right">{relativeTime(c.last_fetched_at)}</span>

        <button onClick={() => onUpdate?.({ id: c.id, active: !c.active })} className="text-xs text-ink/60">
          {c.active ? 'mute' : 'enable'}
        </button>
        <button onClick={() => onDelete?.(c.id)} className="text-xs text-orange">delete</button>
      </div>

      {c.sample && (
        <div className="text-xs text-ink/50 italic mt-1 pl-1 truncate">
          "{c.sample}"
        </div>
      )}
      {!c.handle ? (
        <div className="mt-1">
          <span className="text-[10px] uppercase tracking-wide text-orange bg-orange/10 px-1.5 py-0.5 rounded">
            no handle
          </span>
        </div>
      ) : c.notes_fetched === 0 ? (
        <div className="mt-1">
          <span className="text-[10px] uppercase tracking-wide text-ink/50 bg-ink/5 px-1.5 py-0.5 rounded">
            not fetched yet
          </span>
        </div>
      ) : null}
    </li>
  );
}

export default function CompetitorList({ competitors, onAdd, onUpdate, onDelete }) {
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [tier, setTier] = useState(3);

  const submit = (e) => {
    e.preventDefault();
    if (!name) return;
    onAdd?.({ display_name: name, handle: handle || null, tier: Number(tier) });
    setName('');
    setHandle('');
  };

  const grouped = [1, 2, 3].map((t) => ({
    tier: t,
    items: (competitors || [])
      .filter((c) => c.tier === t)
      .sort((a, b) => (b.notes_fetched || 0) - (a.notes_fetched || 0)),
  }));

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="flex gap-2 items-end border border-ink/10 rounded p-3">
        <div className="flex-1">
          <label className="text-xs block">Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name" className="w-full border border-ink/20 rounded p-1 text-sm" />
        </div>
        <div className="w-32">
          <label className="text-xs block">Handle</label>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="optional" className="w-full border border-ink/20 rounded p-1 text-sm" />
        </div>
        <div className="w-16">
          <label className="text-xs block">Tier</label>
          <select value={tier} onChange={(e) => setTier(e.target.value)} className="w-full border border-ink/20 rounded p-1 text-sm">
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </div>
        <button type="submit" className="bg-teal text-cream px-3 py-1 rounded text-sm font-bold">Add</button>
      </form>

      {grouped.map((g) => (
        <div key={g.tier}>
          <h3 className="text-sm font-bold uppercase tracking-wide text-ink/70 mb-2">Tier {g.tier}</h3>
          {g.items.length === 0 ? (
            <div className="text-sm text-ink/50 italic">None</div>
          ) : (
            <ul>
              {g.items.map((c) => (
                <CompetitorRow key={c.id} c={c} onUpdate={onUpdate} onDelete={onDelete} />
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
