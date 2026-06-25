export default function Loading() {
  return (
    <div className="p-8 max-w-2xl animate-pulse">
      <div className="h-4 w-24 bg-slate-200 rounded mb-6" />
      <div className="flex items-center mb-10">
        <div className="w-8 h-8 rounded-full bg-slate-200" />
        <div className="flex-1 mx-4 h-px bg-slate-200" />
        <div className="w-8 h-8 rounded-full bg-slate-100" />
      </div>
      <div className="h-7 w-40 bg-slate-200 rounded mb-2" />
      <div className="h-4 w-60 bg-slate-100 rounded mb-7" />
      <div className="bg-white rounded-2xl border border-slate-200 p-7 space-y-6">
        {[0, 1, 2, 3].map(i => <div key={i} className="h-12 bg-slate-100 rounded-xl" />)}
        <div className="h-12 bg-indigo-100 rounded-xl" />
      </div>
    </div>
  );
}
