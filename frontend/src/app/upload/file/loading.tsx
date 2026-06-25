export default function Loading() {
  return (
    <div className="p-8 max-w-2xl animate-pulse">
      <div className="h-4 w-28 bg-slate-200 rounded mb-6" />
      <div className="flex items-center mb-10">
        <div className="w-8 h-8 rounded-full bg-emerald-200" />
        <div className="flex-1 mx-4 h-px bg-indigo-200" />
        <div className="w-8 h-8 rounded-full bg-indigo-200" />
      </div>
      <div className="h-7 w-44 bg-slate-200 rounded mb-2" />
      <div className="h-4 w-64 bg-slate-100 rounded mb-5" />
      <div className="h-16 bg-indigo-50 rounded-2xl mb-5" />
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="h-48 bg-slate-100 rounded-xl mb-5" />
        <div className="h-12 bg-indigo-100 rounded-xl" />
      </div>
    </div>
  );
}
