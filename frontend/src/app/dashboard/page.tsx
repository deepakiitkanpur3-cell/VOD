"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Upload, Video, Eye, HardDrive } from "lucide-react";
import { api, type Video as VideoType } from "@/lib/api";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  });
}

function StatusBadge({ status }: { status: VideoType["status"] }) {
  const styles: Record<VideoType["status"], string> = {
    ready:       "bg-emerald-50 text-emerald-700",
    transcoding: "bg-amber-50 text-amber-700",
    error:       "bg-red-50 text-red-700",
    pending:     "bg-slate-100 text-slate-500",
  };
  return (
    <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${styles[status]}`}>
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [videos, setVideos] = useState<VideoType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  async function handleLogout() {
    await api.logout();
    router.push("/login");
  }

  const totalStorage = videos.reduce((acc, v) => acc + (v.file_size_bytes ?? 0), 0);
  const readyCount = videos.filter((v) => v.status === "ready").length;

  const stats = [
    { label: "Total Videos",  value: loading ? "…" : String(videos.length), icon: Video,     color: "bg-blue-50 text-blue-600" },
    { label: "Ready",          value: loading ? "…" : String(readyCount),    icon: Eye,       color: "bg-violet-50 text-violet-600" },
    { label: "Storage Used",   value: loading ? "…" : formatBytes(totalStorage), icon: HardDrive, color: "bg-amber-50 text-amber-600" },
  ];

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Admin Dashboard</h1>
          <p className="text-slate-500 text-sm mt-1">Manage your course videos</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={handleLogout}
            className="px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-800 border border-slate-200 hover:border-slate-300 rounded-lg transition"
          >
            Sign out
          </button>
          <Link
            href="/upload/details"
            className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl transition shadow-sm"
          >
            <Upload className="w-4 h-4" />
            Upload Video
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-8">
        {stats.map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="bg-white rounded-xl border border-slate-200 p-5 flex items-center gap-4">
            <div className={`w-11 h-11 rounded-lg flex items-center justify-center ${color}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-500 font-medium">{label}</p>
              <p className="text-xl font-bold text-slate-800 mt-0.5">{value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-800">Recent Videos</h2>
        </div>

        {error && (
          <p className="px-6 py-4 text-sm text-red-600">{error}</p>
        )}

        {loading ? (
          <div className="px-6 py-8 text-sm text-slate-400 text-center">Loading…</div>
        ) : videos.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-400 text-center">
            No videos yet.{" "}
            <Link href="/upload/details" className="text-blue-600 hover:underline">
              Upload your first video.
            </Link>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="text-left px-6 py-3 font-medium text-slate-500">Title</th>
                <th className="text-left px-4 py-3 font-medium text-slate-500">Course</th>
                <th className="text-left px-4 py-3 font-medium text-slate-500">Department</th>
                <th className="text-left px-4 py-3 font-medium text-slate-500">Status</th>
                <th className="text-left px-4 py-3 font-medium text-slate-500">Size</th>
                <th className="text-left px-4 py-3 font-medium text-slate-500">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {videos.map((v) => (
                <tr
                  key={v.id}
                  onClick={() => router.push(`/dashboard/videos/${v.id}`)}
                  className="hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <td className="px-6 py-3.5 font-medium text-slate-800">{v.title}</td>
                  <td className="px-4 py-3.5 text-slate-500 font-mono text-xs">{v.course}</td>
                  <td className="px-4 py-3.5 text-slate-500">{v.department}</td>
                  <td className="px-4 py-3.5">
                    <StatusBadge status={v.status} />
                  </td>
                  <td className="px-4 py-3.5 text-slate-400 text-xs">
                    {v.file_size_bytes ? formatBytes(v.file_size_bytes) : "—"}
                  </td>
                  <td className="px-4 py-3.5 text-slate-400 text-xs">{formatDate(v.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
