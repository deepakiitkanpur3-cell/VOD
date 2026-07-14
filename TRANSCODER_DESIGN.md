# Transcoder Service — Design

Status: **approved, not yet implemented** · Date: 2026-07-13

## Context

The frontend is already built for transcoding; the backend has never produced it.

- `videos.status` CHECK already permits `'pending' | 'transcoding' | 'ready' | 'error'`
  (`migrations/000000_initial_schema.sql:19`). Nothing has ever written `'transcoding'`.
- `VideoPlayerClient.tsx:227` already renders a "Transcoding in progress…" spinner,
  `:237` an error state. `VideoGrid.tsx:8` already has a `transcoding` tab with a
  spinner badge. `analytics.ts:26` already reports `transcodingCount`.
- `assembleUpload()` (`upload.ts:508`) jumps `pending → ready` synchronously the moment
  chunks are concatenated. That single line is the seam.

So the work is to make the backend produce a state the UI is already waiting for.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| Queue | **BullMQ** | Redis is already a hard startup requirement (`server.ts:18`) and `ioredis` is already wired, so this adds a dependency but **zero new infrastructure**. Gives retries, backoff, concurrency, dead-letter and crash recovery. Alternative considered and rejected: hand-rolling `BRPOPLPUSH` + heartbeat + stuck-job reaper on the existing ioredis — a lot of subtle code to get job durability right, and getting it wrong means silently losing a 40-minute transcode. |
| Worker | **Separate process, same repo** (`npm run worker`) | ffmpeg is CPU-bound. A child process won't block the event loop, but it will starve request handling on the same box. Separate entrypoint sharing `db`/`redis`/`config` keeps one codebase while allowing workers to scale independently later. |
| Output | **HLS, 2–3 rung ABR ladder** | Adaptive bitrate is what Bunny CDN was providing and what makes playback survive a bad campus connection. |

## Blockers that must be handled

These are the parts that will silently break if ignored.

### 1. The 5-minute polling ceiling (frontend)

`UploadFileClient.tsx:17-18` — `INTERVAL_MS = 5_000`, `MAX_POLLS = 60`. After 5 minutes
the client gives up and shows **"Processing timed out."** A real lecture transcode blows
straight through that.

Fix: ffmpeg reports progress (`-progress pipe:1`); the worker writes a percentage to
Redis (`transcode:progress:<videoId>`, short TTL). `GET /:id/status` returns it while
`status = 'transcoding'`. The client shows real progress and drops the fixed poll ceiling
in favour of a stall timeout (no progress movement for N minutes → error).

### 2. `file_path` is relative to the process cwd

`config.uploadDir` defaults to `./uploads` and `join()` normalises it, so rows contain
`uploads/<uuid>.mp4` — **relative**. A worker process started from a different cwd would
fail to find every file, silently. Fix: resolve `uploadDir` to an absolute path at startup
and store absolute paths for new rows. Existing rows keep working because the stream route
reads `file_path` straight from the DB.

### 3. Row-Level Security will bite the worker

Every `videos` write goes through the `app.org_id` GUC (`migrations/000010`, `db/client.ts`).
The worker runs outside any request, so it has no tenant context. It **must** call
`enterTenantOrg(orgId)` around its writes (job payload carries `orgId`) or its `UPDATE`
silently affects zero rows.

### 4. HLS segment authentication

A player fetches `master.m3u8`, then a variant playlist, then *hundreds* of `.ts` segments —
each a separate authenticated request. The scoped media tokens added on 2026-07-13
(`POST /api/videos/media-token`, video-pinned, read-only) are the right primitive.

The playlists on disk hold **relative** URIs. The serving routes rewrite playlist bodies
on the fly, appending the caller's media token to each URI. Playlists are small text files,
so per-request rewriting is cheap, and no token is ever written to disk.

### 5. ffmpeg on untrusted input is an attack surface

- `ffprobe` first: reject anything without a real video stream; cap duration and resolution.
- `spawn` with an argv **array**, never a shell string. Paths are server-generated UUIDs,
  never user input.
- `-nostdin`, plus a hard wall-clock timeout scaled to source duration.

## Storage layout

Per-video directory, replacing today's flat `uploads/<uuid>.mp4`:

```
uploads/
  videos/<videoId>/
    original.mp4          # assembled upload, kept for re-transcode
    hls/
      master.m3u8
      360p/index.m3u8 + seg_*.ts
      720p/index.m3u8 + seg_*.ts
      1080p/…             # only when the source justifies it
  thumbnails/<uuid>.jpg   # unchanged
```

Existing flat files are not migrated — old rows keep their `file_path` and keep streaming
through the existing Range route.

## Schema (migration `000011`, via node-pg-migrate)

```sql
ALTER TABLE videos
  ADD COLUMN hls_path     TEXT,      -- relative path to master.m3u8, NULL until ready
  ADD COLUMN duration_sec INTEGER,   -- from ffprobe
  ADD COLUMN width        INTEGER,
  ADD COLUMN height       INTEGER;
```

No new `status` values — `pending → transcoding → ready | error` fits the existing CHECK
constraint. Progress lives in Redis, not the DB, to avoid an update storm.

## ABR ladder

| Rung | Resolution | Video bitrate | Audio |
|---|---|---|---|
| 360p | 640×360 | 800 kbps | 96 kbps |
| 720p | 1280×720 | 2800 kbps | 128 kbps |
| 1080p | 1920×1080 | 5000 kbps | 128 kbps |

**Never upscale** — a rung is only emitted when the source height is at least that rung's
height. A 480p source produces a 360p rung only.

Single ffmpeg invocation, `-var_stream_map` fanning out to per-rung playlists, 6-second
segments, `-hls_playlist_type vod`.

## Pipeline

```
final chunk assembled
  → status = 'transcoding', enqueue { videoId, orgId, inputPath }
  → worker: ffprobe (validate, read duration/width/height)
  → worker: ffmpeg → hls/ (progress → Redis)
  → worker: enterTenantOrg(orgId); UPDATE videos SET hls_path, duration_sec,
            width, height, status = 'ready'
  → failure: BullMQ retries (backoff); on final failure status = 'error',
             partial hls/ dir removed
```

`GET /:id/stream` currently gates on `status = 'ready'`, so a video is not playable mid-
transcode — which is correct, and exactly what the existing UI spinner is for.

## Milestones

- **M0 — Foundations.** Absolute `uploadDir`; per-video storage layout; migration `000011`.
- **M1 — Queue + worker skeleton.** BullMQ wired, `npm run worker`, enqueue on assembly,
  status transitions, job does nothing but flip status. Proves the state machine and
  polling end-to-end *before* ffmpeg is in the picture.
- **M2 — ffprobe + single-rung HLS + progress reporting.** Real transcoding, 720p only.
- **M3 — ABR ladder.** 3 rungs, no upscaling.
- **M4 — HLS serving + player.** Playlist routes with media-token rewriting; frontend
  switches to `hls.js` (a new frontend dependency — only Safari plays HLS natively).
- **M5 — Hardening.** Retries, stalled-job reaper, ffmpeg-generated poster frame (only
  when the user supplied no thumbnail), cleanup policy for originals.

## Open questions

- Retention: keep `original.mp4` forever (enables re-transcode, doubles storage) or delete
  once `ready`?
- Is a 1080p rung wanted at all, given campus bandwidth and the CPU cost per upload?
