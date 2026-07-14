'use client';

import { useState, useRef, useEffect, useCallback, DragEvent, ChangeEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Upload, FileVideo, CheckCircle2, X, ChevronLeft,
  HardDrive, ArrowRight, WifiOff, RotateCcw, Image as ImageIcon, AlertTriangle,
} from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';

// ── Pure utilities (exported for unit tests) ──────────────────────────────────

export const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB
const MAX_RETRIES       = 3;
const BACKOFF_BASE_MS   = 1_000;
const INTERVAL_MS       = 5_000;
const MAX_POLLS         = 60;

export function countChunks(fileSize: number): number {
  return Math.ceil(fileSize / CHUNK_SIZE);
}

/** Returns the lowest chunk index NOT present in receivedChunks. Returns totalChunks if all received. */
export function findFirstMissingChunk(receivedChunks: number[], totalChunks: number): number {
  const received = new Set(receivedChunks);
  for (let i = 0; i < totalChunks; i++) {
    if (!received.has(i)) return i;
  }
  return totalChunks;
}

// ── Types ─────────────────────────────────────────────────────────────────────

type Stage = 'idle' | 'selected' | 'uploading' | 'paused' | 'resuming' | 'processing' | 'ready' | 'error';

const ALLOWED_MIME_TYPES  = new Set(['video/mp4', 'video/quicktime', 'video/x-matroska', 'video/webm']);
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024 * 1024;

const ALLOWED_THUMBNAIL_MIME_TYPES  = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_THUMBNAIL_SIZE_BYTES = 5 * 1024 * 1024;

type ThumbnailStatus = 'idle' | 'uploading' | 'done' | 'error';

interface PendingVideo { id: string; title: string; }
// fileName/fileSize identify which file a paused session belongs to. A File object
// can't survive a page reload, so the user re-picks it by hand on resume — and these
// are the only things we can check it against (a File carries no content hash).
interface ActiveUpload { uploadId: string; videoId: string; totalChunks: number; fileName: string; fileSize: number; }
interface ResumeInfo   { uploadId: string; startChunk: number; totalChunks: number; fileName: string; fileSize: number; }

function validateFile(f: File): string | null {
  if (!ALLOWED_MIME_TYPES.has(f.type)) return `File type "${f.type || 'unknown'}" is not allowed. Use MP4, MOV, MKV, or WebM.`;
  if (f.size > MAX_FILE_SIZE_BYTES) return `File exceeds the 10 GB limit (${(f.size / 1024 / 1024 / 1024).toFixed(2)} GB).`;
  return null;
}

function validateThumbnail(f: File): string | null {
  if (!ALLOWED_THUMBNAIL_MIME_TYPES.has(f.type)) return `Image type "${f.type || 'unknown'}" is not allowed. Use JPEG, PNG, or WebP.`;
  if (f.size > MAX_THUMBNAIL_SIZE_BYTES) return `Thumbnail exceeds the 5 MB limit (${(f.size / 1024 / 1024).toFixed(1)} MB).`;
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Stepper ───────────────────────────────────────────────────────────────────

function Stepper() {
  return (
    <div className="flex items-center gap-0 mb-10">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center text-sm font-bold">✓</div>
        <span className="text-sm font-medium text-emerald-600">Video Details</span>
      </div>
      <div className="flex-1 mx-4 h-px bg-indigo-600" />
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center text-sm font-bold shadow-sm shadow-indigo-200">2</div>
        <span className="text-sm font-semibold text-indigo-600">Select File</span>
      </div>
    </div>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function UploadFileClient() {
  const router   = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);

  // ── Refs (survive re-renders, safe to read in event handlers) ─────────────
  const isMountedRef       = useRef(true);
  const abortRef           = useRef(false);
  const uploadIdRef        = useRef<string | null>(null);
  const pausedAtChunkRef   = useRef(0);
  const stageRef           = useRef<Stage>('idle');       // mirrors stage for event handlers
  const resumeCallbackRef  = useRef<(() => void) | null>(null);
  const elapsedTimerRef    = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── State ──────────────────────────────────────────────────────────────────
  const [pending, setPending]               = useState<PendingVideo | null>(null);
  const [file, setFile]                     = useState<File | null>(null);
  const [dragging, setDragging]             = useState(false);
  const [stage, setStage]                   = useState<Stage>('idle');
  const [progress, setProgress]             = useState(0);
  const [elapsed, setElapsed]               = useState(0);
  const [currentChunk, setCurrentChunk]     = useState(0);
  const [totalChunksState, setTotalChunksState] = useState(0);
  const [resumeInfo, setResumeInfo]         = useState<ResumeInfo | null>(null);
  const [fileError, setFileError]           = useState<string | null>(null);
  const [uploadError, setUploadError]       = useState<string | null>(null);
  const [thumbnailFile, setThumbnailFile]           = useState<File | null>(null);
  const [thumbnailPreviewUrl, setThumbnailPreviewUrl] = useState<string | null>(null);
  const [thumbnailError, setThumbnailError]         = useState<string | null>(null);
  const [thumbnailStatus, setThumbnailStatus]       = useState<ThumbnailStatus>('idle');

  // Keeps stageRef in sync with the stage state
  function updateStage(s: Stage) {
    stageRef.current = s;
    setStage(s);
  }

  // ── Mount: load pending video, check for in-progress upload ───────────────
  useEffect(() => {
    // React Strict Mode runs effects twice (cleanup → re-run). The second run
    // must restore isMountedRef so the upload loop guard doesn't exit early.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current = true;
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const stored = sessionStorage.getItem('vod_pending_video');
    if (!stored) { router.replace('/upload/details'); return; }
    const pendingData = JSON.parse(stored) as PendingVideo;
    setPending(pendingData);

    const activeRaw = sessionStorage.getItem('vod_active_upload');
    if (!activeRaw) return;

    const active = JSON.parse(activeRaw) as ActiveUpload;

    // If the saved session belongs to a DIFFERENT video, discard it immediately
    // and let the user start a clean upload for the current video.
    if (active.videoId !== pendingData.id) {
      sessionStorage.removeItem('vod_active_upload');
      return;
    }

    // Same video — verify the session is still alive on the server
    uploadIdRef.current = active.uploadId;
    setTotalChunksState(active.totalChunks);
    updateStage('resuming');

    // Safety timeout: if the backend doesn't respond in 5 s, give up and reset
    const timeoutId = setTimeout(() => {
      if (!isMountedRef.current) return;
      sessionStorage.removeItem('vod_active_upload');
      updateStage('idle');
    }, 5_000);

    api.getUploadStatus(active.videoId, active.uploadId)
      .then(status => {
        clearTimeout(timeoutId);
        if (!isMountedRef.current) return;
        const startChunk = findFirstMissingChunk(status.receivedChunks, status.totalChunks);
        setResumeInfo({
          uploadId:    active.uploadId,
          startChunk,
          totalChunks: status.totalChunks,
          fileName:    active.fileName,
          fileSize:    active.fileSize,
        });
        updateStage('idle');
      })
      .catch(() => {
        clearTimeout(timeoutId);
        if (!isMountedRef.current) return;
        sessionStorage.removeItem('vod_active_upload');
        setUploadError('Previous upload session expired. Please start a new upload.');
        updateStage('idle');
      });
  }, [router]);

  // ── Online / offline auto-resume ──────────────────────────────────────────
  useEffect(() => {
    function handleOnline() {
      if (stageRef.current === 'paused') {
        resumeCallbackRef.current?.();
      }
    }
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // ── Polling (processing stage) ────────────────────────────────────────────
  async function pollStatus(videoId: string) {
    elapsedTimerRef.current = setInterval(() => setElapsed(s => s + 1), 1000);
    try {
      for (let i = 0; i < MAX_POLLS; i++) {
        if (!isMountedRef.current) return;
        try {
          const { status } = await api.getVideoStatus(videoId);
          if (!isMountedRef.current) return;
          if (status === 'ready') { updateStage('ready'); return; }
          if (status === 'error') { setUploadError('Transcoding failed. Please re-upload.'); updateStage('error'); return; }
        } catch { /* ignore transient errors */ }
        await sleep(INTERVAL_MS);
      }
      if (isMountedRef.current) { setUploadError('Processing timed out.'); updateStage('error'); }
    } finally {
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    }
  }

  // ── Core chunk upload loop ────────────────────────────────────────────────
  const runChunkUpload = useCallback(async (
    videoId:     string,
    fileToUpload: File,
    uploadId:    string,
    totalChunks: number,
    startChunk:  number,
  ) => {
    abortRef.current = false;
    updateStage('uploading');

    for (let i = startChunk; i < totalChunks; i++) {
      if (abortRef.current || !isMountedRef.current) return;

      const start = i * CHUNK_SIZE;
      const chunk = fileToUpload.slice(start, Math.min(start + CHUNK_SIZE, fileToUpload.size));

      let retries = 0;
      let chunkSent = false;
      while (!chunkSent) {
        if (abortRef.current || !isMountedRef.current) return;
        try {
          const result = await api.uploadChunk(videoId, uploadId, i, chunk, (chunkPct) => {
            // Live progress within the current chunk so the bar never freezes at 0%
            setProgress(Math.round(((i + chunkPct / 100) / totalChunks) * 100));
          });
          setCurrentChunk(i + 1);
          // Snap to the exact completed-chunk value (avoids float drift)
          setProgress(Math.round(((i + 1) / totalChunks) * 100));

          if (result.complete) {
            sessionStorage.removeItem('vod_active_upload');
            sessionStorage.removeItem('vod_pending_video');
            setElapsed(0);
            updateStage('processing');
            pollStatus(videoId);
            return;
          }
          chunkSent = true;
        } catch {
          retries++;
          if (retries > MAX_RETRIES) {
            pausedAtChunkRef.current = i;
            updateStage('paused');
            return;
          }
          await sleep(Math.min(BACKOFF_BASE_MS * Math.pow(2, retries - 1), 8_000));
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── File selection ────────────────────────────────────────────────────────
  function pickFile(f: File) {
    const err = validateFile(f);
    if (err) { setFileError(err); updateStage('idle'); return; }
    setFileError(null);
    setFile(f);
    updateStage('selected');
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
    updateStage(resumeInfo ? 'idle' : 'idle');
    if (inputRef.current) inputRef.current.value = '';
  }

  // ── Thumbnail selection (optional) ────────────────────────────────────────
  function pickThumbnail(f: File) {
    const err = validateThumbnail(f);
    if (err) { setThumbnailError(err); return; }
    setThumbnailError(null);
    setThumbnailStatus('idle');
    setThumbnailFile(f);
    setThumbnailPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(f);
    });
  }

  function handleThumbnailChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) pickThumbnail(f);
  }

  function clearThumbnail() {
    setThumbnailFile(null);
    setThumbnailError(null);
    setThumbnailStatus('idle');
    setThumbnailPreviewUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (thumbnailInputRef.current) thumbnailInputRef.current.value = '';
  }

  // Revoke the object URL on unmount to avoid leaking memory
  useEffect(() => {
    return () => {
      if (thumbnailPreviewUrl) URL.revokeObjectURL(thumbnailPreviewUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Best-effort — a failed thumbnail upload must never block or fail the
  // video upload it accompanies, so this is fire-and-forget from the caller.
  async function uploadThumbnailBestEffort() {
    if (!thumbnailFile || !pending || thumbnailStatus === 'done') return;
    setThumbnailStatus('uploading');
    try {
      await api.uploadThumbnail(pending.id, thumbnailFile);
      if (isMountedRef.current) setThumbnailStatus('done');
    } catch {
      if (isMountedRef.current) setThumbnailStatus('error');
    }
  }

  // ── Upload start ──────────────────────────────────────────────────────────
  async function handleUpload() {
    if (!file || !pending) return;
    setUploadError(null);
    uploadThumbnailBestEffort();

    if (resumeInfo) {
      // Resume from first missing chunk — but only if this is genuinely the same file.
      // The remaining chunks get sliced from whatever File is selected now and appended
      // to the *existing* server-side session at the old chunk offsets, so resuming with
      // a different file assembles a silently corrupted video (and if the new file is
      // shorter, the trailing slices are empty). The UI already asks the user to
      // re-select the same file; this is what makes that an actual guarantee.
      if (file.name !== resumeInfo.fileName || file.size !== resumeInfo.fileSize) {
        setUploadError(
          `That's not the file this upload was started with (expected "${resumeInfo.fileName}"). ` +
          `Select that exact file to resume, or clear the selection to start over.`
        );
        return;
      }

      const { uploadId, startChunk, totalChunks } = resumeInfo;
      setResumeInfo(null);
      uploadIdRef.current = uploadId;
      setTotalChunksState(totalChunks);
      await runChunkUpload(pending.id, file, uploadId, totalChunks, startChunk);
      return;
    }

    // Fresh upload
    const totalChunks = countChunks(file.size);
    updateStage('uploading');
    setProgress(0);
    setCurrentChunk(0);
    setTotalChunksState(totalChunks);

    try {
      const { uploadId } = await api.initUpload(pending.id, {
        totalChunks,
        originalFilename: file.name,
        mimetype:         file.type,
        fileSizeBytes:    file.size,
      });

      uploadIdRef.current = uploadId;
      sessionStorage.setItem('vod_active_upload', JSON.stringify({
        uploadId,
        videoId:     pending.id,
        totalChunks,
        fileName:    file.name,
        fileSize:    file.size,
      } satisfies ActiveUpload));

      await runChunkUpload(pending.id, file, uploadId, totalChunks, 0);
    } catch (err: unknown) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
      updateStage('error');
    }
  }

  // ── Manual resume ─────────────────────────────────────────────────────────
  function handleResume() {
    if (!file || !pending || !uploadIdRef.current) return;
    resumeCallbackRef.current = null; // called, clear it
    runChunkUpload(
      pending.id,
      file,
      uploadIdRef.current,
      totalChunksState,
      pausedAtChunkRef.current,
    );
  }

  // Keep resumeCallbackRef current so the online handler always has fresh closure
  resumeCallbackRef.current = handleResume;

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  if (stage === 'resuming') {
    return (
      <div className="p-8 max-w-2xl animate-fade-up">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-indigo-400 to-indigo-600" />
          <div className="p-10 flex flex-col items-center text-center">
            <span className="w-10 h-10 border-4 border-indigo-400 border-t-transparent rounded-full animate-spin mb-6" />
            <h2 className="text-xl font-bold text-slate-900 mb-2">Checking previous upload…</h2>
            <p className="text-slate-500 text-sm">Verifying your upload session with the server.</p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'processing') {
    return (
      <div className="p-8 max-w-2xl animate-fade-up">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-amber-400 to-orange-500" />
          <div className="p-10 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-full bg-amber-50 border-4 border-amber-100 flex items-center justify-center mb-6">
              <span className="w-9 h-9 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-2">Processing your video</h2>
            <p className="text-slate-500 text-sm mb-2"><span className="font-semibold text-slate-700">{pending?.title}</span> is being transcoded.</p>
            <p className="text-slate-400 text-sm">{elapsed}s elapsed</p>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'ready') {
    return (
      <div className="p-8 max-w-2xl animate-fade-up">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-emerald-400 to-teal-500" />
          <div className="p-10 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-full bg-emerald-50 border-4 border-emerald-100 flex items-center justify-center mb-6">
              <CheckCircle2 className="w-9 h-9 text-emerald-500" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900 mb-2">Your video is ready!</h2>
            <p className="text-slate-500 text-sm mb-8"><span className="font-semibold text-slate-700">{pending?.title}</span> has been transcoded successfully.</p>
            <div className="flex gap-3">
              <button onClick={() => router.push('/upload/details')} className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center gap-2">
                <Upload className="w-4 h-4" /> Upload another
              </button>
              <button onClick={() => router.push('/dashboard')} className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-semibold rounded-xl transition flex items-center gap-2">
                Dashboard <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isUploading = stage === 'uploading';
  const isPaused    = stage === 'paused';

  return (
    <div className="p-8 max-w-2xl animate-fade-up">
      <Link href="/upload/details" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-indigo-600 transition-colors mb-6">
        <ChevronLeft className="w-4 h-4" /> Video Details
      </Link>

      <Stepper />

      <div className="mb-7">
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Select Video File</h1>
        <p className="text-slate-500 text-sm">Choose the video file from your computer or drag it in</p>
      </div>

      {pending && (
        <div className="mb-5 bg-indigo-50 border border-indigo-100 rounded-2xl px-5 py-4 flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0">
            <FileVideo className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-indigo-900 truncate">{pending.title}</p>
          </div>
        </div>
      )}

      {/* Resume info banner */}
      {resumeInfo && stage !== 'uploading' && (
        <div className="mb-4 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-3 text-sm text-amber-800">
          <RotateCcw className="w-4 h-4 shrink-0 text-amber-600" />
          <span>Previous upload found ({resumeInfo.startChunk}/{resumeInfo.totalChunks} chunks done). Re-select the same file to continue.</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
        <div
          onClick={() => !isUploading && !isPaused && inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed transition-all duration-200 p-12 ${
            isUploading || isPaused ? 'border-slate-200 bg-slate-50 cursor-default'
            : dragging ? 'border-indigo-400 bg-indigo-50 scale-[1.01]'
            : stage === 'selected' ? 'border-emerald-400 bg-emerald-50 cursor-pointer'
            : 'border-slate-300 hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer'
          }`}
        >
          <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv" className="hidden" onChange={handleChange} />

          {stage === 'selected' && file ? (
            <>
              <button onClick={e => { e.stopPropagation(); clearFile(); }} className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors">
                <X className="w-4 h-4" />
              </button>
              <div className="w-14 h-14 rounded-xl bg-emerald-100 flex items-center justify-center mb-4">
                <FileVideo className="w-7 h-7 text-emerald-600" />
              </div>
              <p className="text-sm font-semibold text-slate-800 text-center">{file.name}</p>
              <div className="flex items-center gap-3 mt-2 text-xs text-slate-400">
                <span className="flex items-center gap-1"><HardDrive className="w-3 h-3" />{formatBytes(file.size)}</span>
                <span className="w-1 h-1 rounded-full bg-slate-300" />
                <span className="text-emerald-600 font-medium">{resumeInfo ? 'Ready to resume' : 'Ready to upload'}</span>
              </div>
            </>
          ) : isUploading ? (
            <>
              <div className="w-14 h-14 rounded-xl bg-indigo-50 flex items-center justify-center mb-4">
                <Upload className="w-7 h-7 text-indigo-400" />
              </div>
              <p className="text-sm font-semibold text-slate-600">Uploading…</p>
              {totalChunksState > 0 && (
                <p className="text-xs text-slate-400 mt-1">
                  Chunk {Math.min(currentChunk + 1, totalChunksState)} of {totalChunksState}
                </p>
              )}
            </>
          ) : isPaused ? (
            <>
              <div className="w-14 h-14 rounded-xl bg-amber-50 flex items-center justify-center mb-4">
                <WifiOff className="w-7 h-7 text-amber-400" />
              </div>
              <p className="text-sm font-semibold text-slate-700">Upload paused — network error</p>
              <p className="text-xs text-slate-400 mt-1">
                Chunk {pausedAtChunkRef.current + 1} of {totalChunksState}
              </p>
            </>
          ) : (
            <>
              <div className={`w-14 h-14 rounded-xl flex items-center justify-center mb-4 transition-colors ${dragging ? 'bg-indigo-100' : 'bg-slate-100'}`}>
                <Upload className={`w-7 h-7 transition-colors ${dragging ? 'text-indigo-500' : 'text-slate-400'}`} />
              </div>
              <p className="text-sm font-semibold text-slate-700">Drag &amp; drop a video file here</p>
              <p className="text-xs text-slate-400 mt-1.5">or click to browse your computer</p>
              <div className="flex items-center gap-2 mt-4">
                {['MP4', 'MOV', 'MKV', 'WebM'].map(fmt => (
                  <span key={fmt} className="px-2 py-0.5 bg-slate-100 text-slate-500 text-xs rounded-md font-mono">{fmt}</span>
                ))}
                <span className="text-xs text-slate-400">· up to 10 GB</span>
              </div>
            </>
          )}
        </div>

        {/* Thumbnail picker (optional) */}
        <div className="flex items-center gap-4 rounded-xl border border-slate-200 p-4">
          <div
            onClick={() => !isUploading && !isPaused && thumbnailInputRef.current?.click()}
            className={`w-16 h-16 rounded-lg overflow-hidden shrink-0 flex items-center justify-center bg-slate-50 border border-slate-200 ${
              isUploading || isPaused ? 'cursor-default' : 'cursor-pointer hover:border-indigo-300'
            }`}
          >
            {thumbnailPreviewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={thumbnailPreviewUrl} alt="Thumbnail preview" className="w-full h-full object-cover" />
            ) : (
              <ImageIcon className="w-6 h-6 text-slate-300" />
            )}
          </div>
          <input
            ref={thumbnailInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleThumbnailChange}
          />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-slate-700">Thumbnail <span className="text-slate-400 font-normal">(optional)</span></p>
            {thumbnailFile ? (
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {thumbnailFile.name}
                {thumbnailStatus === 'uploading' && ' · uploading…'}
                {thumbnailStatus === 'done' && ' · uploaded'}
                {thumbnailStatus === 'error' && ' · upload failed, video will upload without it'}
              </p>
            ) : (
              <p className="text-xs text-slate-400 mt-0.5">JPEG, PNG, or WebP · up to 5 MB</p>
            )}
            {thumbnailError && (
              <p role="alert" className="text-xs text-red-600 mt-1 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" /> {thumbnailError}
              </p>
            )}
          </div>
          {thumbnailFile && !isUploading && !isPaused && (
            <button onClick={clearThumbnail} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors shrink-0">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {isUploading && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-slate-500">
              <span>Uploading to server…</span>
              <span className="font-semibold text-indigo-600 tabular-nums">{progress}%</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div className="h-full bg-gradient-to-r from-indigo-500 to-indigo-600 rounded-full transition-all duration-150" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {/* Paused banner with Resume button */}
        {isPaused && (
          <div role="alert" className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
            <span className="text-sm text-amber-800 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              Upload paused — network error. Auto-resumes when connection restores.
            </span>
            <button
              onClick={handleResume}
              className="ml-4 shrink-0 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold rounded-lg transition"
            >
              Resume
            </button>
          </div>
        )}

        {fileError && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
            <span className="shrink-0">⚠</span> {fileError}
          </p>
        )}

        {(stage === 'error' || uploadError) && !isPaused && (
          <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
            <span className="shrink-0">⚠</span> {uploadError ?? 'Upload failed. Please try again.'}
          </p>
        )}

        {isPaused ? (
          // Resume button is shown in the paused banner above; Upload button is hidden
          null
        ) : (
          <button
            onClick={handleUpload} disabled={stage !== 'selected'}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-semibold text-sm rounded-xl transition-colors shadow-sm flex items-center justify-center gap-2"
          >
            {isUploading ? (
              <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Uploading…</>
            ) : resumeInfo && stage === 'selected' ? (
              <><RotateCcw className="w-4 h-4" />Resume Upload</>
            ) : (
              <><Upload className="w-4 h-4" />Upload Video</>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
