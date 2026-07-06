'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Play, Clock, CheckCircle2, AlertCircle, Loader2, Search } from 'lucide-react';
import { api, type Video } from '@/lib/api';

type Tab = 'all' | 'ready' | 'transcoding' | 'pending';

const STATUS_CONFIG = {
  ready:       { label: 'Ready',       Icon: CheckCircle2, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  transcoding: { label: 'Transcoding', Icon: Loader2,      cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  error:       { label: 'Error',       Icon: AlertCircle,  cls: 'bg-red-50 text-red-700 border-red-200' },
  pending:     { label: 'Pending',     Icon: Clock,        cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const THUMBNAIL_GRADIENTS = [
  'from-indigo-500 to-blue-600',
  'from-orange-400 to-rose-500',
  'from-emerald-400 to-teal-600',
  'from-amber-400 to-orange-500',
  'from-violet-400 to-purple-600',
];

function getThumbnailGradient(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return THUMBNAIL_GRADIENTS[Math.abs(hash) % THUMBNAIL_GRADIENTS.length];
}

function VideoCard({ video, token }: { video: Video; token?: string }) {
  const { label, Icon, cls } = STATUS_CONFIG[video.status];
  const gradient = getThumbnailGradient(video.id);

  return (
    <Link href={`/dashboard/videos/${video.id}`} className="group block bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-indigo-300 hover:shadow-md transition-all duration-150">
      <div className={`h-32 bg-gradient-to-br ${gradient} flex items-center justify-center relative overflow-hidden`}>
        {video.thumbnail_path ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={api.thumbnailUrl(video.id, token)} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : null}
        <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center group-hover:scale-105 transition-transform duration-200 relative">
          <Play className="w-5 h-5 text-white fill-white ml-0.5" />
        </div>
      </div>
      <div className="p-4">
        <p className="text-sm font-semibold text-slate-800 leading-snug line-clamp-2 mb-3">{video.title}</p>
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${cls}`}>
          <Icon className={`w-3 h-3 ${video.status === 'transcoding' ? 'animate-spin' : ''}`} />
          {label}
        </span>
      </div>
    </Link>
  );
}

export function VideoGrid({ videos, errorMessage, token }: { videos: Video[]; errorMessage?: string; token?: string }) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Tab>('all');

  if (errorMessage) {
    return (
      <div role="alert" className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm">
        {errorMessage}
      </div>
    );
  }

  const filtered = videos.filter(v => {
    if (tab !== 'all' && v.status !== tab) return false;
    if (search && !v.title.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const tabs: { key: Tab; label: string }[] = [
    { key: 'all',         label: `All (${videos.length})` },
    { key: 'ready',       label: `Ready (${videos.filter(v => v.status === 'ready').length})` },
    { key: 'transcoding', label: `Transcoding (${videos.filter(v => v.status === 'transcoding').length})` },
    { key: 'pending',     label: `Pending (${videos.filter(v => v.status === 'pending').length})` },
  ];

  return (
    <div>
      {/* Search + tabs */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 mb-5">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          <input
            type="search"
            placeholder="Search by title…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
          {tabs.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${tab === key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Play className="w-10 h-10 mb-3 opacity-30" />
          <p className="text-sm font-medium">No videos yet</p>
          <p className="text-xs mt-1">Upload your first lecture to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map(v => <VideoCard key={v.id} video={v} token={token} />)}
        </div>
      )}
    </div>
  );
}
