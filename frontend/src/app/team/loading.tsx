export default function Loading() {
  return (
    <div className="p-8 max-w-4xl animate-pulse">
      <div className="flex items-center justify-between mb-8">
        <div>
          <div className="h-7 w-16 bg-slate-200 rounded-lg mb-2" />
          <div className="h-4 w-48 bg-slate-100 rounded" />
        </div>
        <div className="h-10 w-32 bg-slate-200 rounded-xl" />
      </div>
      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="flex items-center gap-4 px-6 py-4">
            <div className="w-10 h-10 rounded-full bg-slate-200" />
            <div className="flex-1">
              <div className="h-4 w-40 bg-slate-200 rounded mb-1.5" />
              <div className="h-3 w-24 bg-slate-100 rounded" />
            </div>
            <div className="h-6 w-16 bg-slate-100 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
