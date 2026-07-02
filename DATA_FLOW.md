# VOD Platform — Data Flow

Reflects the code as it actually exists (not the original Go/Python microservices brief).
Two-tier app: Next.js frontend (`:3000`) + Fastify backend (`:4000`) + PostgreSQL + Redis + local disk.

## 1. System components

```mermaid
flowchart LR
    subgraph Browser
        UI[Next.js UI\nSSR pages + client components]
    end

    subgraph Frontend["Next.js (:3000)"]
        SSR[Server Components\ndashboard, video/:id]
        API_LIB[lib/api.ts\nfetch / XHR wrapper]
    end

    subgraph Backend["Fastify API (:4000)"]
        AUTH[auth routes]
        VIDEOS[video routes]
        STREAM[stream route]
        UPLOAD[upload routes]
        ANALYTICS[analytics routes]
        USERS[user routes]
    end

    PG[(PostgreSQL\nusers, videos, video_views)]
    REDIS[(Redis\nrefresh tokens,\nupload sessions)]
    DISK[(Local disk\nbackend/uploads/)]

    UI -->|credentials: include| API_LIB
    SSR -->|cookie forwarded as\nCookie header| Backend
    API_LIB --> Backend

    AUTH --> PG
    AUTH --> REDIS
    VIDEOS --> PG
    UPLOAD --> PG
    UPLOAD --> REDIS
    UPLOAD --> DISK
    STREAM --> PG
    STREAM --> DISK
    ANALYTICS --> PG
    USERS --> PG
```

## 2. Auth (register / login / refresh)

```mermaid
sequenceDiagram
    participant B as Browser
    participant F as Fastify /api/auth
    participant PG as PostgreSQL
    participant R as Redis

    B->>F: POST /login {email, password}
    F->>PG: SELECT password_hash WHERE email
    Note over F: bcrypt.compare (DUMMY_HASH if no user\n— timing-safe, OWASP-01)
    F->>R: SET refresh:<userId>:<tokenId> EX 7d
    F-->>B: Set-Cookie vod_token (15m)\nSet-Cookie vod_refresh (7d)\nbody: {user}

    Note over B,F: Access token expires after 15 min
    B->>F: POST /refresh (vod_refresh cookie)
    F->>R: GET refresh:<userId>:<tokenId>
    alt token present (normal case)
        F->>R: DEL consumed token
        F->>R: SET new refresh:<userId>:<newTokenId>
        F-->>B: new vod_token + vod_refresh cookies
    else token missing (replay/reuse)
        F->>R: DEL all refresh:<userId>:*  (revoke everything)
        F-->>B: 401
    end
```

## 3. Resumable chunked upload

```mermaid
sequenceDiagram
    participant B as Browser (UploadFileClient)
    participant F as Fastify /api/videos/:id/upload
    participant R as Redis
    participant D as Disk

    B->>F: POST /:id/upload/init {totalChunks, mimetype, ...}
    F->>PG: verify video pending + ownership
    F->>R: HSET upload:session:<uploadId> (TTL 24h)
    F->>D: mkdir uploads/tmp/<uploadId>/
    F-->>B: {uploadId, chunkSizeBytes: 5MB}

    loop each 5MB chunk
        B->>F: POST /:id/upload/chunk\n(X-Upload-Id, X-Chunk-Index, raw bytes)
        F->>R: HGETALL session / validate
        F->>D: write <index>.part
        F->>R: SADD upload:chunks:<uploadId> <index>
        F-->>B: {receivedChunks, totalChunks}
    end

    Note over F: SCARD chunks == totalChunks
    F->>D: stream all .part files → final file
    F->>PG: UPDATE videos SET file_path, status='ready'
    F->>D: rm tmp dir
    F->>R: DEL session + chunks keys
    F-->>B: {complete: true, status: 'ready'}
```

Client-side resume: `sessionStorage.vod_active_upload` (`{uploadId, videoId, totalChunks, fileName}`)
survives a refresh; on mount, `GET /upload/status` + `findFirstMissingChunk()` picks up where it left off.

## 4. Playback

```mermaid
sequenceDiagram
    participant B as Browser
    participant SSR as Next.js Server Component
    participant F as Fastify /api/videos/:id/stream
    participant PG as PostgreSQL
    participant D as Disk

    B->>SSR: GET /dashboard/videos/:id
    SSR->>SSR: read vod_token from cookies()
    SSR->>F: GET /api/videos/:id  (Cookie header)
    F->>PG: SELECT * FROM videos WHERE id
    F-->>SSR: video row
    SSR-->>B: HTML + <video src=".../stream?token=...">

    B->>F: GET /:id/stream?token=... (Range: bytes=...)
    F->>F: verify JWT (cookie OR ?token=)
    F->>PG: SELECT file_path, status
    F->>D: createReadStream(file_path, {start, end})
    F-->>B: 206 Partial Content (video bytes)
```

No transcoding occurs — the raw uploaded file is served directly with HTTP Range support.
`status` values `transcoding`/`error` exist in the schema but nothing transitions videos into them.

## 5. Video edit / delete / per-video view count (added 2026-07-02 — was previously a gap)

Backend `PATCH /api/videos/:id` and `DELETE /api/videos/:id` existed since the earliest
video routes but had **no frontend wiring at all** — no `lib/api.ts` methods, no UI. Added:

```mermaid
sequenceDiagram
    participant B as Browser (VideoPlayerClient.tsx)
    participant API as lib/api.ts
    participant F as Fastify /api/videos/:id
    participant PG as PostgreSQL

    Note over B: Edit
    B->>API: updateVideo(id, {title, course, department, description, language})
    API->>F: PATCH /api/videos/:id
    F->>PG: SELECT uploaded_by WHERE id  (ownership check)
    alt owns the video
        F->>PG: UPDATE videos SET ... RETURNING *
        F-->>B: 200 updated row → router.refresh() → edit form closes
    else not the owner
        F-->>B: 403 Forbidden → error banner stays in the open form
    end

    Note over B: Delete (two-click inline confirm, no native confirm())
    B->>API: deleteVideo(id)
    API->>F: DELETE /api/videos/:id
    F->>PG: SELECT uploaded_by WHERE id  (same ownership check)
    F->>PG: DELETE FROM videos WHERE id  (cascades to video_views via FK)
    F-->>B: 204 → router.push('/dashboard')
```

Verified live end-to-end (both curl and a real headless-browser session): create → edit →
GET confirms persisted → delete → GET returns 404. Also verified the 403 path for real —
attempted an edit against a video owned by a different user and confirmed the form
correctly stays open with a "Forbidden" banner instead of silently no-opping.

**Per-video view count:** `GET /api/analytics/watch-time/:videoId` (previously only
returned the 7-day breakdown) now also returns `totalViews` — `COUNT(*) FROM video_views
WHERE video_id = $1 AND source = 'live'` (deliberately `source`-filtered, unlike the
7-day `weeklyWatchTime` array which still blends `seed` + `live`, so a brand-new video
doesn't show a confusing nonzero count from demo data). `videos/[id]/page.tsx` fetches
this server-side (`cache: 'no-store'`, same fix as section 6) alongside the video itself
and passes `totalViews` into `VideoPlayerClient`, which renders it as an "N views" badge
next to the Edit/Delete buttons. It's a snapshot as of page load, not live-incrementing
while you watch — reflects the current count on navigation/refresh, same as the
`/analytics` page.

## 6. Watch-time tracking (closed 2026-07-02 — was previously a gap)

```mermaid
sequenceDiagram
    participant V as <video> element
    participant C as VideoPlayerClient.tsx\n(useWatchTimeTracking)
    participant API as lib/api.ts\nrecordView()
    participant F as Fastify POST /:id/view
    participant PG as PostgreSQL

    V->>C: play / timeupdate events
    Note over C: accumulate currentTime deltas\n(0 < delta < 2s only — filters seeks/loops)
    loop every 15s while playing
        C->>API: recordView(videoId, pendingSeconds)
        API->>F: POST /api/videos/:id/view\n{watchDurationSec} (credentials: include, keepalive: true)
        F->>F: validate UUID + integer 1..86400
        F->>PG: SELECT id FROM videos WHERE id  (404 if missing)
        F->>PG: INSERT INTO video_views (video_id, watch_duration_sec, source='live')
        F-->>API: 204
    end
    V->>C: pause / ended event
    C->>API: recordView() — final flush
    Note over C: also flushed on component unmount\n(keepalive survives navigation away)
```

`GET /api/analytics/watch-time*` reads from the same `video_views` table this writes to —
verified live: a `POST /:id/view {watchDurationSec: 17}` call produces a `source='live'` row
in Postgres and is picked up by `GET /api/analytics/watch-time/:videoId` in the same request
cycle (floored to the nearest minute, so sub-60s pings show `views: 1, minutes: 0` until
enough accumulate).

**Frontend caching fixed (2026-07-02):** `frontend/src/app/analytics/page.tsx` originally
had `export const revalidate = 60` (Next.js ISR) *and* `lib/api.ts`'s
`getWatchTimeAnalytics()` used `next: { revalidate: 60 }` on the fetch — both cached the
whole page for up to 60s+ (ISR only revalidates lazily on the next request after the TTL,
so real-world staleness could exceed 60s). Verified the bug directly: posting a view moved
the backend's true count 16→17→18 instantly, but the SSR `/analytics` page kept serving 17.
Fixed by removing the `revalidate` export and switching the fetch to `cache: 'no-store'` —
reverified: backend count 18→19, next `/analytics` load shows 19 immediately. This route
now always does a live DB round-trip per load, matching the "Live data" badge already
shown in `AnalyticsClient.tsx`.

**`source` column (migration 003, applied 2026-07-02):** `video_views.source` is
`VARCHAR(10) CHECK (source IN ('live', 'seed'))`. Migration 003 added it with
`DEFAULT 'seed'` first (backfilling all 5,634 pre-existing rows — the demo seed data
from migration 002 — to `'seed'`), then flipped the column default to `'live'` so every
row inserted from here on defaults correctly without relying on the app to always pass
it explicitly (the app does pass it explicitly too, in `videos.ts`, for clarity).
**Closed 2026-07-02:** every `video_views` query in `analytics.ts` (`/watch-time`'s
weekly/top-5/most-watched-today, and `/watch-time/:videoId`'s weekly + total) now filters
to `source = 'live'`. Nothing shown in analytics anywhere — the individual video page or
the aggregate `/analytics` page — is seeded demo data anymore. Verified with a real
browser interaction: played a video for ~5s, confirmed 0→1 views identically on both the
video detail page and the aggregate page, then deleted that test row afterward. As of
this writing `video_views` has 5,634 `seed` rows and 0 `live` rows — the count starts
from a genuine zero and only moves on real playback.

```mermaid
flowchart LR
    videos[(videos table)] --> A1[GET /api/analytics\ncounts, storage, 30-day histogram]
    video_views[(video_views table\nsource: 'live' | 'seed')] --> A2[GET /api/analytics/watch-time*\nweekly minutes, top 5\n— filtered to source='live']
    A1 --> AnalyticsClient
    A2 --> AnalyticsClient[AnalyticsClient.tsx\nrecharts]

    seed[db/seed.ts\nmigration 002] -.source='seed' via migration 003 backfill\nnever read by analytics queries.-> video_views
    player[VideoPlayerClient.tsx\nPOST /:id/view] -.source='live'.-> video_views
```

## 7. Frontend build & test data flow

```mermaid
flowchart TB
    subgraph Build
        NEXT[next build] --> HEADERS[next.config.ts\ninjects CSP / security headers\ninto every response]
    end

    subgraph "Unit / integration (Jest + RTL)"
        COMP[Component tests\njest.mock('@/lib/api')] --> RENDER[render + user-event]
        INTEG[api.integration.test.ts\n@jest-environment node] --> MSW[msw/node\nintercepts fetch]
        MSW --> FIXTURES[inline fixtures\nper test file]
    end

    subgraph "E2E (Playwright)"
        PWCONF[playwright.config.ts\nwebServer: npm run dev] --> LIVE[real Next.js + real backend\nlocalhost:3000/4000]
        SPEC[e2e/*.spec.ts] --> LIVE
        SPEC -.seeds wizard state via.-> SESSIONSTORAGE[page.evaluate\nsessionStorage.setItem]
    end
```
