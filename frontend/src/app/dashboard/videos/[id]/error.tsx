'use client';

import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';

export default function Error({ error }: { error: Error; reset: () => void }) {
  return (
    <div className="p-8 max-w-4xl">
      <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-700 text-sm mb-6 transition-colors">
        <ChevronLeft className="w-4 h-4" /> Dashboard
      </Link>
      <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm">
        {error.message || 'Video not found.'}
      </div>
    </div>
  );
}
