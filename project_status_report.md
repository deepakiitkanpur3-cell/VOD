# VOD Platform — Project Status Report
**Audit date:** 2026-07-01  
**Auditor:** Claude (read-only, no files modified)

---

## Part 1 — Project Timeline (Evidence-Based)

**Earliest evidence found:** 2026-06-17 18:58:03 +0530 — first and only git commit on that date (`7aec02b`): *"Initial commit: Next.js frontend + Fastify backend scaffold"*

**Confidence level:** Medium — git history exists and is clean (21 commits, zero merges, single author), but the initial commit on Jun 17 was not a true scaffold. Its commit message lists fully working features already present: login with brute-force lockout, dashboard, 2-step upload wizard, all five backend route groups, timing-safe bcrypt, and 39-line DB schema. The actual development that produced this code happened before Jun 17 and is not captured in git. For anything before that date, we have no evidence.

### Commit activity by date

| Date | Commits | Theme |
|------|---------|-------|
| 2026-06-17 | 1 | Large initial commit — full working app already present |
| 2026-06-22 | 7 | Most active day: security test suite generated, OWASP-01/02/04/05/06/08 fixes, CSP fix, two audit reports added |
| 2026-06-23 | 5 | Post-fix demo prep: UI redesign, analytics page, team page, registration page |
| 2026-06-24 | 3 | Login/register left panel redesign, math CAPTCHA added to frontend forms |
| 2026-06-25 | 1 | SSR/ISR/SSG architectural refactor — server/client component split, httpOnly cookie auth throughout frontend |
| 2026-06-29 | 3 | Phase 1 auth hardening (refresh tokens, rotating keys, replay detection), Phase 2 video hardening (UUID guard, XSS, IDOR), Redis docker-compose |
| 2026-06-30 | 1 | Resumable chunked upload (init/chunk/status routes + frontend), video player, CSP/CORP streaming fix |

**All 21 commits by:** Deepak

### Rough build phases observed

- **Pre-Jun-17 (unknown duration)** — Core app built before first commit: auth (login/register/me), video CRUD, single-shot upload, frontend with login/dashboard/upload wizard, DB schema. This phase is not visible in git.
- **2026-06-17** — First commit captures this baseline.
- **2026-06-22** — Security hardening sprint: a principal security engineer audit (`SECURITY_AUDIT_v2.md`) identified 8 OWASP violations. Test suite generated to red-light them, then fixes applied in the same day.
- **2026-06-23 to 24** — UI polish and demo preparation: redesigned login, register, dashboard, analytics, team pages. Math CAPTCHA added to frontend forms (client-side only).
- **2026-06-25** — Architecture refactor: Next.js App Router best practices applied. All pages converted to SSR/SSG/ISR with server components. httpOnly cookie auth wired throughout. Bug fixes: cookie name mismatch, CAPTCHA hydration error, registration redirect.
- **2026-06-29** — Deeper security work: refresh token rotation with Redis, per-route rate limits, UUID validation, XSS rejection pattern, file upload magic bytes, IDOR ownership checks on PATCH/DELETE.
- **2026-06-30** — Resumable chunked upload system (5 MB chunks, Redis session state, 24-hour TTL, assembly on last chunk). Video streaming CORS/CSP header fixes.

**Gaps or anomalies noticed:**
- The initial commit's commit message says "Next.js 16 + React 19" but the project actually uses Next.js 14 App Router (based on filesystem structure and package.json). The message was either aspirational or copied from a template — minor but worth noting when reading early commit metadata.
- There is a 4-day gap between Jun 25 and Jun 29 with no commits. The Jun 25 session summary confirms the refactor was complete but Playwright E2E tests were deferred — likely what was worked on (or rested through) in that gap.
- No analytics route test file (`analytics.test.ts`) was ever created despite the routes being built on Jun 23 and Jun 29.

---

## Part 2 — Overall Project Status

The backend is substantially built for its core flows: auth (register, login, refresh, logout), full video CRUD with ownership enforcement, dual upload paths (single-shot and resumable chunked), streaming with range requests, library-level analytics, and team user management. Security hardening is genuine — timing parity, rotating refresh tokens, OWASP fixes — and backed by 95 passing backend tests.

The significant gaps are: the Auth Login ticket as written on the board (requiring backend CAPTCHA + OTP) does not match the built implementation (which accepts email+password only and does frontend-only client-side math CAPTCHA); the four analytics endpoints aggregate platform-wide rather than org-scoped, have no test coverage, and read only seeded demo data because no view-ingestion write endpoint exists; and five tickets (publish/unpublish, search, settings update, CAPTCHA backend, OTP) have zero implementation. Three more (OTP verify/resend, onboarding) are blocked by open decisions. The project is roughly 50% done against the full board, with the implemented half solid and tested.

---

## Part 3 — Ticket Status Table

| # | Ticket | Status | Evidence | Notes / Gaps |
|---|--------|--------|----------|--------------|
| 1 | Organization Registration API | ⚠️ Partially Done | `backend/src/routes/auth.ts:51–109`; 6 tests in `auth.test.ts` (lines 226–349) cover 201, 409, 400, email normalisation, logo_url | **3 acceptance criteria unmet:** (a) password only validates `minLength:8` — ticket requires min 10 chars + 2 uppercase + 2 numbers + 1 special char; (b) phone validates length only (7–20 chars) — no Indian mobile format pattern (`^[6-9]\d{9}$`); (c) `org_name` schema is `minLength:1 maxLength:200` — ticket says 2–100 chars. Logo 2 MB check not enforced (logo_url is a URL string). |
| 2 | Auth Login API | ⚠️ Partially Done | `backend/src/routes/auth.ts:112–177`; tests in `auth.test.ts` lines 57–180 cover 200+cookies, 401 wrong password, 401 unknown user, 400 missing fields, email normalisation | **3 acceptance criteria unmet:** (a) `captcha-token` listed as required in ticket but backend accepts email+password only — no captcha validation in any backend handler; (b) lockout is a rate-limit per IP (5 req/15 min), not a per-account lockout after 5 consecutive failures for 1 hour; (c) no OTP trigger on successful credential match. Math CAPTCHA exists in `LoginClient.tsx:35` but is client-side only — trivially bypassed by calling the API directly. |
| 3 | AUTH-get Captcha | 🔲 Not Started | `grep -rn 'captcha' backend/src/routes --include="*.ts"` → 0 results | No backend `/captcha` endpoint at any path. Frontend has client-side math CAPTCHA (`LoginClient.tsx:35`, `RegisterClient.tsx:119`) but this is a UI widget with no Redis storage, no server verification, and no UUID token — it is not the server-side CAPTCHA system the ticket describes. |
| 4 | AUTH-verify-captcha | 🔲 Not Started | No backend `/captcha/verify` or equivalent found anywhere | Same reason as above. The ticket describes a server-side constant-time comparison against a Redis-stored answer. Nothing in `backend/src/routes/` implements this. |
| 5 | Auth Verify OTP API | 🚧 Blocked | `grep -rn 'otp\|OTP' backend/src --include="*.ts"` → 0 results | No implementation exists. Blocked by two unresolved decisions: (a) OTP delivery method (email/SMS vs TOTP) not chosen; (b) implementing this requires a breaking change to `POST /api/auth/login` which must stop issuing cookies on credential match and instead issue an `otp_token`. |
| 6 | Auth Resend OTP API | 🚧 Blocked | Same grep — 0 results | No implementation. Blocked by same delivery method decision. If TOTP is selected, this ticket becomes irrelevant and should be removed from the board. |
| 7 | Auth refresh token | ✅ Done | `backend/src/routes/auth.ts:190–246`; `auth.test.ts` lines 350–441 — 5 tests: 401 no cookie, 401 bad signature, 401 replay (Redis key missing + all tokens revoked), 200 rotate+new cookies, 401 user deleted | All key acceptance criteria confirmed in code and tests: single-use token (Redis key deleted before issuing new pair), replay detection revokes all `refresh:{userId}:*` keys, WARN log on replay, both cookies re-set with correct `maxAge`. |
| 8 | Auth Logout | ✅ Done | `backend/src/routes/auth.ts:249–270`; `auth.test.ts` lines 442–464 — 2 tests: clears both cookies, succeeds with no cookie present | Best-effort Redis key deletion confirmed (errors swallowed); both cookies cleared unconditionally; INFO log on successful decode. Idempotent (200 with no cookie). |
| 9 | Video Management: get all videos | ⚠️ Partially Done | `backend/src/routes/videos.ts:20–25`; `videos.test.ts` lines 66–99 — 3 tests: 401, list with data, empty array | Route works and tested. **Gap:** `SELECT * FROM videos ORDER BY created_at DESC` — no `WHERE uploaded_by = $1` filter. Returns all videos platform-wide regardless of who's logged in. Ticket context implies org-scoped data. |
| 10 | Video Management: get a specific video based on id | ✅ Done | `backend/src/routes/videos.ts:28–37`; `videos.test.ts` lines 101–145 — 4 tests: 200 single video, 404 not found, 400 non-UUID, 401 no token | UUID regex guard in place, 404 distinguished from 400, all cases tested. |
| 11 | Video Management: patch a video details | ✅ Done | `backend/src/routes/videos.ts:108–169`; `videos.test.ts` lines 312–425 — 6 tests: 200 owner update, 404, 403 non-owner, 400 HTML in title, 400 invalid UUID, 401 | Ownership check (`uploaded_by !== request.user.sub` → 403), `additionalProperties: false`, XSS pattern, `updated_at` via DB trigger — all confirmed in code and tested. |
| 12 | Video Management: Publish a particular video based on id | 🔲 Not Started | `grep -rn 'is_published\|visibility\|publish' backend/src` → 0 results; `current_schema_dump.sql` has no such column on `videos` | Requires schema migration before any code can be written. No route, no column, no test. |
| 13 | Video Management: unpublish a particular video based on id | 🔲 Not Started | Same as above | Cannot implement independently — same schema migration required as publish. |
| 14 | Video Management: delete a particular video based on id | ⚠️ Partially Done | `backend/src/routes/videos.ts:173–188`; `videos.test.ts` lines 229–280 — 4 tests: 204 success, 404, 403 non-owner, 401 | 2-query ownership pattern in place (SELECT then DELETE). **Gap:** no `fs.unlink()` call after the DB delete — `file_path` on disk is never cleaned up. Confirmed by reading the handler: it runs `DELETE FROM videos WHERE id = $1` then returns 204, with no filesystem operation. Orphaned files will accumulate. |
| 15 | Video Management: upload a particular video | ✅ Done | Legacy: `upload.ts:61–140`, 16 tests in `upload.test.ts`; Chunked: `upload.ts:145–320`, 14 tests in `chunked-upload.test.ts` covering init/chunk/status paths | Both modes fully tested: 401, 400 UUID, 404 record not found, 403 non-owner, 409 already uploaded, 415 bad MIME, 415 magic bytes fail, 410 session expired, assembly on last chunk, 500 with Redis preserved. |
| 16 | Dashboard Management: Search functionality based on video title | 🔲 Not Started | `grep -rn 'ILIKE\|search\|query.*q' backend/src/routes/videos.ts` → 0 results | `GET /api/videos` has no query string parsing at all. No `?q=` param, no `WHERE` filter, no index. |
| 17 | Settings Management: user onboarding | 🚧 Blocked | No `onboarding` reference anywhere in codebase; no `onboarding_completed` column in schema | Scope undefined — ticket title alone does not specify whether this means first-login guided flow, T&C acceptance, MFA enrollment, or profile completion. Cannot implement or estimate until clarified. |
| 18 | Settings Management: organizational details update | 🔲 Not Started | `grep -rn 'PATCH.*me\|users\/me' backend/src` → only `videos.ts:107` (unrelated comment) | No `PATCH /api/auth/me` or `PATCH /api/users/me` route exists. Current `/api/users` only has `GET /` (admin list) and `POST /` (create). |
| 19 | Analytics: watch time for all videos for an org, weekly | ⚠️ Partially Done | `backend/src/routes/analytics.ts:60–145`; no `analytics.test.ts` exists anywhere in `backend/src/` | Endpoint returns weekly day-by-day watch time, top 5, and most watched today. **Gaps:** (a) no `WHERE videos.uploaded_by = $userId` filter — aggregates all `video_views` platform-wide; (b) zero test coverage; (c) `video_views` has no write endpoint — all data is the one-time seed from `migrations/002_add_video_views.sql`. |
| 20 | Analytics: watch time for a particular video, weekly | ⚠️ Partially Done | `backend/src/routes/analytics.ts:148–186`; no test file | UUID validated, 7-day window with zero-fill via LEFT JOIN. **Gaps:** (a) no existence check on `videoId` before querying — a valid-format UUID for a non-existent video returns 200 with 7 days of zeros instead of 404; (b) zero test coverage; (c) only seeded data. |
| 21 | Analytics: top 5 videos based on watch for a week | ⚠️ Partially Done | `backend/src/routes/analytics.ts:86–101` (inside `GET /api/analytics/watch-time` response as `topVideos` field); no dedicated endpoint; no test | Implemented and shipped as part of the watch-time response. **Gaps:** (a) no org-scoping; (b) no test coverage; (c) seeded data only. |
| 22 | Analytics: most watched video for a day | ⚠️ Partially Done | `backend/src/routes/analytics.ts:103–117` (inside `GET /api/analytics/watch-time` response as `mostWatchedToday` field); no test | Implemented alongside top-5. **Gaps:** (a) no org-scoping; (b) no test coverage; (c) "today" boundary uses `DATE_TRUNC('day', NOW())` in UTC — for IITK users this shifts the day boundary 5h30m early relative to IST; (d) seeded data only. |

---

## Part 4 — Needs Your Input

### 🚧 Blocked — awaiting a decision before work can start

| Ticket | What's blocking it |
|--------|--------------------|
| Auth Verify OTP API | OTP delivery method not decided: email/SMS vs TOTP authenticator app. Also requires a breaking change to `POST /api/auth/login` (must issue `otp_token` instead of session cookies). Do not start until delivery method is confirmed. |
| Auth Resend OTP API | Same delivery method decision. If TOTP is selected, this ticket is irrelevant and should be removed from the board. |
| Settings Management: user onboarding | Scope is undefined. At minimum, answer: first-login guided flow, T&C acceptance, MFA enrollment, or profile completion prompt? Could be any combination. Needs a product decision, not a code decision. |

### ❓ Needs Verification — something exists but may not match spec

| Ticket | What to verify |
|--------|----------------|
| Organization Registration API | Confirm whether the current password validation (`minLength:8`) is acceptable or needs upgrading to the ticket spec (min 10 chars, 2 uppercase, 2 numbers, 1 special char). Same question for phone format and `org_name` length constraints. The spec and code diverge here. |
| Auth Login API | Confirm whether the frontend-only math CAPTCHA satisfies the security requirement, or whether a backend-enforced CAPTCHA endpoint (AUTH-get Captcha) must be built. Currently the backend API accepts `email + password` with no CAPTCHA field — the requirement is a backend change. |
| Video Management: get all videos | Confirm whether this endpoint should return all platform videos (current behavior) or only the authenticated user's videos. Decision affects dashboard UX and all analytics org-scoping. |
| Analytics: most watched video for a day | Confirm timezone: should "today" mean UTC midnight or IST midnight (UTC+5:30)? The current query uses UTC. For IITK users this means the "today" window resets at 5:30 AM IST, not midnight. |

---

## Ticket Count Summary

| Status | Count | Tickets |
|--------|-------|---------|
| ✅ Done | 5 | Auth refresh token, Auth Logout, Get specific video, Patch video, Upload video |
| ⚠️ Partially Done | 8 | Org Registration, Auth Login, Get all videos, Delete video, Watch time (org weekly), Watch time (per video), Top 5 videos, Most watched today |
| 🔲 Not Started | 6 | AUTH-get Captcha, AUTH-verify-captcha, Publish video, Unpublish video, Search, Org details update |
| 🚧 Blocked | 3 | Auth Verify OTP, Auth Resend OTP, User onboarding |
| **Total** | **22** | |

**Additional prerequisite not yet on the board:** `POST /api/videos/:id/view` (view ingestion) — the `video_views` table exists but has no write endpoint. All 4 analytics watch-time tickets show seeded demo data only and will continue to do so until this is built.
