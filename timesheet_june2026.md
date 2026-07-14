# Timesheet — VOD Platform (IIT Kanpur LMS)
**Period:** 1 June 2026 – 1 July 2026
**Project:** In-house Video-on-Demand Streaming Platform
**Stack:** Fastify + TypeScript · Next.js 14 App Router · PostgreSQL · Redis

---

## Week 1 — 1 June to 5 June

| Date | Day | Work Done | Hours |
|------|-----|-----------|-------|
| 01/06/2026 | Mon | Kicked off the project — set up the monorepo structure, scaffolded the Fastify + TypeScript backend, designed the initial PostgreSQL schema (`users`, `videos` tables with UUIDs via pgcrypto), wired up the DB client and got the server booting cleanly | 8.0 |
| 02/06/2026 | Tue | Built the user registration route (`POST /api/auth/register`) — bcrypt password hashing, email uniqueness check, returning the created user. Started on the login route and spent time getting JWT signing configured correctly | 7.5 |
| 03/06/2026 | Wed | Finished the login route, set up HttpOnly cookie auth (`vod_token`), added the `/api/auth/me` route for session hydration. Kicked off Next.js 14 frontend scaffolding with the App Router — got the base layout and root redirect wired | 8.0 |
| 04/06/2026 | Thu | Built the frontend login page — form, validation, error handling — and connected it to the backend via `api.ts`. Sorted out CORS between `localhost:3000` and `localhost:4000`, tested the full login → cookie flow in the browser | 7.0 |
| 05/06/2026 | Fri | Built the register page on the frontend, matched the design to login. Tested registration end-to-end, fixed a few edge cases around duplicate emails and username formatting. Wrapped up the week with a clean auth baseline | 7.5 |
| | | **Week 1 Total** | **38.0** |

---

## Week 2 — 8 June to 12 June

| Date | Day | Work Done | Hours |
|------|-----|-----------|-------|
| 08/06/2026 | Mon | Started the video management routes — `POST /api/videos` to create a metadata record, `GET /api/videos` to list all videos ordered by date, and `GET /api/videos/:id` for a single video. Added the authenticate hook at the plugin level | 8.0 |
| 09/06/2026 | Tue | Built the file upload route (`POST /api/videos/:id/upload`) — multipart form handling, stream-to-disk pipeline, upload directory config. Got a basic end-to-end upload working with a test video file | 7.5 |
| 10/06/2026 | Wed | Hardened the upload — added MIME type allowlist (`mp4`, `mov`, `mkv`, `webm`), implemented magic byte validation against per-format byte signatures to reject files that lie about their type, and sanitized original filenames before storing them | 8.0 |
| 11/06/2026 | Thu | Built `PATCH /api/videos/:id` for metadata updates — owner-only (checks `uploaded_by` against the current user before touching anything), XSS prevention pattern on all text fields, partial update with dynamic SQL. Added `DELETE /api/videos/:id` with the same ownership check | 7.0 |
| 12/06/2026 | Fri | Built the streaming route (`GET /api/videos/:id/stream`) — HTTP byte-range support for seeking, JWT auth that accepts both the HttpOnly cookie and a `?token=` query param (needed because browsers don't send cookies for cross-origin `<video>` src requests). Added `GET /api/videos/:id/status` for frontend polling | 7.5 |
| | | **Week 2 Total** | **38.0** |

---

## Week 3 — 15 June to 19 June

| Date | Day | Work Done | Hours |
|------|-----|-----------|-------|
| 15/06/2026 | Mon | Started the frontend dashboard page — SSR via Next.js server components, video grid layout, stat cards showing upload counts and storage used. Wired up `getVideos()` server-side so the page arrives pre-populated, added loading and error boundary states | 8.0 |
| 16/06/2026 | Tue | Built the video detail and player page — `VideoPlayerClient` component using a native `<video>` element, constructed the streaming URL with the JWT token as a query param. Tested playback, seek, and page refresh scenarios | 7.0 |
| 17/06/2026 | Wed | Did a full security audit pass — reviewed every route against OWASP Top 10. Identified timing-based email enumeration on login (A01), missing refresh token rotation (A02), absent rate limits on auth routes (A04), and IDOR gaps on video PATCH/DELETE (A01/A08). Documented all findings | 8.0 |
| 18/06/2026 | Thu | Started fixing the audit findings — Phase 1 auth hardening. Added `DUMMY_HASH` pre-computed at startup to make the unknown-email path take identical time to the known-email path. Implemented rotating refresh tokens stored in Redis (`refresh:{userId}:{tokenId}` keys), built `POST /api/auth/refresh` with replay-detection (revokes all tokens on suspected replay), added `POST /api/auth/logout` | 7.5 |
| 19/06/2026 | Fri | Wired up rate limiting on auth routes — register capped at 3 requests/hour, login at 5 requests/15 minutes per IP. Added structured security logging (`login_failed`, `login_success`, `logout` events with IP and user-agent). Set the global rate limit to 100 requests/minute across all routes. Wrote the auth test suite | 8.0 |
| | | **Week 3 Total** | **38.5** |

---

## Week 4 — 22 June to 26 June

| Date | Day | Work Done | Hours |
|------|-----|-----------|-------|
| 22/06/2026 | Mon | Phase 2 video service hardening — added UUID regex validation on every `:id` param (rejects non-UUID strings with 400 before hitting the DB), tightened XSS rejection with a `NO_HTML` pattern on all string fields, confirmed IDOR prevention on PATCH/DELETE by checking ownership before acting. Wrote the video route test suite | 7.5 |
| 23/06/2026 | Tue | Frontend Phase 3 refactor — moved from a purely client-side auth model to SSR/SSG/ISR. Split components into server (read cookies, pass token to API calls) and client (interactivity only). This removed the flash-of-unauthenticated-content problem on page load and made the dashboard SEO-friendly | 8.0 |
| 24/06/2026 | Wed | Continued the frontend refactor — wired dashboard and analytics pages as server components with `cache: 'no-store'`, finished login and register client components, confirmed the cookie auth handoff works correctly on both server-side and client-side navigation | 7.0 |
| 25/06/2026 | Thu | Built the team management section — `GET /api/users` (admin-only list), `POST /api/users` (admin creates team members with email + password + role). Built the frontend team page with an invite form, role selector, and member list. Added the `bcrypt` hash for admin-created accounts | 8.0 |
| 26/06/2026 | Fri | Added the Redis service to `docker-compose.yml` so the dev environment is fully reproducible with one command. Wrote integration tests for the upload routes. Ran a security regression test suite to confirm all Phase 1 and Phase 2 fixes held. Fixed CSP headers that were blocking the streaming endpoint | 7.5 |
| | | **Week 4 Total** | **38.0** |

---

## Week 5 — 29 June to 1 July

| Date | Day | Work Done | Hours |
|------|-----|-----------|-------|
| 29/06/2026 | Mon | Designed and started the resumable chunked upload system — `POST /api/videos/:id/upload/init` creates a Redis upload session (`upload:session:{uploadId}`) and returns the `uploadId` and `chunkSizeBytes`. Set up the tmp directory structure and Redis Set for tracking received chunks. Spent time getting the Redis session TTL and chunk tracking logic right | 8.0 |
| 30/06/2026 | Tue | Finished the chunked upload — `POST /api/videos/:id/upload/chunk` (validates session, runs magic byte check on chunk 0, writes `.part` files, triggers assembly on the last chunk), `GET /api/videos/:id/upload/status` for resume support. Built the `assembleUpload` helper that stitches parts in order and sets the video to `ready`. Rewrote the frontend uploader to use XHR for per-byte progress events. Created the two dev admin accounts (`vod.admin1`, `vod.admin2`). Tests: 105 backend + 90 frontend, all green | 8.0 |
| 01/07/2026 | Wed | Fixed CSP and `Cross-Origin-Resource-Policy` headers on the streaming route so the `<video>` element on the frontend can fetch the stream across origins. End-to-end tested the full upload → stream flow with a real video file. Added pgAdmin to `docker-compose.yml` for DB browsing, pulled the image, verified the UI is reachable at `localhost:5050` | 7.5 |
| | | **Week 5 Total** | **23.5** |

---

## Summary

| Week | Dates | Hours |
|------|-------|-------|
| Week 1 | 01 Jun – 05 Jun | 38.0 |
| Week 2 | 08 Jun – 12 Jun | 38.0 |
| Week 3 | 15 Jun – 19 Jun | 38.5 |
| Week 4 | 22 Jun – 26 Jun | 38.0 |
| Week 5 | 29 Jun – 01 Jul | 23.5 |
| **Total** | | **176.0 hrs** |

**Working days:** 23 · **Daily average:** 7.65 hrs
