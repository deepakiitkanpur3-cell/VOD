"use client";

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Upload, Video, CheckCircle2, HardDrive, Search,
  Play, Clock, Loader2, AlertCircle, ChevronRight,
} from "lucide-react";
import { api, type Video as VideoType } from "@/lib/api";

type Filter = "all" | VideoType["status"];

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  });
}

function getThumbnailGradient(department: string): string {
  const d = department.toLowerCase();
  if (d.includes("computer")) return "from-indigo-500 to-blue-600";
  if (d.includes("physics"))  return "from-orange-400 to-rose-500";
  if (d.includes("math"))     return "from-emerald-400 to-teal-600";
  if (d.includes("electric")) return "from-amber-400 to-orange-500";
  if (d.includes("mech"))     return "from-slate-400 to-slate-600";
  return "from-violet-400 to-purple-600";
}

function StatusBadge({ status }: { status: VideoType["status"] }) {
  const map = {
    ready:       { label: "Ready",       classes: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
    transcoding: { label: "Transcoding", classes: "bg-amber-50  text-amber-700  border-amber-200",  icon: Loader2 },
    error:       { label: "Error",       classes: "bg-red-50    text-red-700    border-red-200",    icon: AlertCircle },
    pending:     { label: "Pending",     classes: "bg-slate-100 text-slate-500  border-slate-200",  icon: Clock },
  }[status];
  const Icon = map.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border ${map.classes}`}>
      <Icon className={`w-3 h-3 ${status === "transcoding" ? "animate-spin" : ""}`} />
      {map.label}
    </span>
  );
}

function VideoCard({ video, index }: { video: VideoType; index: number }) {
  const router = useRouter();
  const gradient = getThumbnailGradient(video.department);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => router.push(`/dashboard/videos/${video.id}`)}
      onKeyDown={(e) => e.key === "Enter" && router.push(`/dashboard/videos/${video.id}`)}
      className="group bg-white rounded-2xl border border-slate-200 overflow-hidden hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer animate-fade-up"
      style={{ animationDelay: `${index * 50}ms` }}
    >
      {/* Thumbnail */}
      <div className={`relative h-40 bg-gradient-to-br ${gradient} flex items-center justify-center`}>
        <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center group-hover:scale-110 transition-transform duration-200">
          <Play className="w-5 h-5 text-white fill-white ml-0.5" />
        </div>
        <div className="absolute top-3 left-3">
          <span className="px-2 py-0.5 bg-black/30 backdrop-blur-sm text-white text-xs font-mono font-bold rounded-md">
            {video.course}
          </span>
        </div>
        <div className="absolute top-3 right-3">
          <StatusBadge status={video.status} />
        </div>
      </div>

      {/* Body */}
      <div className="p-4">
        <h3 className="font-semibold text-slate-800 text-sm leading-snug line-clamp-2 mb-1 group-hover:text-indigo-600 transition-colors">
          {video.title}
        </h3>
        <p className="text-xs text-slate-400 mb-3">{video.department} · {video.language}</p>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <HardDrive className="w-3 h-3" />
            {video.file_size_bytes ? formatBytes(video.file_size_bytes) : "—"}
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <Clock className="w-3 h-3" />
            {formatDate(video.created_at)}
          </div>
        </div>
      </div>

      <div className="px-4 pb-3 flex justify-end">
        <span className="text-xs text-indigo-500 font-medium opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5">
          View details <ChevronRight className="w-3 h-3" />
        </span>
      </div>
    </div>
  );
}

function StatCard({
  label, value, icon: Icon, color, delay,
}: {
  label: string; value: string; icon: React.ElementType;
  color: string; delay: number;
}) {
  return (
    <div
      className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center gap-4 animate-fade-up"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${color}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-xs text-slate-500 font-medium">{label}</p>
        <p className="text-2xl font-bold text-slate-800 mt-0.5 tabular-nums">{value}</p>
      </div>
    </div>
  );
}

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all",        label: "All" },
  { key: "ready",      label: "Ready" },
  { key: "transcoding",label: "Transcoding" },
  { key: "pending",    label: "Pending" },
  { key: "error",      label: "Error" },
];

export default function DashboardPage() {
  const router = useRouter();
  const [videos, setVideos] = useState<VideoType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<Filter>("all");

  useEffect(() => {
    if (!localStorage.getItem("vod_user")) {
      router.replace("/login");
      return;
    }
    api.getVideos()
      .then(setVideos)
      .catch((err: Error) => {
        if (err.message.includes("401") || err.message.toLowerCase().includes("unauthorized")) {
          localStorage.removeItem("vod_user");
          router.replace("/login");
        } else {
          setError(err.message);
        }
      })
      .finally(() => setLoading(false));
  }, [router]);

  const filtered = useMemo(() => {
    let v = videos;
    if (activeFilter !== "all") v = v.filter((x) => x.status === activeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      v = v.filter(
        (x) => x.title.toLowerCase().includes(q) || x.course.toLowerCase().includes(q) || x.department.toLowerCase().includes(q)
      );
    }
    return v;
  }, [videos, activeFilter, search]);

  const totalStorage = videos.reduce((a, v) => a + (v.file_size_bytes ?? 0), 0);
  const readyCount = videos.filter((v) => v.status === "ready").length;
  const transcodingCount = videos.filter((v) => v.status === "transcoding").length;

  function countFor(f: Filter) {
    return f === "all" ? videos.length : videos.filter((v) => v.status === f).length;
  }

  return (
    <div className="p-8 max-w-7xl">
      {/* Header */}
      <div className="flex items-center justify-between mb-8 animate-fade-up">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Video Library</h1>
          <p className="text-slate-500 text-sm mt-0.5">
            {loading ? "Loading…" : `${videos.length} video${videos.length !== 1 ? "s" : ""} total`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Search videos…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-4 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent w-56 transition text-slate-900 placeholder:text-slate-400"
            />
          </div>
          <Link
            href="/upload/details"
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm rounded-xl transition shadow-sm"
          >
            <Upload className="w-4 h-4" />
            Upload Video
          </Link>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-4 mb-8">
        <StatCard label="Total Videos"  value={loading ? "…" : String(videos.length)} icon={Video}        color="bg-indigo-50 text-indigo-600" delay={0} />
        <StatCard label="Ready"          value={loading ? "…" : String(readyCount)}    icon={CheckCircle2} color="bg-emerald-50 text-emerald-600" delay={60} />
        <StatCard label="Transcoding"    value={loading ? "…" : String(transcodingCount)} icon={Loader2}  color="bg-amber-50 text-amber-600"   delay={120} />
        <StatCard label="Storage Used"   value={loading ? "…" : formatBytes(totalStorage)} icon={HardDrive} color="bg-slate-100 text-slate-500" delay={180} />
      </div>

      {/* Filter chips */}
      <div className="flex items-center gap-2 mb-6 animate-fade-up" style={{ animationDelay: "200ms" }}>
        {FILTERS.map(({ key, label }) => {
          const count = countFor(key);
          if (key !== "all" && count === 0) return null;
          return (
            <button
              key={key}
              onClick={() => setActiveFilter(key)}
              className={`px-3.5 py-1.5 rounded-full text-sm font-medium transition-all ${
                activeFilter === key
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:border-indigo-300 hover:text-indigo-600"
              }`}
            >
              {label}
              <span className={`ml-1.5 text-xs ${activeFilter === key ? "text-indigo-200" : "text-slate-400"}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Error */}
      {error && (
        <div className="mb-6 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-slate-200 overflow-hidden animate-pulse">
              <div className="h-40 bg-slate-100" />
              <div className="p-4 space-y-3">
                <div className="h-4 bg-slate-100 rounded-full w-3/4" />
                <div className="h-3 bg-slate-100 rounded-full w-1/2" />
                <div className="h-3 bg-slate-100 rounded-full w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mb-4">
            <Video className="w-7 h-7 text-slate-400" />
          </div>
          <p className="text-slate-700 font-semibold mb-1">
            {search || activeFilter !== "all" ? "No matching videos" : "No videos yet"}
          </p>
          <p className="text-slate-400 text-sm mb-6">
            {search || activeFilter !== "all"
              ? "Try a different search or filter"
              : "Upload your first lecture to get started"}
          </p>
          {!search && activeFilter === "all" && (
            <Link
              href="/upload/details"
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl transition shadow-sm"
            >
              Upload Video
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-4">
          {filtered.map((v, i) => (
            <VideoCard key={v.id} video={v} index={i} />
          ))}
        </div>
      )}
    </div>
  );
}
