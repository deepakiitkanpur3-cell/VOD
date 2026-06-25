export default function Loading() {
  return (
    <div className="p-8 max-w-7xl animate-pulse">
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="h-7 w-32 bg-slate-200 rounded-lg mb-2" />
          <div className="h-4 w-40 bg-slate-100 rounded" />
        </div>
        <div className="h-9 w-32 bg-slate-200 rounded-xl" />
      </div>
      <div className="grid grid-cols-3 gap-4 mb-6">
        {[0, 1, 2].map(i => <div key={i} className="h-24 bg-slate-100 rounded-2xl" />)}
      </div>
      <div className="h-5 w-28 bg-slate-200 rounded mb-4" />
      <div className="grid grid-cols-4 gap-4">
        {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <div key={i} className="h-52 bg-slate-100 rounded-2xl" />)}
      </div>
    </div>
  );
}
