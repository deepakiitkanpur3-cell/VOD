export default function Loading() {
  return (
    <div className="p-8 max-w-7xl animate-pulse">
      <div className="flex items-center justify-between mb-8">
        <div>
          <div className="h-7 w-28 bg-slate-200 rounded-lg mb-2" />
          <div className="h-4 w-52 bg-slate-100 rounded" />
        </div>
        <div className="h-8 w-24 bg-slate-100 rounded-full" />
      </div>
      <div className="h-72 bg-slate-100 rounded-2xl mb-6" />
      <div className="grid grid-cols-3 gap-6">
        <div className="col-span-2 h-96 bg-slate-100 rounded-2xl" />
        <div className="h-96 bg-slate-100 rounded-2xl" />
      </div>
    </div>
  );
}
