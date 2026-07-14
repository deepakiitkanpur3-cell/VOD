// SSR Server Component — auth via cookies(), data fetched server-side
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { StatCards } from './_components/StatCards';
import { VideoGrid } from './_components/VideoGrid';

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token');
  if (!token) redirect('/login');

  let videos: Awaited<ReturnType<typeof api.getVideos>> = [];
  let fetchError = '';
  try {
    videos = await api.getVideos(token.value);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to load videos';
    if (msg.includes('401')) redirect('/login');
    fetchError = msg;
  }

  // One org-scoped media token for the whole grid — per-video tokens would cost a
  // round-trip per card. Best-effort: thumbnails are decorative, so a failed mint
  // should degrade to placeholder tiles rather than take down the dashboard.
  const mediaToken = await api.mediaToken(token.value).catch(() => undefined);

  return (
    <div className="p-8 max-w-7xl">
      <div className="flex items-center justify-between mb-6 dashboard-header">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
          <p className="text-slate-500 text-sm mt-0.5">
            {videos.length} video{videos.length !== 1 ? 's' : ''} in your library
          </p>
        </div>
        <Link
          href="/upload/details"
          className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm rounded-xl transition shadow-sm"
        >
          <Upload className="w-4 h-4" />
          Upload Video
        </Link>
      </div>

      <StatCards videos={videos} />

      <h2 className="text-base font-semibold text-slate-800 mb-4">Video Library</h2>

      {/* VideoGrid is a Client Component — handles search/filter state in the browser */}
      <VideoGrid videos={videos} errorMessage={fetchError} token={mediaToken} />
    </div>
  );
}
