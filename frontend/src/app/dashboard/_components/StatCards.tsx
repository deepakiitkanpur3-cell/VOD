// Server Component — pure display, no hooks needed
import type { Video } from '@/lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function StatCards({ videos }: { videos: Video[] }) {
  const total      = videos.length;
  const ready      = videos.filter(v => v.status === 'ready').length;
  // file_size_bytes comes back as a string — Postgres BIGINT is serialized as a
  // string by the pg driver to avoid JS number-precision loss — so Number() it
  // explicitly, or `+` silently string-concatenates instead of summing.
  const storage    = videos.reduce((s, v) => s + Number(v.file_size_bytes ?? 0), 0);
  const depts      = new Set(videos.map(v => v.department)).size;

  const cards = [
    { label: 'Total Videos',  value: total,              sub: `${depts} department${depts !== 1 ? 's' : ''}`, color: 'bg-indigo-50 text-indigo-700' },
    { label: 'Ready',         value: ready,              sub: 'available to stream',                           color: 'bg-emerald-50 text-emerald-700' },
    { label: 'Storage Used',  value: formatBytes(storage), sub: 'across all videos',                          color: 'bg-slate-50 text-slate-700' },
  ] as const;

  return (
    <div className="grid grid-cols-3 gap-4 mb-6">
      {cards.map(({ label, value, sub, color }) => (
        <div key={label} className="bg-white rounded-2xl border border-slate-200 p-5">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">{label}</p>
          <p className={`text-2xl font-bold tabular-nums ${color.split(' ')[1]}`}>{value}</p>
          <p className="text-xs text-slate-400 mt-1">{sub}</p>
        </div>
      ))}
    </div>
  );
}
