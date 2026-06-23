"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import {
  ChevronLeft, Play, Clock, HardDrive, Globe,
  BookOpen, Building2, Loader2, AlertCircle, CheckCircle2,
  CalendarDays, Film,
} from "lucide-react";
import { api, type Video } from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric", month: "long", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function getThumbnailGradient(department: string): string {
  const d = department.toLowerCase();
  if (d.includes("computer")) return "from-indigo-500 to-blue-600";
  if (d.includes("physics"))  return "from-orange-400 to-rose-500";
  if (d.includes("math"))     return "from-emerald-400 to-teal-600";
  if (d.includes("electric")) return "from-amber-400 to-orange-500";
  return "from-violet-400 to-purple-600";
}

function PlayerArea({ status, department }: { status: Video["status"]; department: string }) {
  const gradient = getThumbnailGradient(department);

  if (status === "ready") {
    return (
      <div className={`relative w-full aspect-video bg-gradient-to-br ${gradient} rounded-2xl overflow-hidden flex items-center justify-center group shadow-lg`}>
        <div className="absolute inset-0 bg-black/20" />
        <div className="relative flex flex-col items-center gap-3">
          <div className="w-20 h-20 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center border border-white/30 group-hover:scale-105 transition-transform duration-300 shadow-xl">
            <Play className="w-8 h-8 text-white fill-white ml-1" />
          </div>
          <div className="text-center">
            <p className="text-white font-semibold text-sm">HLS stream ready</p>
            <p className="text-white/60 text-xs mt-0.5">Adaptive multi-quality playback</p>
          </div>
        </div>
        {/* Quality badges */}
        <div className="absolute bottom-4 right-4 flex gap-1.5">
          {["360p", "720p", "1080p"].map((q) => (
            <span key={q} className="px-2 py-0.5 bg-black/40 backdrop-blur-sm text-white/90 text-xs rounded-md font-mono">
              {q}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (status === "transcoding") {
    return (
      <div className="w-full aspect-video bg-slate-900 rounded-2xl flex flex-col items-center justify-center gap-5 shadow-lg">
        <div className="relative">
          <div className="w-16 h-16 rounded-full border-4 border-amber-500/30 border-t-amber-500 animate-spin" />
          <Film className="absolute inset-0 m-auto w-6 h-6 text-amber-400" />
        </div>
        <div className="text-center">
          <p className="text-white font-semibold">Transcoding in progress</p>
          <p className="text-slate-400 text-sm mt-1">Generating 360p · 480p · 720p · 1080p renditions</p>
        </div>
        <div className="w-64 h-1.5 bg-slate-700 rounded-full overflow-hidden">
          <div className="h-full bg-gradient-to-r from-amber-400 to-amber-500 rounded-full animate-pulse" style={{ width: "65%" }} />
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="w-full aspect-video bg-red-950/20 border border-red-200 rounded-2xl flex flex-col items-center justify-center gap-3">
        <AlertCircle className="w-12 h-12 text-red-400" />
        <div className="text-center">
          <p className="text-red-700 font-semibold">Transcoding failed</p>
          <p className="text-red-500/80 text-sm">Please re-upload the source file</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full aspect-video bg-slate-100 border-2 border-dashed border-slate-300 rounded-2xl flex flex-col items-center justify-center gap-3">
      <div className="w-14 h-14 rounded-full bg-slate-200 flex items-center justify-center">
        <Clock className="w-6 h-6 text-slate-400" />
      </div>
      <div className="text-center">
        <p className="text-slate-700 font-semibold">Awaiting file upload</p>
        <p className="text-slate-400 text-sm">Upload the source file to begin transcoding</p>
      </div>
    </div>
  );
}

const STATUS_CONFIG = {
  ready:       { label: "Ready",       color: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
  transcoding: { label: "Transcoding", color: "bg-amber-50 text-amber-700 border-amber-200",       icon: Loader2 },
  error:       { label: "Error",       color: "bg-red-50 text-red-700 border-red-200",             icon: AlertCircle },
  pending:     { label: "Pending",     color: "bg-slate-100 text-slate-600 border-slate-200",      icon: Clock },
};

export default function VideoDetailPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const [video, setVideo] = useState<Video | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!localStorage.getItem("vod_user")) {
      router.replace("/login");
      return;
    }
    api.getVideo(id)
      .then(setVideo)
      .catch((err: Error) => {
        if (err.message.includes("401")) {
          localStorage.removeItem("vod_user");
          router.replace("/login");
        } else {
          setError(err.message);
        }
      })
      .finally(() => setLoading(false));
  }, [id, router]);

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="p-8 max-w-4xl">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-700 text-sm mb-6 transition-colors">
          <ChevronLeft className="w-4 h-4" /> Dashboard
        </Link>
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-red-700 text-sm">
          {error || "Video not found"}
        </div>
      </div>
    );
  }

  const status = STATUS_CONFIG[video.status];
  const StatusIcon = status.icon;

  return (
    <div className="p-8 max-w-5xl animate-fade-up">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm mb-6">
        <Link href="/dashboard" className="text-slate-400 hover:text-indigo-600 transition-colors flex items-center gap-1">
          <ChevronLeft className="w-4 h-4" /> Dashboard
        </Link>
        <span className="text-slate-300">/</span>
        <span className="text-slate-600 font-medium truncate max-w-xs">{video.title}</span>
      </nav>

      <div className="grid grid-cols-3 gap-6">
        {/* Left column — player + description */}
        <div className="col-span-2 space-y-5">
          <PlayerArea status={video.status} department={video.department} />

          {/* Title + status */}
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-xl font-bold text-slate-900 leading-snug">{video.title}</h1>
            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border shrink-0 ${status.color}`}>
              <StatusIcon className={`w-3.5 h-3.5 ${video.status === "transcoding" ? "animate-spin" : ""}`} />
              {status.label}
            </span>
          </div>

          {/* Description */}
          {video.description ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Description</p>
              <p className="text-sm text-slate-600 leading-relaxed">{video.description}</p>
            </div>
          ) : (
            <div className="bg-slate-50 rounded-2xl border border-dashed border-slate-200 p-5 text-center">
              <p className="text-sm text-slate-400">No description provided</p>
            </div>
          )}
        </div>

        {/* Right column — metadata */}
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-4">Details</p>
            <div className="space-y-4">
              {[
                { icon: BookOpen,    label: "Course",     value: video.course },
                { icon: Building2,   label: "Department", value: video.department },
                { icon: Globe,       label: "Language",   value: video.language },
                { icon: HardDrive,   label: "File size",  value: video.file_size_bytes ? formatBytes(video.file_size_bytes) : "—" },
                { icon: CalendarDays,label: "Uploaded",   value: formatDate(video.created_at) },
              ].map(({ icon: Icon, label, value }) => (
                <div key={label} className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-400 font-medium">{label}</p>
                    <p className="text-sm font-semibold text-slate-700 mt-0.5">{value}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Source file */}
          {video.original_filename && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Source File</p>
              <div className="flex items-center gap-2.5 bg-slate-50 rounded-xl px-3 py-2.5">
                <Film className="w-4 h-4 text-slate-400 shrink-0" />
                <p className="text-xs text-slate-600 font-mono truncate">{video.original_filename}</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
