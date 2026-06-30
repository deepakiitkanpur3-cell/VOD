'use client';

import { AlertCircle, Clock } from 'lucide-react';
import { type Video } from '@/lib/api';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function VideoPlayerClient({ video, streamToken }: { video: Video; streamToken?: string }) {
  const { status } = video;
  const streamUrl = streamToken
    ? `${BASE}/api/videos/${video.id}/stream?token=${encodeURIComponent(streamToken)}`
    : `${BASE}/api/videos/${video.id}/stream`;

  return (
    <section aria-label="Video player" className="space-y-4">
      {status === 'ready' && (
        <>
          <video
            src={streamUrl}
            controls
            className="w-full aspect-video rounded-2xl bg-black shadow-lg"
          />
          <h1 className="text-xl font-bold text-slate-900">{video.title}</h1>
          <p className="text-sm text-slate-500">{video.course} · {video.department} · {video.language}</p>
          {video.description && (
            <p className="text-sm text-slate-600 leading-relaxed">{video.description}</p>
          )}
        </>
      )}

      {status === 'transcoding' && (
        <>
          <div className="w-full aspect-video bg-slate-900 rounded-2xl flex flex-col items-center justify-center gap-4 shadow-lg">
            <span className="w-12 h-12 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-white font-semibold">Transcoding in progress…</p>
          </div>
          <h1 className="text-xl font-bold text-slate-900">{video.title}</h1>
        </>
      )}

      {status === 'error' && (
        <>
          <div className="w-full aspect-video bg-red-950/20 border border-red-200 rounded-2xl flex flex-col items-center justify-center gap-3">
            <AlertCircle className="w-12 h-12 text-red-400" />
            <p className="text-red-700 font-semibold">Transcoding failed</p>
          </div>
          <h1 className="text-xl font-bold text-slate-900">{video.title}</h1>
        </>
      )}

      {status === 'pending' && (
        <>
          <div className="w-full aspect-video bg-slate-100 border-2 border-dashed border-slate-300 rounded-2xl flex flex-col items-center justify-center gap-3">
            <Clock className="w-10 h-10 text-slate-400" />
            <p className="text-slate-700 font-semibold">Awaiting file upload</p>
          </div>
          <h1 className="text-xl font-bold text-slate-900">{video.title}</h1>
        </>
      )}
    </section>
  );
}
