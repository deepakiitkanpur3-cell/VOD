"use client";

import { useState, useRef, useEffect, DragEvent, ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Upload, FileVideo, CheckCircle2, X, ChevronLeft,
  HardDrive, Sparkles, ArrowRight,
} from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";

type Stage = "idle" | "selected" | "uploading" | "done" | "error";

const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/x-matroska",
  "video/webm",
]);
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024 * 1024;

function validateFile(f: File): string | null {
  if (!ALLOWED_MIME_TYPES.has(f.type))
    return `File type "${f.type || "unknown"}" is not allowed. Use MP4, MOV, MKV, or WebM.`;
  if (f.size > MAX_FILE_SIZE_BYTES)
    return `File exceeds the 10 GB limit (${(f.size / 1024 / 1024 / 1024).toFixed(2)} GB).`;
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

interface PendingVideo {
  id: string;
  title: string;
  course: string;
  department: string;
  language: string;
}

function Stepper() {
  return (
    <div className="flex items-center gap-0 mb-10">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center text-sm font-bold">
          ✓
        </div>
        <span className="text-sm font-medium text-emerald-600">Video Details</span>
      </div>
      <div className="flex-1 mx-4 h-px bg-indigo-600" />
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center text-sm font-bold shadow-sm shadow-indigo-200">
          2
        </div>
        <span className="text-sm font-semibold text-indigo-600">Select File</span>
      </div>
    </div>
  );
}

export default function UploadFilePage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  const [pending, setPending] = useState<PendingVideo | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [progress, setProgress] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    const stored = sessionStorage.getItem("vod_pending_video");
    if (!stored) { router.replace("/upload/details"); return; }
    setPending(JSON.parse(stored));
  }, [router]);

  function pickFile(f: File) {
    const err = validateFile(f);
    if (err) { setFileError(err); setStage("idle"); return; }
    setFileError(null);
    setFile(f);
    setStage("selected");
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) pickFile(f);
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) pickFile(f);
  }

  function clearFile() {
    setFile(null);
    setFileError(null);
    setStage("idle");
    if (inputRef.current) inputRef.current.value = "";
  }

  async function handleUpload() {
    if (!file || !pending) return;
    setStage("uploading");
    setProgress(0);
    setUploadError(null);

    try {
      await api.uploadFile(pending.id, file, setProgress);
      sessionStorage.removeItem("vod_pending_video");
      setStage("done");
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
      setStage("error");
    }
  }

  /* ── Success state ── */
  if (stage === "done") {
    return (
      <div className="p-8 max-w-2xl animate-fade-up">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {/* Top accent bar */}
          <div className="h-1.5 bg-gradient-to-r from-emerald-400 to-teal-500" />

          <div className="p-10 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-full bg-emerald-50 border-4 border-emerald-100 flex items-center justify-center mb-6">
              <CheckCircle2 className="w-9 h-9 text-emerald-500" />
            </div>

            <h2 className="text-2xl font-bold text-slate-900 mb-2">Video saved successfully</h2>
            <p className="text-slate-500 text-sm mb-2">
              <span className="font-semibold text-slate-700">{pending?.title}</span> has been uploaded.
            </p>
            <p className="text-slate-400 text-sm mb-8 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Transcoding will begin shortly
            </p>

            <div className="flex gap-3">
              <button
                onClick={() => router.push("/upload/details")}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center gap-2"
              >
                <Upload className="w-4 h-4" /> Upload another
              </button>
              <button
                onClick={() => router.push("/dashboard")}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition flex items-center gap-2"
              >
                Dashboard <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ── Main upload flow ── */
  return (
    <div className="p-8 max-w-2xl animate-fade-up">
      <Link
        href="/upload/details"
        className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-indigo-600 transition-colors mb-6"
      >
        <ChevronLeft className="w-4 h-4" /> Video Details
      </Link>

      <Stepper />

      <div className="mb-7">
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Select Video File</h1>
        <p className="text-slate-500 text-sm">Choose the video file from your computer or drag it in</p>
      </div>

      {/* Pending video info card */}
      {pending && (
        <div className="mb-5 bg-indigo-50 border border-indigo-100 rounded-2xl px-5 py-4 flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0">
            <FileVideo className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-indigo-900 truncate">{pending.title}</p>
            <p className="text-xs text-indigo-500 mt-0.5">
              {pending.course} · {pending.department} · {pending.language}
            </p>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
        {/* Drop zone — keep rounded-xl border-2 for test selector */}
        <div
          onClick={() => stage !== "uploading" && inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed transition-all duration-200 p-12 ${
            stage === "uploading"
              ? "border-slate-200 bg-slate-50 cursor-default"
              : dragging
              ? "border-indigo-400 bg-indigo-50 scale-[1.01]"
              : stage === "selected"
              ? "border-emerald-400 bg-emerald-50 cursor-pointer"
              : "border-slate-300 hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv"
            className="hidden"
            onChange={handleChange}
          />

          {stage === "selected" && file ? (
            <>
              {/* Keep button.absolute for test selector */}
              <button
                onClick={(e) => { e.stopPropagation(); clearFile(); }}
                className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="w-14 h-14 rounded-xl bg-emerald-100 flex items-center justify-center mb-4">
                <FileVideo className="w-7 h-7 text-emerald-600" />
              </div>
              <p className="text-sm font-semibold text-slate-800 text-center">{file.name}</p>
              <div className="flex items-center gap-3 mt-2 text-xs text-slate-400">
                <span className="flex items-center gap-1"><HardDrive className="w-3 h-3" />{formatBytes(file.size)}</span>
                <span className="w-1 h-1 rounded-full bg-slate-300" />
                <span className="text-emerald-600 font-medium">Ready to upload</span>
              </div>
            </>
          ) : stage === "uploading" ? (
            <>
              <div className="w-14 h-14 rounded-xl bg-indigo-50 flex items-center justify-center mb-4">
                <Upload className="w-7 h-7 text-indigo-400" />
              </div>
              <p className="text-sm font-semibold text-slate-600">Uploading…</p>
            </>
          ) : (
            <>
              <div className={`w-14 h-14 rounded-xl flex items-center justify-center mb-4 transition-colors ${
                dragging ? "bg-indigo-100" : "bg-slate-100"
              }`}>
                <Upload className={`w-7 h-7 transition-colors ${dragging ? "text-indigo-500" : "text-slate-400"}`} />
              </div>
              <p className="text-sm font-semibold text-slate-700">Drag & drop a video file here</p>
              <p className="text-xs text-slate-400 mt-1.5">or click to browse your computer</p>
              <div className="flex items-center gap-2 mt-4">
                {["MP4", "MOV", "MKV", "WebM"].map((fmt) => (
                  <span key={fmt} className="px-2 py-0.5 bg-slate-100 text-slate-500 text-xs rounded-md font-mono">
                    {fmt}
                  </span>
                ))}
                <span className="text-xs text-slate-400">· up to 10 GB</span>
              </div>
            </>
          )}
        </div>

        {/* Progress bar */}
        {stage === "uploading" && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-slate-500">
              <span>Uploading to server…</span>
              <span className="font-semibold text-indigo-600 tabular-nums">{progress}%</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 to-indigo-600 rounded-full transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* File error */}
        {fileError && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
            <span className="shrink-0">⚠</span> {fileError}
          </p>
        )}

        {/* Upload error */}
        {(stage === "error" || uploadError) && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
            <span className="shrink-0">⚠</span> {uploadError ?? "Upload failed. Please try again."}
          </p>
        )}

        {/* Upload button */}
        <button
          onClick={handleUpload}
          disabled={stage !== "selected"}
          className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2"
        >
          {stage === "uploading" ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Uploading…
            </>
          ) : (
            <>
              <Upload className="w-4 h-4" />
              Upload Video
            </>
          )}
        </button>
      </div>
    </div>
  );
}
