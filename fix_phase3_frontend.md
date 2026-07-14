# Frontend — Phase 3 Fix Prompt for Claude CLI
<!-- Save in project root and run: claude < fix_phase3_frontend.md -->

You are a Senior Frontend Engineer working on a production VOD platform built at IIT Kanpur.
Stack: Next.js 14 App Router, TypeScript, Tailwind CSS, backend on http://localhost:4000.

Your job today is three frontend fixes only. Do not touch the backend at all.

---

## RULES — read before touching any file

1. Read every file before editing it. Never assume content.
2. Make one change at a time. After each change, explain what you did and why.
3. No `use client` on any page.tsx or layout.tsx — this is a hard rule, never break it.
4. Auth exclusively via cookies() from next/headers in server components.
   Never read auth from localStorage or document.cookie in client components.
5. Data fetching happens in server components and is passed as props to client components.
6. `use client` only belongs in files inside `_components/` folders or named `*Client.tsx`.
7. Do not install new packages without asking first.
8. After every file edit, re-read the file to confirm the change landed correctly.
9. Never leave a TODO comment. Either implement it or flag it to me.
10. Run the frontend test suite after every fix and show me the full output:
    cd frontend && npm test -- --watchAll=false 2>&1

---

## CONTEXT — what was done in the June 25 refactor

These rules are already in place — do not break them:
- Zero `use client` on any page.tsx or layout.tsx — verified clean
- Cookie name is `vod_token` (access token) — read via cookies() from next/headers
- middleware.ts at frontend/src/middleware.ts handles all route guards
- api.ts at frontend/src/lib/api.ts is the single HTTP client — use it, do not write raw fetch calls
- All _components/ folders contain client components only
- CSS keyframes preferred over JavaScript for animations
- Tailwind CSS for all styling — no inline style blocks unless unavoidable

Backend endpoints available and tested (all on http://localhost:4000):
- GET  /api/videos/:id/status  → { id, status, updatedAt }
- PATCH /api/videos/:id        → { ...updatedVideo }
- POST /api/auth/refresh        → rotates tokens silently

---

## RECON — run this first before any fixes

Read these files and confirm they exist. Show me the content of each one:

```bash
# Frontend structure
find frontend/src -type f -name "*.tsx" -o -name "*.ts" | \
  grep -v node_modules | grep -v .next | sort

# Sidebar — confirm the useEffect api.me() call is there
cat frontend/src/components/Sidebar.tsx

# Dashboard layout — confirm it exists and what it fetches
cat frontend/src/app/dashboard/layout.tsx 2>/dev/null || \
  echo "NO dashboard layout.tsx found"

# Video detail page — confirm structure
cat frontend/src/app/dashboard/videos/\[id\]/page.tsx

# Check if VideoPlayerClient exists
ls frontend/src/app/dashboard/videos/\[id\]/_components/ 2>/dev/null || \
  echo "NO _components folder in video detail page"

# Upload file client — confirm current done state behavior
cat frontend/src/app/upload/file/_components/UploadFileClient.tsx

# api.ts — check what methods exist
grep -n 'export\|async\|function\|const.*=' frontend/src/lib/api.ts | head -60

# Check what CSS/Tailwind classes are already in use for consistency
grep -rn 'className' frontend/src/components/Sidebar.tsx | head -10
```

Show me all output. Do not fix anything yet.

---

## FIX 1 — Move Sidebar user data to server layout (architecture fix)

### The problem
`Sidebar.tsx` currently calls `api.me()` inside a `useEffect`. This means:
- Every page navigation triggers a fresh API call to /api/me from the browser
- The user's name/avatar flickers or shows blank for a moment on every route change
- It defeats the point of SSR — the server already has the token and could fetch this once

### What to do

**Step 1 — Read dashboard layout**

Check if `frontend/src/app/dashboard/layout.tsx` exists.

If it does NOT exist, create it:
```tsx
// frontend/src/app/dashboard/layout.tsx
// This is a SERVER component — no use client directive

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Sidebar from '@/components/Sidebar';
import api from '@/lib/api';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const token = cookieStore.get('vod_token')?.value;

  if (!token) {
    redirect('/login');
  }

  // Fetch user once at layout level — all child pages inherit this
  const user = await api.me(token).catch(() => null);

  if (!user) {
    redirect('/login');
  }

  return (
    <div className="flex h-screen">
      <Sidebar user={user} />
      <main className="flex-1 overflow-auto">
        {children}
      </main>
    </div>
  );
}
```

If it DOES exist, read it first, then add the user fetch and pass it to Sidebar.

**Step 2 — Update Sidebar to accept user as a prop**

Read Sidebar.tsx fully, then refactor it:
- Add a `User` type (or import it from a shared types file if one exists):
```ts
type User = {
  id: string;
  email: string;
  role: string;
  name?: string;
};
```
- Change the component signature to accept `user` as a required prop:
```tsx
export default function Sidebar({ user }: { user: User }) {
```
- Remove the `useEffect` that calls `api.me()`
- Remove the `useState` for user data
- Remove the `loading` state for user data if it only existed for the api.me call
- Use `user.email`, `user.role`, `user.name` directly from props
- Keep all other state (active route, mobile menu open/close, etc.) as-is
- Keep `use client` at the top — Sidebar still needs it for interactive state

**Step 3 — Check all other places that render Sidebar**

```bash
grep -rn 'Sidebar' frontend/src --include="*.tsx" --include="*.ts"
```

If Sidebar is rendered anywhere outside the dashboard layout, update those
call sites to also pass a `user` prop. If they are server components, fetch
the user there. If they cannot easily fetch the user, flag it to me — do not
guess.

**Step 4 — Verify api.me() exists in api.ts**

```bash
grep -n 'me\|getMe\|currentUser' frontend/src/lib/api.ts
```

If the method does not exist, add it:
```ts
async me(token: string): Promise<User> {
  const res = await fetch(`${BASE_URL}/api/auth/me`, {
    headers: { Cookie: `vod_token=${token}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Unauthorized');
  return res.json();
}
```

**Step 5 — Run tests, show output.**

---

## FIX 2 — Upload wizard processing state (feature gap)

### The problem
After `UploadFileClient.tsx` completes the XHR upload, the UI shows "done" —
but the video is not ready yet. It is sitting in `status: 'pending'` waiting
for the transcoder. The user has no feedback about this and the play button
(if it exists) would not work yet.

The backend now has `GET /api/videos/:id/status` returning
`{ id, status, updatedAt }`. Use it.

### What to do

**Step 1 — Read UploadFileClient.tsx fully before touching it.**

Find the section where upload XHR completes (look for the `done` state, success
callback, or wherever the progress hits 100%).

**Step 2 — Add a processing state to the component**

After upload XHR completes successfully, instead of going straight to a
"done / success" final state, transition to a `processing` state and start polling:

```tsx
// States the upload wizard goes through:
// idle → uploading (XHR in progress) → processing (polling status) → ready | error

type UploadPhase = 'idle' | 'uploading' | 'processing' | 'ready' | 'error';
```

**Step 3 — Implement the polling function**

Add this inside the component (do not make it a separate file):
```tsx
const pollStatus = async (videoId: string) => {
  const MAX_POLLS = 60;       // 5 minutes max (60 × 5s)
  const INTERVAL_MS = 5000;   // poll every 5 seconds

  for (let i = 0; i < MAX_POLLS; i++) {
    await new Promise(resolve => setTimeout(resolve, INTERVAL_MS));

    try {
      const res = await fetch(`/api/videos/${videoId}/status`, {
        credentials: 'include',
      });

      if (!res.ok) break;

      const data: { id: string; status: string; updatedAt: string } = await res.json();

      if (data.status === 'ready') {
        setPhase('ready');
        return;
      }

      if (data.status === 'error') {
        setPhase('error');
        setErrorMessage('Transcoding failed. Please try uploading again.');
        return;
      }

      // status is still 'pending' or 'transcoding' — keep polling

    } catch {
      // network error — keep trying until MAX_POLLS
    }
  }

  // Timed out
  setPhase('error');
  setErrorMessage('Processing is taking longer than expected. Check back later.');
};
```

Call `pollStatus(videoId)` immediately after the XHR upload completes successfully.
The `videoId` should already be available in the component — it comes from
sessionStorage key `vod_pending_video` (the object has an `id` field). Confirm
this by reading the file first.

**Step 4 — Update the UI to show each phase**

The component already has XHR progress UI. Add states for the new phases:

Processing state (shown while polling):
```tsx
// Show a spinner or animated progress bar
// Message: "Processing your video... this may take a few minutes"
// Do NOT show a progress percentage — we don't know how far transcoding is
// Show elapsed time: "Processing for X seconds..."
// Use CSS animation (keyframes) not a JS setInterval for the spinner
```

Ready state (shown when status === 'ready'):
```tsx
// Green checkmark
// Message: "Your video is ready!"
// Button: "Go to Dashboard" → router.push('/dashboard')
// Button: "Upload another" → reset all state back to idle
```

Error state (shown when status === 'error' or poll timeout):
```tsx
// Red X icon
// Show the errorMessage string
// Button: "Try again" → reset to idle
```

**Step 5 — Cleanup on unmount**

If the user navigates away during polling, the polling loop must stop.
Use a ref to track whether the component is still mounted:
```tsx
const isMountedRef = useRef(true);
useEffect(() => {
  return () => { isMountedRef.current = false; };
}, []);
```

Check `isMountedRef.current` inside the polling loop before calling any setState.

**Step 6 — Run tests, show output.**

If existing upload tests break because they do not account for the new phases,
update the tests — do not remove the polling logic to make tests pass.

---

## FIX 3 — Build VideoPlayerClient.tsx (feature gap)

### The problem
`/dashboard/videos/[id]/page.tsx` is an SSR page that fetches video data
but has no `_components/` folder and no player component. The video detail
page renders video metadata but cannot play anything.

The backend does NOT yet have a signed CloudFront URL endpoint (Phase 3 backend,
blocked on AWS credentials). So for now, use `file_path` from the video record
as the source, which works for local dev.

### What to do

**Step 1 — Read the video detail page fully:**
```bash
cat frontend/src/app/dashboard/videos/\[id\]/page.tsx
```

Note what data is already being fetched and what props are available.

**Step 2 — Create the _components folder and VideoPlayerClient.tsx**

```bash
mkdir -p frontend/src/app/dashboard/videos/\[id\]/_components
```

Create `frontend/src/app/dashboard/videos/[id]/_components/VideoPlayerClient.tsx`:

```tsx
'use client';

import { useState, useRef, useEffect } from 'react';

type Video = {
  id: string;
  title: string;
  course: string;
  department: string;
  description?: string;
  language: string;
  status: string;
  file_path?: string;
  file_size_bytes?: number;
  original_filename?: string;
  created_at: string;
  updated_at: string;
};

type Props = {
  video: Video;
};

export default function VideoPlayerClient({ video }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<NodeJS.Timeout>();

  // Auto-hide controls after 3s of inactivity during playback
  const resetControlsTimeout = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    if (isPlaying) {
      controlsTimeoutRef.current = setTimeout(() => setShowControls(false), 3000);
    }
  };

  useEffect(() => {
    return () => {
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    };
  }, []);

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
    } else {
      videoRef.current.play();
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) setDuration(videoRef.current.duration);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    if (videoRef.current) videoRef.current.currentTime = time;
    setCurrentTime(time);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const vol = parseFloat(e.target.value);
    if (videoRef.current) videoRef.current.volume = vol;
    setVolume(vol);
    setIsMuted(vol === 0);
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    videoRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const toggleFullscreen = () => {
    if (!videoRef.current) return;
    if (!document.fullscreenElement) {
      videoRef.current.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  const formatTime = (seconds: number): string => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  // If video is not ready, show status instead of player
  if (video.status !== 'ready') {
    return (
      <div className="flex flex-col items-center justify-center h-64 bg-gray-900 rounded-lg text-white gap-3">
        <div className="text-4xl">
          {video.status === 'error' ? '❌' : '⏳'}
        </div>
        <p className="text-lg font-medium capitalize">
          {video.status === 'pending' && 'Waiting to process...'}
          {video.status === 'transcoding' && 'Transcoding in progress...'}
          {video.status === 'error' && 'Processing failed'}
        </p>
        {(video.status === 'pending' || video.status === 'transcoding') && (
          <p className="text-sm text-gray-400">Refresh the page to check for updates</p>
        )}
      </div>
    );
  }

  // No file_path yet (S3 migration pending) — show placeholder
  if (!video.file_path) {
    return (
      <div className="flex flex-col items-center justify-center h-64 bg-gray-900 rounded-lg text-white gap-3">
        <div className="text-4xl">🎬</div>
        <p className="text-gray-400 text-sm">
          Video streaming will be available after S3 integration
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Player */}
      <div
        className="relative bg-black rounded-lg overflow-hidden group"
        onMouseMove={resetControlsTimeout}
        onClick={togglePlay}
      >
        <video
          ref={videoRef}
          src={video.file_path}
          className="w-full aspect-video"
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={handleLoadedMetadata}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => { setIsPlaying(false); setShowControls(true); }}
        />

        {/* Controls overlay */}
        <div
          className={`absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/80 to-transparent
            p-4 transition-opacity duration-300 ${showControls ? 'opacity-100' : 'opacity-0'}`}
          onClick={e => e.stopPropagation()}
        >
          {/* Seek bar */}
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            className="w-full h-1 mb-3 accent-blue-500 cursor-pointer"
          />

          {/* Control buttons */}
          <div className="flex items-center gap-4 text-white">
            {/* Play/Pause */}
            <button
              onClick={togglePlay}
              className="text-xl hover:text-blue-400 transition-colors"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? '⏸' : '▶️'}
            </button>

            {/* Time */}
            <span className="text-sm tabular-nums">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>

            {/* Spacer */}
            <div className="flex-1" />

            {/* Volume */}
            <button
              onClick={toggleMute}
              className="text-sm hover:text-blue-400 transition-colors"
              aria-label={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? '🔇' : volume > 0.5 ? '🔊' : '🔉'}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              className="w-20 h-1 accent-blue-500 cursor-pointer"
              aria-label="Volume"
            />

            {/* Fullscreen */}
            <button
              onClick={toggleFullscreen}
              className="text-sm hover:text-blue-400 transition-colors"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? '⛶' : '⛶'}
            </button>
          </div>
        </div>
      </div>

      {/* Video metadata */}
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold text-gray-900">{video.title}</h1>
        <div className="flex gap-4 text-sm text-gray-500">
          <span>{video.course}</span>
          <span>·</span>
          <span>{video.department}</span>
          <span>·</span>
          <span>{video.language}</span>
        </div>
        {video.description && (
          <p className="text-gray-700 text-sm mt-2 leading-relaxed">{video.description}</p>
        )}
        <p className="text-xs text-gray-400 mt-1">
          Uploaded {new Date(video.created_at).toLocaleDateString('en-IN', {
            day: 'numeric', month: 'long', year: 'numeric'
          })}
        </p>
      </div>
    </div>
  );
}
```

**Step 3 — Update the video detail page to use VideoPlayerClient**

Read `frontend/src/app/dashboard/videos/[id]/page.tsx` first.

The page is an async server component. Update it to:
1. Fetch the video record server-side using the token from cookies()
2. If video not found, call notFound() from next/navigation
3. Pass the full video object to VideoPlayerClient as a prop

The page should look roughly like:
```tsx
// NO use client — this is a server component
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import api from '@/lib/api';
import VideoPlayerClient from './_components/VideoPlayerClient';

export default async function VideoDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const cookieStore = cookies();
  const token = cookieStore.get('vod_token')?.value;

  if (!token) notFound();

  const video = await api.getVideo(params.id, token).catch(() => null);

  if (!video) notFound();

  return (
    <div className="max-w-4xl mx-auto p-6">
      <VideoPlayerClient video={video} />
    </div>
  );
}
```

**Step 4 — Verify api.getVideo() exists in api.ts**

```bash
grep -n 'getVideo\|video.*id\|\/videos\/' frontend/src/lib/api.ts
```

If it does not exist, add it:
```ts
async getVideo(id: string, token: string): Promise<Video> {
  const res = await fetch(`${BASE_URL}/api/videos/${id}`, {
    headers: { Cookie: `vod_token=${token}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Video not found');
  return res.json();
}
```

**Step 5 — Run tests, show output.**

Write at least these tests for VideoPlayerClient
(create `frontend/src/app/dashboard/videos/[id]/_components/VideoPlayerClient.test.tsx`):

```tsx
// Test cases to cover:
// 1. Renders "Waiting to process..." when status is 'pending'
// 2. Renders "Transcoding in progress..." when status is 'transcoding'
// 3. Renders "Processing failed" when status is 'error'
// 4. Renders the S3 placeholder when status is 'ready' but file_path is null
// 5. Renders a <video> element when status is 'ready' and file_path is set
// 6. Renders video title, course, department in the metadata section
// 7. Renders description when present
// 8. Does not render description when absent
```

---

## AFTER ALL THREE FIXES

Run the full frontend test suite:
```bash
cd frontend && npm test -- --watchAll=false 2>&1
```

Show me the complete output.

Then do a manual check in the browser:
1. Start the backend: `cd backend && npm run dev`
2. Start Redis: `docker compose up -d redis`
3. Start the frontend: `cd frontend && npm run dev`
4. Login and navigate to /dashboard — confirm Sidebar shows user email without
   any loading flicker
5. Navigate between dashboard pages — confirm Sidebar does not re-fetch on each nav
6. Go to any video detail page — confirm VideoPlayerClient renders
7. If a video with status 'pending' exists, confirm it shows the waiting state
8. If a video with status 'ready' and a file_path exists, confirm the player renders

Show me what you observe for each of the 8 steps.

Then produce this summary:

```
FIX 1 — Sidebar server prop:           DONE / FAILED
FIX 2 — Upload processing state:       DONE / FAILED
FIX 3 — VideoPlayerClient:             DONE / FAILED

Tests before this session: XX passing
Tests after this session:  XX passing
New tests added:           XX

Browser checks:
  Sidebar no flicker:        YES / NO
  Sidebar no re-fetch on nav: YES / NO
  Video detail page renders:  YES / NO
  Pending state shown:        YES / NO
  Player renders for ready:   YES / NO
```

---

## WHAT NOT TO DO

- Do not add `use client` to any page.tsx or layout.tsx
- Do not read auth from localStorage or document.cookie in any component
- Do not write raw fetch() calls — use api.ts methods
- Do not build the signed CloudFront URL — that is Phase 4 (blocked on AWS)
- Do not add HLS.js — the video player uses native <video> for now, HLS comes in Phase 4
- Do not touch backend files
- Do not touch middleware.ts unless a route guard is genuinely broken
- If you find something broken that is not in this list, flag it as a note — do not fix it silently
