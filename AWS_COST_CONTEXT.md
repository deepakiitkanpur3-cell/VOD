# AWS Hosting — Cost Optimization Context

**Purpose:** hand this to an assistant (or a cloud architect) as the complete, factual
starting context for designing a cost-efficient AWS deployment of this product. Every
claim below was verified against the code on 2026-07-13 and carries a `file:line`
reference. Nothing here is aspirational — where something doesn't exist, it says so.

**Deliberately contains no dollar figures.** Prices change and vary by region; inventing
them would poison the analysis. What this document gives you instead is the *shape* of the
cost — which resources scale with what, and which design choices already in the code make
things cheaper or more expensive.

---

## 1. What the product is

An in-house video-on-demand platform for IIT Kanpur's LMS, built to replace a Bunny CDN
dependency. Admins/operators upload lecture videos; users watch them. Multi-tenant
(`organizations` table), with per-org data isolation enforced both in the application layer
and by Postgres Row-Level Security.

**Current deployment status: none.** There is no AWS account footprint, no Terraform, no
CloudFormation/CDK, no VPC, no Dockerfile for either service, and no CI/CD. The only
infra-as-code in the repo is a `docker-compose.yml` that starts Redis. Postgres runs
natively on the dev box. **This is a greenfield deployment**, which is good news: nothing
has to be un-picked.

## 2. Current architecture (as-is)

```
Browser ──────────────► Next.js 16 server (SSR, Node)   ── 3-4 internal calls/pageview ──►┐
   │                                                                                       │
   ├── login/register, uploads, thumbnails, VIDEO STREAMING ──────────────────────────────►│
                                                                                           ▼
                                                                          Fastify 4 API (Node, :4000)
                                                                                   │
                                                              ┌────────────────────┼──────────────────┐
                                                              ▼                    ▼                  ▼
                                                        PostgreSQL             Redis            LOCAL DISK
                                                        (RLS enabled)      (mandatory)      ./uploads (videos!)
```

The browser talks to **both** servers directly. The backend is not, and cannot currently
be, a private-subnet service — see §6.1.

---

## 3. Cost drivers, ranked

Ordered by what will actually dominate the bill at any realistic scale.

### 3.1 Video egress and streaming compute — by far the biggest, and the least optimized

**Every single byte of every video is read off local disk and piped through the Node
process.** `backend/src/routes/videos.ts:478`:

```ts
return reply.send(createReadStream(filePath, { start, end }));
```

There is **no CDN, no CloudFront, no S3 pre-signed URL, no `X-Accel-Redirect`/`X-Sendfile`
offload path**. Grepping `backend/src` for `s3`, `presign`, `cloudfront`, `X-Accel` returns
zero hits. Consequences:

- Egress is billed at instance/NAT rates, not CDN rates, and scales **linearly with watch
  minutes**.
- Instance count scales with **concurrent streams**, not request rate — each viewer holds
  an open file descriptor and a Node stream for the duration of playback.
- A cache-hit at a CDN edge would cost a fraction of this. Today the hit rate is
  structurally zero.

Also: max upload is **10 GB** (`backend/src/config.ts:16`), and a *malformed* `Range`
header causes the whole file to be served in one response (`videos.ts:480-484`, correct per
RFC 7233) — so a single request can pull 10 GB through Node.

**This is the number one thing to fix.** See §5.1 for why the code is already unusually
well-positioned to fix it cheaply.

### 3.2 RDS — the `video_views` table and the analytics queries

`video_views` grows at **one row per user, per video, per 10 seconds of playback**
(throttle at `videos.ts:407-408`, client flushes ~every 15s). Rough arithmetic: 1,000
concurrent viewers ≈ 100 rows/sec ≈ **8.6 M rows/day**. Nothing prunes, partitions, rolls
up, or archives this table.

The analytics queries on top of it are the expensive shape, not the expensive count
(`backend/src/routes/analytics.ts`):

- `GET /api/analytics/watch-time` runs **three** queries per page load, two of which are
  `LEFT JOIN video_views ⋈ videos` + `GROUP BY v.id` over the org's **entire view
  history** (`analytics.ts:94-106`, `:112-124`).
- `SELECT COUNT(*) FROM video_views WHERE video_id=$1 AND source='live'` (`analytics.ts:197`)
  is an unbounded scan of one video's full history, on every per-video stats page load.
- **The supporting indexes don't exist.** `video_views` has only
  `video_views_video_id_idx` and `video_views_viewed_at_idx` (both single-column,
  `migrations/000002:11-12`). There is **no index on `source`**, and **no composite
  `(video_id, viewed_at)`**. The weekly query filters on `viewed_at >= NOW() - INTERVAL
  '7 days' AND source='live'` and nothing supports it.
- On top of every one of these, the **RLS policy on `video_views` is a correlated
  subquery** re-evaluated per row (`migrations/000010:59-64`).

Nothing is cached — analytics is recomputed from scratch on every dashboard load. This
table and these queries will size your RDS instance long before anything else does.

### 3.3 Compute — and one specific event-loop landmine

- **`bcryptjs` at cost factor 12.** That's the *pure-JS* bcrypt, not the native binding
  (`backend/package.json:23`, used at `auth.ts:109`, `auth.ts:197`). At rounds=12 this is
  roughly 300–600 ms of **synchronous, event-loop-blocking** work **per login**. Login
  throughput is therefore ~2–3/sec/core, and while it's hashing, that instance serves
  *nothing else*. This is the single biggest CPU item today and it directly sizes your
  instances.
- `statSync()` on the video streaming hot path (`videos.ts:450`, `:514`) — a synchronous
  filesystem call per stream request. Harmless on local SSD; **on EFS it blocks the event
  loop for a network round-trip**, which matters a lot if you pick EFS as the shared-storage
  answer (see §6.1).
- No transcoding exists today. That changes — see §7.

### 3.4 Postgres connections — likely your first throughput ceiling

`backend/src/db/client.ts:5` creates the pool with **no `max`**, so `pg` defaults to
**10 connections per process**. Worse, because of the RLS `SET LOCAL` pattern, *every
authenticated query checks out a dedicated client and costs three round-trips*
(`client.ts:37-53`): `set_config` → the real query → reset.

An analytics pageview = 3 queries = 3 checkouts from a pool of 10. Audit-log writes take a
*fourth* dedicated client with an explicit `BEGIN`/`COMMIT` (`lib/audit.ts:22-45`). Plan
RDS `max_connections` around `10 × N_instances`, and expect this to bottleneck before CPU
does. **RDS Proxy is worth pricing** given the connection-per-query pattern.

### 3.5 Storage — grows forever, never shrinks

**`DELETE /api/videos/:id` never deletes the file from disk.** `videos.ts:354`:

```ts
await db.query('DELETE FROM videos WHERE id = $1', [request.params.id]);
```

No `unlink(file_path)`, no `unlink(thumbnail_path)`. The row goes away, so **nothing is
left pointing at the bytes and no sweeper can ever find them.** Every deleted video leaks
its storage permanently. At 10 GB max per file this is a real, unbounded, unreclaimable
line item. *(This is a genuine bug, not just a cost issue.)*

Also note peak disk during a chunked upload is **2× the file size** — all `.part` files
remain on disk while `assembleUpload` concatenates them, and only then is the tmp dir
removed (`upload.ts:491-513`). Chunk size is 5 MB (`upload.ts:41`).

### 3.6 NAT / data-transfer hairpin — a self-inflicted, avoidable cost

`frontend/src/lib/api.ts:1`:

```ts
const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
```

The `NEXT_PUBLIC_` prefix means this value is **inlined into the browser bundle at build
time**, and there is only *one* BASE. So the **SSR server uses the same public hostname the
browser does.** Every server-side call (3–4 per authenticated pageview, see §4.2) egresses
out to the public ALB and back in — traversing NAT/data-transfer on traffic that should
never leave the VPC.

Fix is cheap and should be done before launch: a second, server-only env var (no
`NEXT_PUBLIC_` prefix) pointing at an internal hostname/service-discovery name, used by
`serverHeaders`-based calls. Split-horizon DNS also works.

---

## 4. Component detail

### 4.1 Backend — Fastify 4 (Node)

- Entry `backend/src/server.ts`, port 4000, host `0.0.0.0`.
- **Health check exists** — `GET /health` (`app.ts:109`). Ready to use as an ALB/ECS target
  health check.
- Dependencies are minimal and **pure-JS — no native compilation** (`bcryptjs`, not
  `bcrypt`). Container images will be small and build fast. No AWS SDK, no S3 client, no
  ffmpeg, no queue library present today.
- Hard-fails at boot without `JWT_SECRET`, `REDIS_URL`, `DB_USER`, `DB_PASSWORD`
  (`server.ts:8-34`) — good 12-factor behavior, plays well with Secrets Manager / SSM.
- **No TLS config for Postgres.** `config.db` is only `{host, port, database, user,
  password}` (`config.ts:8-14`) — no `ssl` key. **Connecting to RDS with `rds.force_ssl=1`
  will require a code change.** Flag this early; it's a 3-line fix but it will block your
  first deploy.
- CORS is pinned to a single `FRONTEND_URL` (`app.ts:24`) — one origin per deployment.

### 4.2 Frontend — Next.js 16.2.9 / React 19.2.4

**Only 2 of 8 routes are cacheable, and it is structurally impossible to make the rest
cacheable.**

| Route | Mode | Why |
|---|---|---|
| `/login`, `/register` | **STATIC** | already correctly marked `export const dynamic = 'force-static'` |
| `/dashboard`, `/analytics`, `/team`, `/dashboard/videos/[id]`, `/upload/*` | **DYNAMIC, every request** | `cookies()` + per-user, org-scoped data |

- **Zero caching anywhere.** No ISR, no `revalidate`, no `unstable_cache`, no
  `revalidateTag`/`revalidatePath`. Every server-side fetch in `lib/api.ts` is explicitly
  `cache: 'no-store'` (`api.ts:132,146,193,225,234,244,276,355`).
- **A static export (`output: 'export'` → S3+CloudFront) is impossible.** `cookies()` in
  four layouts and four pages, `proxy.ts` middleware, `redirect()`, and a dynamic
  `[id]` route with no `generateStaticParams` all require a compute layer. Even without
  those, the pages render per-user org-scoped data that is not shareable across users.
  **You need a real Node server** (App Runner / ECS Fargate / Amplify SSR / Lambda adapter).
- **Four near-identical layouts each make an `api.me()` round-trip on every render**
  (`dashboard/layout.tsx:7-14` and byte-identical logic in `team/`, `analytics/`,
  `upload/`). A single `/dashboard` request fires **3** backend calls; `/dashboard/videos/[id]`
  fires **4**, and two of them are sequentially awaited rather than `Promise.all`'d
  (`videos/[id]/page.tsx:25,32`). This is pure per-request overhead — the most obvious
  latency *and* cost win available in the frontend.
- **`output: 'standalone'` is NOT set** in `next.config.ts`. Setting it is close to free and
  cuts image size, ECR storage, and cold-start meaningfully. Do this.
- `next.config.ts` bakes `NEXT_PUBLIC_API_URL` into the CSP headers at **build time**, so
  the frontend build artifact is environment-specific (can't promote one image dev→prod).
- Build requires **network access to `fonts.googleapis.com`** (`next/font/google` at
  `layout.tsx:2`). This will break a sandboxed/VPC-isolated CI build. Fonts are self-hosted
  at runtime (good), but the *build* needs egress.

### 4.3 Database — PostgreSQL

Tables: `users`, `videos`, `organizations`, `video_views`, `audit_log`. Migrations via
`node-pg-migrate` (`backend/migrations/`, 11 applied).

- **RLS is enabled** on `videos`, `users`, `video_views` (`migrations/000010`), driven by an
  `app.org_id` session GUC set per-query. This is a genuine security asset but it has the
  cost consequences in §3.4 (connection-per-query) and §3.2 (correlated subquery on
  `video_views`).
- **`audit_log` is append-only**, trigger-enforced immutable, with a UUIDv7 PK and JSONB
  metadata (`migrations/000007`). It grows monotonically by design. Consider a retention /
  archive-to-S3 policy — it's a compliance artifact, not hot data.
- Indexes are adequate for `users`/`videos`/`audit_log` and **inadequate for
  `video_views`** (see §3.2).

### 4.4 Redis — mandatory, but tiny

`server.ts:18-22` throws at boot without `REDIS_URL`. **ElastiCache (or equivalent) is not
optional.** Two connections per process (`lib/redis.ts:4,12`).

| Key | TTL | Notes |
|---|---|---|
| `refresh:<userId>:<tokenId>` | 7 days | ~60 B |
| `upload:session:<uploadId>` (HASH) | 24 h | ~200–400 B |
| `upload:chunks:<uploadId>` (SET) | 24 h | up to 5000 members |
| `upload:assembling:<uploadId>` | 60 s | assembly lock |
| `view-throttle:<userId>:<videoId>` | 10 s | |
| rate-limit counters | 1 min – 1 h | |

**Total data volume is trivial** — the smallest ElastiCache node class is ample. You are
paying for *availability*, not capacity. Size accordingly and don't over-provision.

One caveat: `auth.ts:17-26` does a `SCAN MATCH refresh:<userId>:*` — an O(keyspace) walk,
not O(matches), on every refresh-token replay check. Cheap now; a CPU concern at large
keyspaces.

---

## 5. Design choices already in the code that REDUCE cost

These are real assets. Do not accidentally undo them.

### 5.1 Scoped media tokens map perfectly onto CloudFront signed URLs

Added 2026-07-13. `POST /api/videos/media-token` mints a **short-lived (2 h), read-only,
video-pinned** token that authorizes exactly one video's bytes and **cannot call the rest of
the API** (`videos.ts:40`, and the `authenticate` guard in `app.ts` rejects it everywhere
else).

This is *precisely* the shape of a **CloudFront signed URL / signed cookie**. The hard part
of putting a CDN in front of authenticated video — "how do I authorize an edge request
without handing out a session credential?" — **is already solved and already shipped.**
Swapping `?token=<media-jwt>` for a CloudFront signed URL is a contained change to one
minting endpoint and one URL builder, not an architectural rework. This is the single
highest-leverage cost move available and the codebase is already set up for it.

### 5.2 Video and thumbnail bytes never touch the Next.js server

All heavy traffic (`<video>` streams, `<img>` thumbnails, chunked upload PUTs) goes
**browser → backend directly**, bypassing Next entirely (`VideoPlayerClient.tsx:180`,
`api.ts:199-203`, `api.ts:301-347`). Next servers are an expensive place to stream bytes
from; this design already avoids it. It also means large-file ingress never hits a Lambda
body-size limit.

### 5.3 Chunked, resumable upload (5 MB chunks)

`upload.ts:41` — uploads are chunked and resumable. A dropped connection on a 10 GB upload
doesn't re-transfer the whole file. That's directly less ingress and less wasted compute.

### 5.4 No `next/image`

Thumbnails use raw `<img>` (`VideoGrid.tsx:40`), served by the backend. `next/image` is
never imported. On Amplify/Vercel-style hosting the image optimizer bills per optimized
image — **this app has zero exposure to that.** Keep it that way.

### 5.5 Native `<video>`, no player library

`VideoPlayerClient.tsx:214` uses a bare `<video>` element — no video.js, no shaka. Real
bundle savings. *(Note: the planned HLS work will require `hls.js`, since only Safari plays
HLS natively. That's a necessary regression on this point.)*

### 5.6 Stateless JWT auth + Redis-backed rate limiting

Auth is stateless JWT (`app.ts`), and rate limiting is **Redis-backed** as of 2026-07-13
(`app.ts:41-45`) — so counters are shared across instances and **no sticky sessions are
needed for auth or rate limiting**. Cheaper, simpler ALB config.

### 5.7 `/login` and `/register` are already `force-static`

The only two CDN-cacheable HTML routes are already correctly marked. Nothing to do.

### 5.8 Minimal, pure-JS dependency tree

No native modules anywhere in the backend → small, fast-building container images, low ECR
storage, fast cold starts.

---

## 6. Blockers that must be resolved before a cost-efficient deploy

### 6.1 Local filesystem is load-bearing — this blocks horizontal scaling outright

`videos.file_path` holds a **local path**, and the stream route does `statSync()` +
`createReadStream()` on it (`videos.ts:450,478`). **A video uploaded to instance A cannot
be served by instance B.** With more than one instance you get random
`404 "Video file not found on disk"`.

It's worse for uploads: chunk `.part` files are written to **local disk** keyed by
`uploadId` (`upload.ts:390-391`) while the *session* lives in shared Redis. So chunk 0 can
land on instance A and chunk 1 on instance B, and assembly will fail on whichever instance
gets the last chunk. The Redis assembly lock (`upload.ts:406`) correctly guards
*concurrency* but does nothing about *locality*. **Chunked upload today requires either a
single instance or shared storage** — and stickiness alone isn't sufficient, because the
session TTL is 24 h and an LB can rebalance mid-upload.

Three ways out, in increasing order of both effort and payoff:

1. **Single instance.** Cheapest to build, zero HA, caps you hard. Fine for a pilot.
2. **EFS mounted at `UPLOAD_DIR` on every task.** Unblocks multi-instance with almost no
   code change. But: EFS is billed on storage *and* on IOPS/throughput, `statSync` on the
   hot path now costs a network round-trip **on the event loop**, and N instances each run
   the hourly orphan sweeper over the same tree (`upload.ts:541`), multiplying billable
   metadata IOPS. **Workable but the most expensive steady state of the three.**
3. **S3 + CloudFront.** The real answer. Uploads go to S3 (multipart maps cleanly onto the
   existing 5 MB chunking), `file_path` becomes an S3 key, and reads are served by
   CloudFront via signed URLs — which, per §5.1, the media-token design already
   anticipates. **This removes §3.1 (the largest cost driver) almost entirely** and makes
   the API stateless and freely scalable. Highest effort, and by a wide margin the best
   long-run economics.

Also: `UPLOAD_DIR` defaults to the **relative** path `./uploads` (`config.ts:15`), so it's
sensitive to the container's working directory. Already flagged as a live bug in
`TRANSCODER_DESIGN.md`.

### 6.2 The backend must be publicly reachable

The browser calls the backend directly for login, uploads, thumbnails and video
(§4.2/§5.2). It **cannot** be tucked into a private subnet behind the frontend. It needs its
own public ALB/CloudFront origin. Plan the VPC accordingly — and see §3.6, because the SSR
server currently reaches it *through that same public path*.

### 6.3 Missing deploy artifacts, entirely

**No Dockerfile for the backend. No Dockerfile for the frontend. No CI/CD of any kind.**
The `docker-compose.yml` only defines Redis. Whatever hosting you choose, the build and
deploy pipeline has to be created from scratch. This was already the #1 structural gap in
the 2026-07-07 code review and it is still open.

---

## 7. The planned transcoder changes the cost profile

Designed and approved on 2026-07-13, **not yet implemented** — full design in
`TRANSCODER_DESIGN.md`. Decisions: **BullMQ** queue, **separate worker process**, **HLS with
a 2–3 rung ABR ladder** (360p/720p/1080p, never upscaling).

Cost implications to plan for:

- **ffmpeg is CPU-bound and bursty** — the classic case for **Spot / Graviton**. The design
  deliberately puts the worker in a *separate process* precisely so it can be scaled and
  priced independently of the API. A Spot-backed, scale-to-zero worker fleet (ECS/Batch)
  fits this perfectly. **Also worth pricing AWS Elemental MediaConvert** as a managed
  alternative — it removes the worker fleet entirely, and for bursty low-volume workloads
  it can genuinely beat running your own instances.
- **Storage goes UP.** An ABR ladder means storing 2–3 renditions *plus* (per the open
  question in the design doc) possibly the original. Budget roughly 2–4× current per-video
  storage. This makes S3 lifecycle policies (Standard → Infrequent Access → Glacier for
  originals/audit logs) worth configuring from day one.
- **Egress goes DOWN, meaningfully.** ABR means a viewer on a poor connection pulls the
  360p rung instead of the full-fat original — the whole point. Combined with a CDN this is
  a large reduction in billed bytes.
- **HLS segments are extremely CDN-cacheable** — small, immutable, static files. Unlike
  today's single-file Range streaming through Node, HLS + CloudFront is close to the ideal
  case for edge caching. **The transcoder and the CDN migration should be planned
  together**; each makes the other much more valuable.
- Once HLS lands, `hls.js` becomes a required frontend dependency (only Safari plays HLS
  natively), giving back some of §5.5.

---

## 8. What we still need to size anything

None of these are knowable from the code. **Ask before proposing instance sizes** — every
recommendation below the architecture level depends on them:

- Peak **concurrent viewers** (this, not total users, sizes the streaming tier).
- Total **hours of video** stored, and expected growth per semester.
- Average video **length and source resolution** (drives transcode CPU-minutes and the ABR
  ladder's storage multiplier).
- **Watch-hours per month** (the single biggest input to the egress bill).
- Uploads per week, and typical file size (10 GB is the *ceiling*, not the norm).
- Number of orgs/tenants, and whether they need isolation beyond RLS.
- Availability requirement: is a **single-AZ, single-instance pilot** acceptable to start?
  (Materially cheaper, and given §6.1 it is the *only* thing that works without either
  shared storage or the S3 migration.)
- Region — Mumbai (`ap-south-1`) presumably, given IIT Kanpur.

---

## 9. Suggested reading order for whoever picks this up

1. §3.1 (video egress) and §6.1 (local disk) — these are the same problem wearing two hats,
   and solving it with S3 + CloudFront is the dominant decision. Everything else is rounding
   error by comparison.
2. §5.1 — read this before designing the CDN auth story. It is already half-built.
3. §3.2 — `video_views` and the analytics queries will size RDS. Cheap to fix now
   (composite index + rollup table), expensive to fix at 100 M rows.
4. §7 — plan the transcoder and the CDN migration together, not sequentially.
