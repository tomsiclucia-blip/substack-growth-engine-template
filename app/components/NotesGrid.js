import { useMemo, useState } from 'react';
import { DateTime } from 'luxon';

const TZ = 'Europe/Berlin';

export default function NotesGrid({ notes, onChange }) {
  const days = useMemo(() => {
    const map = new Map();
    for (const n of notes || []) {
      const key = n.day ?? Math.floor((notes.indexOf(n)) / 5) + 1;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(n);
    }
    return [...map.entries()].sort(([a], [b]) => a - b);
  }, [notes]);

  const update = (note, patch) => {
    const next = notes.map((n) => (n === note ? { ...n, ...patch } : n));
    onChange?.(next);
  };

  if (!notes?.length) return <div className="text-ink/60 italic">No notes yet.</div>;

  return (
    <div className="space-y-6">
      {days.map(([day, dayNotes]) => {
        const first = dayNotes[0];
        const dt = first?.scheduled_at ? DateTime.fromISO(first.scheduled_at).setZone(TZ) : null;
        const dateLabel = dt?.isValid ? dt.toFormat('cccc LLLL d') : '';
        return (
          <div key={day}>
            <h3 className="font-bold text-sm uppercase tracking-wide text-ink/70 mb-2">
              Day {day}{dateLabel && <span className="text-ink/50 normal-case font-normal"> — {dateLabel}</span>}
            </h3>
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
              {dayNotes.map((n, i) => (
                <NoteCell key={`${day}-${i}`} note={n} onChange={(patch) => update(n, patch)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const SUBTYPE_STYLES = {
  article:           'bg-teal/15 text-teal',
  evergreen:         'bg-ink/10 text-ink/70',
  competitor:        'bg-orange/15 text-orange',
  identity:          'bg-purple-100 text-purple-800',
  story:             'bg-yellow-100 text-yellow-800',
  'community-reply': 'bg-cream border border-ink/30 text-ink/70',
  wildcard:          'bg-ink/5 text-ink/50',
};

const SUBTYPE_LABELS = {
  article:           'article',
  evergreen:         'evergreen',
  competitor:        'competitor',
  identity:          'identity',
  story:             'story',
  'community-reply': 'reply',
  wildcard:          'wildcard',
};

function NoteCell({ note, onChange }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.content || '');
  const time = note.scheduled_at ? new Date(note.scheduled_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '--:--';
  const chipKind = note.subtype || note.source;
  const sourceStyle = SUBTYPE_STYLES[chipKind] || 'bg-ink/5 text-ink/50';
  const sourceLabel = SUBTYPE_LABELS[chipKind] || chipKind || '';

  return (
    <div className="border border-ink/10 rounded p-3 bg-cream">
      <div className="flex justify-between items-start gap-2 mb-2">
        <span className="text-xs font-mono text-ink/70 shrink-0">{time}</span>
        <div className="flex flex-col items-end gap-1 min-w-0">
          {chipKind && (
            <span
              className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0 ${sourceStyle}`}
              title={note.bucket ? `${sourceLabel} · ${note.bucket}` : sourceLabel}
            >
              {sourceLabel}
            </span>
          )}
          <span className="text-xs text-orange text-right">{note.format || ''}</span>
        </div>
      </div>
      {editing ? (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { setEditing(false); onChange({ content: text, word_count: text.trim().split(/\s+/).length }); }}
          className="w-full text-sm p-2 border border-teal rounded min-h-[300px] [field-sizing:content]"
          autoFocus
        />
      ) : (
        <p
          className="text-sm whitespace-pre-wrap break-words [overflow-wrap:anywhere] cursor-text"
          onClick={() => setEditing(true)}
        >
          {note.content}
        </p>
      )}
      <div className="text-xs text-ink/50 mt-1">{note.word_count || (note.content || '').trim().split(/\s+/).length}w · {note.angle || ''}</div>
    </div>
  );
}
