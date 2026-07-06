'use client';

import { useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
} from 'recharts';
import { TrendingUp, Play, Clock, Eye, Trophy, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { api, type WatchTimeAnalytics, type WatchTimeDay, type TopVideo } from '@/lib/api';

// ── Helpers ────────────────────────────────────────────────────────────────

function fmtMinutes(min: number): string {
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

const THUMBNAIL_GRADIENTS = [
  'from-indigo-500 to-blue-600',
  'from-orange-400 to-rose-500',
  'from-emerald-400 to-teal-600',
  'from-amber-400 to-orange-500',
  'from-violet-400 to-purple-600',
];

function getThumbnailGradient(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return THUMBNAIL_GRADIENTS[Math.abs(hash) % THUMBNAIL_GRADIENTS.length];
}

const BAR_COLORS = ['#6366f1', '#818cf8', '#a5b4fc', '#c7d2fe', '#e0e7ff'];

// ── Custom tooltip ─────────────────────────────────────────────────────────

function WatchTooltip({ active, payload, label }: { active?: boolean; payload?: { value: number; payload: WatchTimeDay }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3.5 py-2.5 text-sm">
      <p className="text-slate-500 text-xs font-medium mb-1">{label}</p>
      <p className="font-bold text-indigo-600">{fmtMinutes(d.minutes)} watched</p>
      <p className="text-xs text-slate-400">{d.views} views</p>
    </div>
  );
}

// ── Per-video weekly chart — fetched client-side on expand ─────────────────

function VideoWeeklyChart({ videoId }: { videoId: string }) {
  const [data, setData] = useState<WatchTimeDay[]>([]);
  const [loading, setLoading] = useState(true);

  // Fetch when component mounts (only when expanded)
  useState(() => {
    api.getVideoWatchTime(videoId)
      .then(r => setData(r.weeklyWatchTime))
      .finally(() => setLoading(false));
  });

  if (loading) {
    return <div className="flex items-center justify-center h-28"><Loader2 className="w-5 h-5 text-slate-400 animate-spin" /></div>;
  }

  return (
    <ResponsiveContainer width="100%" height={120}>
      <BarChart data={data} margin={{ top: 4, right: 4, left: -28, bottom: 0 }} barCategoryGap="30%">
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
        <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} />
        <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip content={<WatchTooltip />} cursor={{ fill: '#f8fafc' }} />
        <Bar dataKey="minutes" radius={[4, 4, 0, 0]} maxBarSize={28} fill="#6366f1" />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ── Top 5 row with expand/collapse ────────────────────────────────────────

function TopVideoRow({ video, rank, token }: { video: TopVideo; rank: number; token?: string }) {
  const [expanded, setExpanded] = useState(false);
  const gradient = getThumbnailGradient(video.id);

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden">
      <div className="flex items-center gap-4 p-4">
        <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-bold" style={{ background: rank === 1 ? '#fef3c7' : rank === 2 ? '#f1f5f9' : '#f8fafc', color: rank === 1 ? '#d97706' : rank === 2 ? '#64748b' : '#94a3b8' }}>
          {rank}
        </div>
        <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${gradient} flex items-center justify-center shrink-0 relative overflow-hidden`}>
          {video.thumbnailPath ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={api.thumbnailUrl(video.id, token)} alt="" className="absolute inset-0 w-full h-full object-cover" />
          ) : null}
          <Play className="w-4 h-4 text-white fill-white relative" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-800 truncate">{video.title}</p>
        </div>
        <div className="flex items-center gap-6 shrink-0">
          <div className="text-right">
            <p className="text-sm font-bold text-slate-800 tabular-nums">{fmtMinutes(video.totalMinutes)}</p>
            <p className="text-xs text-slate-400">watch time</p>
          </div>
          <div className="text-right">
            <p className="text-sm font-bold text-slate-800 tabular-nums">{video.viewCount}</p>
            <p className="text-xs text-slate-400">views</p>
          </div>
          <button onClick={() => setExpanded(p => !p)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-600 border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-colors">
            Analytics
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="px-4 pb-4 border-t border-slate-100 pt-3 bg-slate-50">
          <p className="text-xs font-medium text-slate-500 mb-2">Weekly watch time · last 7 days</p>
          <VideoWeeklyChart videoId={video.id} />
        </div>
      )}
    </div>
  );
}

// ── Most watched today ─────────────────────────────────────────────────────

function MostWatchedCard({ video, token }: { video: TopVideo; token?: string }) {
  const gradient = getThumbnailGradient(video.id);
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6">
      <div className="flex items-center gap-2 mb-4">
        <Trophy className="w-4 h-4 text-amber-500" />
        <h2 className="font-semibold text-slate-800">Most Watched Today</h2>
      </div>
      <div className={`w-full h-32 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center mb-4 relative overflow-hidden`}>
        {video.thumbnailPath ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={api.thumbnailUrl(video.id, token)} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : null}
        <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center relative">
          <Play className="w-5 h-5 text-white fill-white ml-0.5" />
        </div>
      </div>
      <p className="font-semibold text-slate-800 text-sm leading-snug mb-4 line-clamp-2">{video.title}</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-slate-50 rounded-xl p-3 text-center">
          <div className="flex items-center justify-center gap-1 mb-1">
            <Eye className="w-3.5 h-3.5 text-indigo-500" />
            <span className="text-xs text-slate-500">Views today</span>
          </div>
          <p className="text-xl font-bold text-slate-800 tabular-nums">{video.viewCount}</p>
        </div>
        <div className="bg-slate-50 rounded-xl p-3 text-center">
          <div className="flex items-center justify-center gap-1 mb-1">
            <Clock className="w-3.5 h-3.5 text-indigo-500" />
            <span className="text-xs text-slate-500">Watch time</span>
          </div>
          <p className="text-xl font-bold text-slate-800 tabular-nums">{fmtMinutes(video.totalMinutes)}</p>
        </div>
      </div>
    </div>
  );
}

// ── Main client component — receives initial data from the ISR server page ─

export default function AnalyticsClient({
  initialData,
  errorMessage,
  token,
}: {
  initialData: WatchTimeAnalytics | null;
  errorMessage?: string;
  token?: string;
}) {
  if (errorMessage || !initialData) {
    return (
      <div className="p-8 max-w-4xl">
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm">
          {errorMessage || 'Failed to load analytics'}
        </div>
      </div>
    );
  }

  const totalWeeklyMinutes = initialData.weeklyWatchTime.reduce((s, d) => s + d.minutes, 0);
  const totalWeeklyViews   = initialData.weeklyWatchTime.reduce((s, d) => s + d.views, 0);

  return (
    <div className="p-8 max-w-7xl animate-fade-up">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Analytics</h1>
          <p className="text-slate-500 text-sm mt-0.5">Watch time &amp; engagement · last 7 days</p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 text-indigo-600 text-xs font-semibold rounded-full border border-indigo-100">
          <TrendingUp className="w-3.5 h-3.5" /> Live data
        </span>
      </div>

      {/* Weekly bar chart */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 mb-6">
        <div className="flex items-start justify-between mb-6">
          <div>
            <h2 className="font-semibold text-slate-800">Weekly Watch Time</h2>
            <p className="text-xs text-slate-400 mt-0.5">Total minutes streamed per day · last 7 days</p>
          </div>
          <div className="flex items-center gap-6 text-right">
            <div>
              <p className="text-2xl font-bold text-slate-800 tabular-nums">{fmtMinutes(totalWeeklyMinutes)}</p>
              <p className="text-xs text-slate-400">this week</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-slate-800 tabular-nums">{totalWeeklyViews.toLocaleString()}</p>
              <p className="text-xs text-slate-400">total views</p>
            </div>
          </div>
        </div>
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={initialData.weeklyWatchTime} margin={{ top: 4, right: 4, left: -20, bottom: 0 }} barCategoryGap="35%">
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#94a3b8' }} tickLine={false} axisLine={false} />
            <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={v => `${v}m`} />
            <Tooltip content={<WatchTooltip />} cursor={{ fill: '#f8fafc' }} />
            <Bar dataKey="minutes" radius={[6, 6, 0, 0]} maxBarSize={56}>
              {initialData.weeklyWatchTime.map((_, i) => (
                <Cell key={i} fill={BAR_COLORS[Math.min(i, BAR_COLORS.length - 1)]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Top 5 + most watched today */}
      <div className="grid grid-cols-3 gap-6">
        <div className="col-span-2 bg-white rounded-2xl border border-slate-200 p-6">
          <div className="mb-5">
            <h2 className="font-semibold text-slate-800">Top 5 Videos by Watch Time</h2>
            <p className="text-xs text-slate-400 mt-0.5">Click Analytics to see weekly breakdown per video</p>
          </div>
          <div className="flex flex-col gap-3">
            {initialData.topVideos.map((video, i) => (
              <TopVideoRow key={video.id} video={video} rank={i + 1} token={token} />
            ))}
            {initialData.topVideos.length === 0 && (
              <p className="text-sm text-slate-400 text-center py-8">No watch data yet.</p>
            )}
          </div>
        </div>
        <div>
          {initialData.mostWatchedToday ? (
            <MostWatchedCard video={initialData.mostWatchedToday} token={token} />
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col items-center justify-center h-full text-center">
              <Trophy className="w-8 h-8 text-slate-300 mb-3" />
              <p className="text-sm text-slate-500 font-medium">No views today yet</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
