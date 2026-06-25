export default function Loading() {
  return (
    <div className="p-8 max-w-5xl animate-pulse">
      <div className="h-4 w-24 bg-slate-200 rounded mb-6" />
      <div className="grid grid-cols-3 gap-6">
        <div className="col-span-2 space-y-5">
          <div className="w-full aspect-video bg-slate-200 rounded-2xl" />
          <div className="h-6 w-3/4 bg-slate-200 rounded" />
          <div className="h-24 bg-slate-100 rounded-2xl" />
        </div>
        <div className="space-y-4">
          <div className="h-64 bg-slate-100 rounded-2xl" />
          <div className="h-20 bg-slate-100 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
