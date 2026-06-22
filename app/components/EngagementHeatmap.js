const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function EngagementHeatmap({ heatmap, sampleSize }) {
  if (!heatmap?.length) {
    return (
      <div className="text-sm text-ink/60 italic">
        No engagement data yet. Heatmap will populate after the next pipeline run pulls your notes.
      </div>
    );
  }

  const max = heatmap.reduce((m, c) => Math.max(m, c.engagement), 0);
  const byKey = new Map(heatmap.map((c) => [`${c.day_of_week}-${c.hour_of_day}`, c]));

  return (
    <div className="overflow-x-auto">
      <div className="text-xs text-ink/60 mb-2">
        {sampleSize ? `${sampleSize} notes analyzed.` : ''} Darker teal = higher total engagement.
      </div>
      <table className="text-[10px] border-collapse">
        <thead>
          <tr>
            <th className="w-8"></th>
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} className="w-5 text-ink/60 font-normal">
                {h % 3 === 0 ? h : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((label, dow) => (
            <tr key={dow}>
              <td className="text-ink/60 pr-1 font-medium">{label}</td>
              {Array.from({ length: 24 }, (_, h) => {
                const cell = byKey.get(`${dow}-${h}`);
                const intensity = cell && max ? cell.engagement / max : 0;
                const bg = intensity > 0 ? `rgba(0, 201, 167, ${0.15 + intensity * 0.7})` : 'transparent';
                return (
                  <td
                    key={h}
                    className="w-5 h-5 border border-ink/5"
                    style={{ backgroundColor: bg }}
                    title={cell ? `${label} ${String(h).padStart(2, '0')}:00 — ${cell.engagement} engagement / ${cell.note_count} notes` : `${label} ${String(h).padStart(2, '0')}:00 — no notes`}
                  />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
