'use client';

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="p-8 max-w-4xl">
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm flex items-start justify-between gap-4">
        <p>{error.message || 'Something went wrong loading the team page.'}</p>
        <button onClick={reset} className="shrink-0 px-3 py-1.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 transition-colors">
          Retry
        </button>
      </div>
    </div>
  );
}
