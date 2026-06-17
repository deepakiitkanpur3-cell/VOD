"use client";

import { useState, useRef, useEffect, DragEvent, ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Upload, FileVideo, CheckCircle2, X, ChevronLeft } from "lucide-react";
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

interface PendingVideo {
  id: string;
  title: string;
  course: string;
  department: string;
  language: string;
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

  if (stage === "done") {
    return (
      <div className="p-8 max-w-xl">
        <div className="bg-white rounded-xl border border-emerald-200 p-10 flex flex-col items-center text-center">
          <div className="w-16 h-16 rounded-full bg-emerald-50 flex items-center justify-center mb-5">
            <CheckCircle2 className="w-8 h-8 text-emerald-500" />
          </div>
          <h2 className="text-xl font-bold text-slate-800 mb-2">Video saved successfully</h2>
          <p className="text-sm text-slate-500 mb-7">
            <span className="font-semibold">{pending?.title}</span> has been uploaded and is ready.
          </p>
          <div className="flex gap-3">
            <button
              onClick={() => router.push("/upload/details")}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition"
            >
              Upload another
            </button>
            <button
              onClick={() => router.push("/dashboard")}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-lg transition"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-xl">
      <div className="flex items-center gap-2 mb-8">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-full bg-emerald-500 text-white text-xs font-bold flex items-center justify-center">✓</span>
          <span className="text-sm font-medium text-slate-400">Video Details</span>
        </div>
        <div className="flex-1 h-px bg-blue-600 mx-2" />
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">2</span>
          <span className="text-sm font-semibold text-blue-600">Select File</span>
        </div>
      </div>

      <div className="flex items-center gap-3 mb-1">
        <button onClick={() => router.back()} className="text-slate-400 hover:text-slate-700 transition" title="Back">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h1 className="text-2xl font-bold text-slate-800">Select Video File</h1>
      </div>
      <p className="text-slate-500 text-sm mb-6 ml-8">Choose the video file from your computer</p>

      {pending && (
        <div className="mb-5 px-4 py-3 bg-blue-50 border border-blue-100 rounded-lg text-sm">
          <p className="font-semibold text-blue-800">{pending.title}</p>
          <p className="text-blue-600 text-xs mt-0.5">
            {pending.course} &middot; {pending.department} &middot; {pending.language}
          </p>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div
          onClick={() => stage !== "uploading" && inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed cursor-pointer transition-colors p-10 ${
            stage === "uploading"
              ? "border-slate-200 bg-slate-50 cursor-default"
              : dragging
              ? "border-blue-400 bg-blue-50"
              : stage === "selected"
              ? "border-emerald-400 bg-emerald-50"
              : "border-slate-300 hover:border-blue-400 hover:bg-slate-50"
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
              <FileVideo className="w-10 h-10 text-emerald-500 mb-3" />
              <p className="text-sm font-semibold text-slate-800">{file.name}</p>
              <p className="text-xs text-slate-500 mt-1">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
              <button
                onClick={(e) => { e.stopPropagation(); clearFile(); }}
                className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-slate-200 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          ) : stage === "uploading" ? (
            <>
              <Upload className="w-10 h-10 text-blue-500 mb-3" />
              <p className="text-sm font-semibold text-slate-700">Uploading…</p>
            </>
          ) : (
            <>
              <Upload className="w-10 h-10 text-slate-400 mb-3" />
              <p className="text-sm font-semibold text-slate-700">Drag & drop a video file here</p>
              <p className="text-xs text-slate-400 mt-1">or click to browse</p>
              <p className="text-xs text-slate-400 mt-0.5">MP4 · MOV · MKV · up to 10 GB</p>
            </>
          )}
        </div>

        {stage === "uploading" && (
          <div>
            <div className="flex justify-between text-xs text-slate-500 mb-1.5">
              <span>Uploading to server…</span>
              <span className="font-semibold text-blue-600">{progress}%</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 rounded-full transition-all duration-75"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {fileError && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            {fileError}
          </p>
        )}

        {(stage === "error" || uploadError) && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            {uploadError ?? "Upload failed. Please try again."}
          </p>
        )}

        <button
          onClick={handleUpload}
          disabled={stage !== "selected"}
          className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-lg transition flex items-center justify-center gap-2"
        >
          {stage === "uploading" ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Uploading…
            </>
          ) : (
            "Upload Video"
          )}
        </button>
      </div>
    </div>
  );
}
