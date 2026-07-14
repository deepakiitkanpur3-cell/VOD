// SSR Server Component — fetches video server-side, no localStorage
import { cookies } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { api, type Video } from '@/lib/api';
import VideoPlayerClient from './_components/VideoPlayerClient';

export default async function VideoDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const cookieStore = await cookies();
  const token = cookieStore.get('vod_token');
  if (!token) redirect('/login');

  const { id } = await params;
  let video: Video;
  try {
    video = await api.getVideo(id, token.value);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('401')) redirect('/login');
    notFound();
  }

  // Best-effort — a failed view-count fetch shouldn't block the player from rendering
  const totalViews = await api.getVideoWatchTime(id, token.value)
    .then(r => r.totalViews)
    .catch(() => 0);

  // The <video> URL carries a media token pinned to this one video, never the
  // access token — see api.mediaToken(). Not best-effort: without it there's
  // nothing to play, so let a failure surface rather than render a dead player.
  const streamToken = await api.mediaToken(token.value, id);

  return (
    <div className="p-8 max-w-3xl animate-fade-up">
      <nav className="flex items-center gap-2 text-sm mb-6">
        <Link href="/dashboard" className="text-slate-400 hover:text-indigo-600 transition-colors flex items-center gap-1">
          <ChevronLeft className="w-4 h-4" /> Dashboard
        </Link>
        <span className="text-slate-300">/</span>
        <span className="text-slate-600 font-medium truncate max-w-xs">{video!.title}</span>
      </nav>

      <VideoPlayerClient video={video!} streamToken={streamToken} totalViews={totalViews} />
    </div>
  );
}
