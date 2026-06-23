"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import Link from "next/link";
import {
  ChevronLeft, Play, Clock, HardDrive, Globe,
  BookOpen, Building2, Loader2, AlertCircle, CheckCircle2,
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

function PlayerArea({ status }: { status: Video["status"] }) {
  if (status === "ready") {
    return (
      <div className="relative w-full aspect-video bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center group">
        <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900" />
        <div className="relative flex flex-col items-center gap-3 text-center px-8">
          <div className="w-16 h-16 rounded-full bg-blue-600/90 flex items-center justify-center shadow-lg group-hover:bg-blue-500 transition-colors">
            <Play className="w-7 h-7 text-white fill-white ml-1" />
          </div>
          <p className="text-slate-300 text-sm font-medium">HLS stream ready</p>
          <p className="text-slate-500 text-xs">Playback integration coming in next sprint</p>
        </div>
      </div>
    );
  }

  if (status === "transcoding") {
    return (
      <div className="w-full aspect-video bg-slate-900 rounded-xl flex flex-col items-center justify-center gap-4">
        <Loader2 className="w-10 h-10 text-amber-400 animate-spin" />
        <div className="text-center">
          <p className="text-white font-semibold">Transcoding in progress</p>
          <p className="text-slate-400 text-sm mt-1">
            Generating 360p / 480p / 720p / 1080p renditions…
          </p>
        </div>
        <div className="w-64 h-1.5 bg-slate-700 rounded-full overflow-hidden">
          <div className="h-full w-2/3 bg-amber-400 rounded-full animate-pulse" />
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="w-full aspect-video bg-red-950/40 rounded-xl flex flex-col items-center justify-center gap-3">
        <AlertCircle className="w-10 h-10 text-red-400" />
        <p className="text-white font-semibold">Transcoding failed</p>
        <p className="text-slate-400 text-sm">Please re-upload the source file</p>
      </div>
    );
  }

  return (
    <div className="w-full aspect-video bg-slate-900 rounded-xl flex flex-col items-center justify-center gap-3">
      <Clock className="w-10 h-10 text-slate-500" />
      <p className="text-white font-semibold">Awaiting file upload</p>
      <p className="text-slate-400 text-sm">Upload the source file to begin transcoding</p>
    </div>
  );
}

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
      <div className="p-8">
        <Link href="/dashboard" className="flex items-center gap-1 text-slate-400 hover:text-slate-700 text-sm mb-6">
          <ChevronLeft className="w-4 h-4" /> Back to Dashboard
        </Link>
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-red-700 text-sm">
          {error || "Video not found"}
        </div>
      </div>
    );
  }

  const statusConfig = {
    ready:       { label: "Ready",       color: "bg-emerald-50 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
    transcoding: { label: "Transcoding", color: "bg-amber-50 text-amber-700 border-amber-200",       icon: Loader2 },
    error:       { label: "Error",       color: "bg-red-50 text-red-700 border-red-200",             icon: AlertCircle },
    pending:     { label: "Pending",     color: "bg-slate-100 text-slate-600 border-slate-200",      icon: Clock },
  }[video.status];

  const StatusIcon = statusConfig.icon;

  const meta = [
    { icon: BookOpen,   label: "Course",     value: video.course },
    { icon: Building2,  label: "Department", value: video.department },
    { icon: Globe,      label: "Language",   value: video.language },
    { icon: HardDrive,  label: "File size",  value: video.file_size_bytes ? formatBytes(video.file_size_bytes) : "—" },
    { icon: Clock,      label: "Uploaded",   value: formatDate(video.created_at) },
  ];

  return (
    <div className="p-8 max-w-4xl">
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-700 text-sm mb-6 transition-colors"
      >
        <ChevronLeft className="w-4 h-4" /> Back to Dashboard
      </Link>

      <div className="flex items-start justify-between mb-6">
        <div className="flex-1 min-w-0 pr-4">
          <h1 className="text-2xl font-bold text-slate-800 leading-tight">{video.title}</h1>
          {video.description && (
            <p className="text-slate-500 text-sm mt-2 leading-relaxed">{video.description}</p>
          )}
        </div>
        <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border shrink-0 ${statusConfig.color}`}>
          <StatusIcon className="w-3.5 h-3.5" />
          {statusConfig.label}
        </span>
      </div>

      <PlayerArea status={video.status} />

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {meta.map(({ icon: Icon, label, value }) => (
          <div key={label} className="bg-white border border-slate-200 rounded-xl px-4 py-3.5 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-slate-50 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-slate-400" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-400 font-medium">{label}</p>
              <p className="text-sm font-semibold text-slate-700 truncate">{value}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
