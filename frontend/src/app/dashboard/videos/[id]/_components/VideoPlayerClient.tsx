'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Clock, Eye, Pencil, Trash2, Check } from 'lucide-react';
import { api, type Video } from '@/lib/api';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const FLUSH_INTERVAL_MS = 15_000;

// Tracks watched seconds off the <video> element's own clock (timeupdate deltas),
// not wall-clock time, so paused/backgrounded tabs don't inflate watch time.
// Seeks are ignored (delta is only counted when it's a small forward step).
function useWatchTimeTracking(videoId: string, videoRef: React.RefObject<HTMLVideoElement | null>) {
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const lastTimeRef = { current: 0 };
    const pendingRef = { current: 0 };

    const flush = () => {
      if (pendingRef.current >= 1) {
        api.recordView(videoId, pendingRef.current);
        pendingRef.current = 0;
      }
    };

    const onPlay = () => { lastTimeRef.current = el.currentTime; };
    const onSeeking = () => { lastTimeRef.current = el.currentTime; };
    const onTimeUpdate = () => {
      const delta = el.currentTime - lastTimeRef.current;
      // Only count small forward steps — filters out seeks/loops without a 'seeking' event
      if (delta > 0 && delta < 2) pendingRef.current += delta;
      lastTimeRef.current = el.currentTime;
    };
    const onPauseOrEnd = () => flush();

    el.addEventListener('play', onPlay);
    el.addEventListener('seeking', onSeeking);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('pause', onPauseOrEnd);
    el.addEventListener('ended', onPauseOrEnd);

    const interval = setInterval(flush, FLUSH_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      flush();
      el.removeEventListener('play', onPlay);
      el.removeEventListener('seeking', onSeeking);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('pause', onPauseOrEnd);
      el.removeEventListener('ended', onPauseOrEnd);
    };
  }, [videoId, videoRef]);
}

const INPUT_BASE = 'w-full px-3.5 py-2 text-sm border rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition text-slate-900 placeholder:text-slate-400 bg-white border-slate-200 hover:border-slate-300';

function EditForm({ video, onCancel, onSaved }: { video: Video; onCancel: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    title: video.title,
    course: video.course,
    department: video.department,
    description: video.description ?? '',
    language: video.language,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function field(key: keyof typeof form, value: string) {
    setForm(f => ({ ...f, [key]: value }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!form.title.trim() || !form.course.trim() || !form.department.trim()) {
      setError('Title, course code, and department are required.');
      return;
    }
    setSaving(true);
    try {
      await api.updateVideo(video.id, {
        title: form.title.trim(),
        course: form.course.trim().toUpperCase(),
        department: form.department.trim(),
        description: form.description.trim(),
        language: form.language,
      });
      onSaved();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update video');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
      {error && (
        <div role="alert" className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      <div>
        <label htmlFor="edit-title" className="block text-sm font-medium text-slate-700 mb-1.5">Video Title</label>
        <input id="edit-title" type="text" value={form.title} onChange={e => field('title', e.target.value)} maxLength={200} className={INPUT_BASE} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="edit-course" className="block text-sm font-medium text-slate-700 mb-1.5">Course Code</label>
          <input id="edit-course" type="text" value={form.course} onChange={e => field('course', e.target.value)} maxLength={20} className={`${INPUT_BASE} uppercase font-mono`} />
        </div>
        <div>
          <label htmlFor="edit-department" className="block text-sm font-medium text-slate-700 mb-1.5">Department</label>
          <input id="edit-department" type="text" value={form.department} onChange={e => field('department', e.target.value)} maxLength={100} className={INPUT_BASE} />
        </div>
      </div>

      <div>
        <label htmlFor="edit-description" className="block text-sm font-medium text-slate-700 mb-1.5">Description</label>
        <textarea id="edit-description" value={form.description} onChange={e => field('description', e.target.value)} rows={3} maxLength={2000} className={`${INPUT_BASE} resize-none leading-relaxed`} />
      </div>

      <div>
        <label htmlFor="edit-language" className="block text-sm font-medium text-slate-700 mb-1.5">Language</label>
        <select id="edit-language" value={form.language} onChange={e => field('language', e.target.value)} className={`${INPUT_BASE} appearance-none cursor-pointer`}>
          <option>English</option>
          <option>Hindi</option>
          <option>English + Hindi</option>
        </select>
      </div>

      <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
        <button type="submit" disabled={saving} className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-sm font-semibold rounded-xl transition-colors">
          {saving ? <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          Save changes
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-800 rounded-xl transition-colors">
          Cancel
        </button>
      </div>
    </form>
  );
}

function DeleteControl({ videoId }: { videoId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function handleDelete() {
    setDeleting(true);
    setError('');
    try {
      await api.deleteVideo(videoId);
      router.push('/dashboard');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete video');
      setDeleting(false);
      setConfirming(false);
    }
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-600">Delete this video?</span>
        <button
          onClick={handleDelete}
          disabled={deleting}
          className="flex items-center gap-1 px-2.5 py-1 bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white text-xs font-semibold rounded-lg transition-colors"
        >
          {deleting && <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />}
          Yes, delete
        </button>
        <button onClick={() => setConfirming(false)} disabled={deleting} className="px-2.5 py-1 text-xs font-medium text-slate-500 hover:text-slate-700 rounded-lg transition-colors">
          Cancel
        </button>
        {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
      </div>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 border border-red-200 rounded-lg hover:bg-red-50 transition-colors"
    >
      <Trash2 className="w-3.5 h-3.5" /> Delete
    </button>
  );
}

export default function VideoPlayerClient({ video, streamToken, totalViews = 0 }: { video: Video; streamToken?: string; totalViews?: number }) {
  const router = useRouter();
  const { status } = video;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [editing, setEditing] = useState(false);
  const streamUrl = streamToken
    ? `${BASE}/api/videos/${video.id}/stream?token=${encodeURIComponent(streamToken)}`
    : `${BASE}/api/videos/${video.id}/stream`;

  useWatchTimeTracking(video.id, videoRef);

  return (
    <section aria-label="Video player" className="space-y-4">
      {!editing && (
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-sm text-slate-500">
            <Eye className="w-4 h-4" /> {totalViews.toLocaleString()} view{totalViews === 1 ? '' : 's'}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setEditing(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-600 border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit
            </button>
            <DeleteControl videoId={video.id} />
          </div>
        </div>
      )}

      {editing ? (
        <EditForm
          video={video}
          onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); router.refresh(); }}
        />
      ) : (
        <>
          {status === 'ready' && (
            <>
              <video
                ref={videoRef}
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
        </>
      )}
    </section>
  );
}
