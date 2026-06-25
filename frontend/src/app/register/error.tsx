'use client';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="h-screen flex flex-col items-center justify-center gap-4 bg-white px-8">
      <p className="text-red-600 text-sm font-medium">Something went wrong on this page.</p>
      <button
        onClick={reset}
        className="px-4 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-xl hover:bg-indigo-700 transition-colors"
      >
        Try again
      </button>
    </div>
  );
}
