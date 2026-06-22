import Link from 'next/link';

const statusColor = {
  running: 'bg-yellow-100 text-yellow-800',
  awaiting_approval: 'bg-teal/20 text-teal',
  approved: 'bg-teal/30 text-teal',
  pushed: 'bg-teal text-cream',
  failed: 'bg-orange/20 text-orange',
  cancelled: 'bg-gray-200 text-gray-700',
};

export default function RunCard({ run, onDelete }) {
  const date = new Date(run.triggered_at).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const handleDelete = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onDelete) return;
    if (!confirm(`Delete this run (${date})? This cannot be undone.`)) return;
    onDelete(run.id);
  };

  return (
    <div className="relative group">
      <Link href={`/runs/${run.id}`} className="block border border-ink/10 rounded-lg p-4 hover:border-teal transition">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm text-ink/70">{date}</span>
          <span className={`text-xs px-2 py-1 rounded ${statusColor[run.status] || 'bg-gray-100 text-gray-700'}`}>
            {run.status}
          </span>
        </div>
        <div className="text-sm text-ink/80 line-clamp-3 whitespace-pre-wrap">
          {(run.brief_md || '(no brief)').slice(0, 240)}
        </div>
      </Link>
      {onDelete && (
        <button
          onClick={handleDelete}
          className="absolute bottom-3 right-3 opacity-0 group-hover:opacity-100 transition text-xs text-orange hover:underline"
          title="Delete this run"
        >
          delete
        </button>
      )}
    </div>
  );
}
