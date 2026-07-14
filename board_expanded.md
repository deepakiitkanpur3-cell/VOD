# VOD Platform — Expanded Ticket Board

---

> ⚠️ **ARCHITECTURE FLAG 1 — Organization scoping in analytics (read before working any analytics ticket)**
>
> The analytics tickets all include the qualifier "for an org." No `organizations` table or `organization_id`
> column exists in the current schema (`backend/src/db/schema.sql`). The `org_name` field is a plain
> `VARCHAR(200)` column on the `users` table — not a first-class entity with its own table or FK relationship.
>
> **Interpretation that fits the current model:** One admin user account = one organization. "For an org"
> means "for videos uploaded by the authenticated user" — i.e., add a JOIN filter
> `videos.uploaded_by = authenticated user.id` to the analytics queries. This does NOT require a new table.
>
> **The gap:** The existing `GET /api/analytics/watch-time` endpoint applies no such filter — it aggregates
> across ALL videos platform-wide regardless of who uploaded them. Every analytics watch-time ticket has
> this scoping gap to fix before it matches its specification.
>
> If the future roadmap adds multiple admin users per organization (a true multi-tenant model), an
> `organizations` table, `organization_id` on `users`, and a scope migration will be needed at that point.
> Do not build for it now — flag it for a future spike.

---

> ⚠️ **ARCHITECTURE FLAG 2 — Watch-time event ingestion is missing (shared dependency for all 4 analytics tickets)**
>
> The `video_views` table exists (added in `backend/migrations/002_add_video_views.sql`) with columns
> `video_id`, `watch_duration_sec`, and `viewed_at`. The analytics routes read from this table.
>
> **However, no write endpoint exists anywhere** — no `POST /api/videos/:id/view` or equivalent route
> in `backend/src/routes/`. The table is populated only by the seed `DO $$` block in migration 002,
> which inserts randomized demo data at migration time. In a live deployment after that seed, the table
> receives no new rows.
>
> All 4 analytics watch-time tickets are therefore reading permanent demo data, not live data.
>
> **Prerequisite ticket (create separately before implementing analytics):**
> `Analytics: record a video view event` — `POST /api/videos/:id/view`
> Body: `{ watch_duration_sec: integer (min 0) }`. Inserts one row into `video_views`.
> Requires auth. No org-scoping needed here — the video's `uploaded_by` handles that at read time.
> Note: the `video_views` table has no `user_id` column — duplicate/replay view detection is not
> possible with the current schema. Flag this as an open question if de-duplication is a requirement.

---

> ⚠️ **ARCHITECTURE FLAG 3 — Auth Login implementation does not match the ticket spec**
>
> The fully-written **Auth Login API** ticket lists `captcha-token` as a **required** field and states
> that successful credential verification should "trigger the OTP functionality." The current
> implementation at `backend/src/routes/auth.ts:112–177` accepts only `email` + `password` and
> immediately issues `vod_token` + `vod_refresh` cookies on credential match. There is no CAPTCHA
> validation and no OTP step.
>
> The Auth refresh token and Auth Logout tickets are implemented and correct for the *current* single-step
> auth flow. If the full CAPTCHA + OTP flow is added, the login route will need to be refactored:
> on successful credential check it should issue an `otp_token` (not session cookies) and hold the
> session hostage until OTP is verified. That refactor will change the contracts that the refresh and
> logout tickets describe — coordinate carefully.
>
> Similarly, the **Organization Registration** ticket specifies password complexity (min 10 chars,
> 2 uppercase, 2 numbers, 1 special char) and phone format (Indian), but the current implementation
> validates only `minLength: 8` on password and `minLength: 7 / maxLength: 20` on phone with no
> format check. These are gaps in an already-shipped route.

---

## Table of Contents

**Originally fully-written tickets (style reference):**
- [Organization Registration API](#organization-registration-api)
- [Auth Login API](#auth-login-api)
- [AUTH-get Captcha](#auth-get-captcha)
- [AUTH-verify-captcha](#auth-verify-captcha)

**Newly-written ticket descriptions:**
- [Auth Verify OTP API](#auth-verify-otp-api)
- [Auth Resend OTP API](#auth-resend-otp-api)
- [Auth refresh token](#auth-refresh-token)
- [Auth Logout](#auth-logout)
- [Video Management: get all videos](#video-management-get-all-videos)
- [Video Management: get a specific video based on id](#video-management-get-a-specific-video-based-on-id)
- [Video Management: patch a video details](#video-management-patch-a-video-details)
- [Video Management: Publish a particular video based on id](#video-management-publish-a-particular-video-based-on-id)
- [Video Management: unpublish a particular video based on id](#video-management-unpublish-a-particular-video-based-on-id)
- [Video Management: delete a particular video based on id](#video-management-delete-a-particular-video-based-on-id)
- [Video Management: upload a particular video](#video-management-upload-a-particular-video)
- [Dashboard Management: Search functionality based on video title](#dashboard-management-search-functionality-based-on-video-title)
- [Settings Management: user onboarding](#settings-management-user-onboarding)
- [Settings Management: organizational details update](#settings-management-organizational-details-update)
- [Analytics Section: get the watch time of all videos for an org for a week on day basis](#analytics-section-get-the-watch-time-of-all-videos-for-an-org-for-a-week-on-day-basis)
- [Analytics Section: get a watch time of a week on daily basis for a particular video](#analytics-section-get-a-watch-time-of-a-week-on-daily-basis-for-a-particular-video)
- [Analytics Section: get top 5 videos based on watch for a week](#analytics-section-get-top-5-videos-based-on-watch-for-a-week)
- [Analytics Section: most watched video for a day](#analytics-section-most-watched-video-for-a-day)

---

## Originally Fully-Written Tickets (unchanged)

---

## Organization Registration API

Fields:
1. Organization name Required
2. Email Required Unique
3. Username Required
4. Phone number Required
5. Logo Optional
6. Password Required

Acceptance Criteria
1. Email must be unique across the entire platform — not just within one organization. Two different organizations cannot share the same email address.
2. Organization name and email are locked permanently after registration. No API endpoint exposes an update route for these two fields
3. Phone number should follow Indian number system
4. Organization name should be min 2 chars, max 100 chars. Alphanumeric and spaces allowed. Cannot be changed after registration.
5. Logo should not exceed 2 mb size.
6. Password should be min 10 chars. Must contain at least 2 uppercase letter, 2 number, and 1 special character.
7. Passwords must be hashed using bcrypt (min cost factor 8), Plain-text passwords must never be stored or logged

---

## Auth Login API

Fields:
1. Email Required
2. Password Required
3. Captcha-Token Required

Acceptance criteria
1. Login error message is always generic it should never reveals whether the email is registered or which field is wrong.
2. Account is locked after 5 consecutive failed credential attempts regardless of CAPTCHA status for 1 hour.
3. On successful verification of login credentials, it should call trigger the OTP functionality

---

## AUTH-get Captcha

Description
Implement a CAPTCHA generation endpoint to protect authentication routes (login, register, password reset) from automated abuse and brute-force attacks.

Endpoint:
GET /api/v1/auth/captcha

Behavior
1. Server generates a unique CAPTCHA challenge (alphanumeric or math-based)
2. Stores the answer server-side, keyed by a captchaToken (UUID), in Redis with a TTL
3. Returns the token + visual challenge to the client
4. Client solves and submits captchaToken + captchaAnswer alongside login/register payload
5. Server verifies and deletes the key (single-use)

Acceptance Criteria
- GET /api/v1/auth/captcha returns 200 with captchaToken + base64 image
- Answer stored in Redis with 120s TTL
- Token is UUID v4, not guessable
- CAPTCHA image is unreadable by simple OCR (noise/distortion applied)
- Rate limit: max 10 requests / IP / minute
- Token is single-use — deleted after first verification attempt (pass or fail)
- No answer is ever sent in the response body

---

## AUTH-verify-captcha

Overview
Implement a CAPTCHA verification endpoint that validates a user's answer against the stored challenge. This is an internal-use endpoint — called server-side during auth flows (login, register, password reset) before proceeding, not directly by the frontend as a standalone call.

Behavior
1. Receive captchaToken + captchaAnswer from client
2. Look up captcha:{captchaToken} in Redis
3. If not found → expired or already used → reject
4. Compare answer using constant-time string comparison (no timing attack)
5. Delete the Redis key immediately regardless of pass or fail (single-use)
6. Return success or failure

Acceptance Criteria
- Returns 410 if token is expired or already used
- Redis key is always deleted after first verify attempt
- Answer comparison is case-insensitive
- Answer comparison uses constant-time method (e.g. Node's crypto.timingSafeEqual)
- Returns 200 { success: false } for wrong answers — not 401
- Rate limit: max 5 verify attempts / IP / minute
- Request body validated with Zod/Typebox before any Redis call
- No internal error details leaked in response body

---

## Newly-Written Ticket Descriptions

---

## Auth Verify OTP API

### Description
Validates a one-time password submitted by the user during the second step of the login flow. After POST /api/auth/login successfully verifies email + password + CAPTCHA, the server issues a short-lived `otp_token` (not session cookies) and delivers an OTP via the chosen delivery channel. The user then submits that OTP here to complete authentication and receive `vod_token` + `vod_refresh` cookies.

### Fields / Request Shape

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| otp_token | string | Yes | UUID v4 issued by /api/auth/login on successful credential check; identifies the pending-login session in Redis |
| otp_code | string | Yes | The OTP code entered by the user; expected length depends on delivery method (6 digits for email/SMS, 6 digits for TOTP) |

### Behavior
1. Validate request body (otp_token + otp_code present; reject unknown fields)
2. Look up `otp:{otp_token}` in Redis; if not found → 410 (expired or already used)
3. Compare otp_code against stored value using `crypto.timingSafeEqual` (constant-time, case-insensitive)
4. Delete Redis key immediately regardless of match or mismatch (single-use)
5. On mismatch: increment `otp_fail:{otp_token}` counter in Redis; if counter ≥ 3 → 429 and lock further attempts for 15 minutes
6. On match: fetch user row from Postgres by userId stored in the Redis session, issue `vod_token` + `vod_refresh` cookies via `issueTokenPair`, return 200 with user object
7. Log `{ event: 'otp_verified', userId, ip }` at INFO on success; `{ event: 'otp_failed', ip }` at WARN on mismatch

### Acceptance Criteria
- [ ] 400 if otp_token or otp_code is missing or body has unknown fields
- [ ] 410 if otp_token is not found in Redis (expired or already consumed)
- [ ] OTP comparison uses constant-time comparison (crypto.timingSafeEqual) — never short-circuits on first mismatched byte
- [ ] Redis key `otp:{otp_token}` is deleted after every attempt (pass or fail), before any response is sent
- [ ] 429 if 3 or more failed attempts on the same otp_token, with a 15-minute cooldown
- [ ] On success: sets `vod_token` cookie (HttpOnly, Secure in production, SameSite=Strict, maxAge=900s) and `vod_refresh` cookie (HttpOnly, Secure in production, SameSite=Strict, maxAge=604800s)
- [ ] On success: response body `{ user: { id, email, role } }` — no token values in body
- [ ] 401 if user account no longer exists in Postgres at time of OTP verification
- [ ] OTP TTL in Redis: 300s (5 minutes) from time of issuance by /api/auth/login
- [ ] Rate limit on this endpoint: max 10 requests / IP / minute (global; the per-otp_token counter above is separate)
- [ ] otp_code is never logged, never reflected in any response body or error message

### Dependencies / Open Questions
- **OTP delivery method is not decided.** Email (SMTP/transactional), SMS, or TOTP (RFC 6238 authenticator app) are all possible. This decision determines what the OTP issuance step looks like inside POST /api/auth/login and whether Auth Resend OTP API is even applicable. Do not implement either OTP ticket until this is resolved.
- **Breaking change to POST /api/auth/login required:** the existing login route immediately issues session cookies on credential match. To support the full two-step flow, it must be refactored to issue an `otp_token` instead and hold off on cookies until OTP is verified here.
- Depends on: Auth Login API (CAPTCHA + credential step), AUTH-get Captcha, AUTH-verify-captcha

### Suggested Priority
**High** — required to complete the auth flow as specified; blocks any hardened production deployment.

---

## Auth Resend OTP API

### Description
Allows a user to request a fresh OTP during an active pending-login session, in case the original code expired before entry or was not delivered. The original `otp_token` session is preserved with a refreshed TTL; a new OTP code is generated and re-delivered. This ticket only applies if email or SMS delivery is chosen — TOTP codes are generated client-side and cannot be "resent."

### Fields / Request Shape

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| otp_token | string | Yes | UUID v4 issued by /api/auth/login; must still be valid (not expired or consumed) |

### Behavior
1. Validate request body (otp_token present; reject unknown fields)
2. Look up `otp:{otp_token}` in Redis; if not found → 410 (session expired; user must restart login)
3. Check `otp_resend_count:{otp_token}` in Redis; if ≥ 3 → 429, no new OTP issued
4. Generate new OTP code, overwrite the Redis value at `otp:{otp_token}` atomically (old code is immediately invalid)
5. Reset TTL on `otp:{otp_token}` to 300s
6. Increment `otp_resend_count:{otp_token}`; set TTL on counter key to 300s
7. Deliver new OTP via the same channel used by the initial issuance
8. Return 200 { ok: true } — never include the OTP code in the response

### Acceptance Criteria
- [ ] 400 if otp_token is missing or body has unknown fields
- [ ] 410 if otp_token is not found in Redis (session expired; user must restart login from the beginning)
- [ ] 429 if resend count for this session ≥ 3
- [ ] 429 also if global rate limit exceeded: max 5 resend requests / IP / 5 minutes (separate from per-session count)
- [ ] New OTP replaces old OTP atomically — old code fails at /otp/verify immediately after resend
- [ ] Redis TTL for `otp:{otp_token}` is reset to 300s on every successful resend
- [ ] Resend counter persists for the lifetime of the otp_token session (same TTL); does not reset between resends
- [ ] Response body: `{ ok: true }` only — OTP code never echoed back
- [ ] Security log: `{ event: 'otp_resent', ip }` at INFO on success; `{ event: 'otp_resend_limit', ip }` at WARN when rate limit hit

### Dependencies / Open Questions
- **Blocked by OTP delivery method decision** (same as Auth Verify OTP API). If TOTP is selected, this entire ticket is unnecessary — remove it from the board.
- Depends on: Auth Verify OTP API (same otp_token session concept must be agreed), Auth Login API.

### Suggested Priority
**Medium** — secondary to Verify OTP; blocked by the same delivery method decision. Do not estimate until that decision is made.

---

## Auth refresh token

> ⚠️ **Likely already implemented** — see `backend/src/routes/auth.ts:190–246`. Verify current behavior against the acceptance criteria below before starting new work; this ticket needs a gap-check, not new development.

### Description
Issues a new `vod_token` + `vod_refresh` cookie pair by consuming the current `vod_refresh` cookie. Implements single-use rotating refresh tokens: the incoming refresh token is permanently destroyed before a new pair is issued. A detected replay (valid JWT whose Redis key is already gone) triggers immediate revocation of all active refresh tokens for the user as a defensive measure.

### Behavior
1. Read `vod_refresh` from cookie jar; if absent → 401
2. Verify JWT signature and expiry; if invalid → 401
3. Fetch `refresh:{userId}:{tokenId}` from Redis; if not found → replay suspected: delete all `refresh:{userId}:*` keys, log WARN, return 401
4. Delete the consumed key atomically before issuing anything new
5. Fetch user row from Postgres; if not found → 401
6. Issue new token pair via `issueTokenPair()`; set both cookies
7. Return 200 `{ ok: true }`

### Acceptance Criteria
- [ ] 401 if no `vod_refresh` cookie is present
- [ ] 401 if `vod_refresh` JWT fails signature verification or is expired
- [ ] 401 + all `refresh:{userId}:*` keys revoked if JWT is valid but Redis key is absent (replay detection)
- [ ] Replay detection event logged at WARN: `{ event: 'refresh_token_replay', userId, ip }`
- [ ] Redis key for the consumed token is deleted before new cookies are set (prevents parallel reuse)
- [ ] New `vod_token`: HttpOnly, Secure in production, SameSite=Strict, maxAge=900s (15 min)
- [ ] New `vod_refresh`: HttpOnly, Secure in production, SameSite=Strict, maxAge=604800s (7 days)
- [ ] 401 if the user's row no longer exists in Postgres
- [ ] No authentication middleware required on this route (it IS the re-auth mechanism)
- [ ] No rate limit (single-use tokens make replay brute force impractical)
- [ ] Token rotation event logged at INFO: `{ event: 'token_refreshed', userId, ip }`
- [ ] Response body: `{ ok: true }`

### Dependencies / Open Questions
None — ready to verify against existing implementation.

### Suggested Priority
**High** — already implemented; verify this checklist before relying on silent-refresh behavior in frontend.

---

## Auth Logout

> ⚠️ **Likely already implemented** — see `backend/src/routes/auth.ts:249–270`. Verify current behavior against the acceptance criteria below before starting new work; this ticket needs a gap-check, not new development.

### Description
Terminates the current session by unconditionally clearing both `vod_token` and `vod_refresh` cookies and best-effort deleting the active refresh token from Redis. Cookie clearing is never conditional on Redis success — a client is always logged out even if Redis is temporarily unavailable.

### Acceptance Criteria
- [ ] POST /api/auth/logout with no cookies present returns 200 (fully idempotent)
- [ ] `vod_token` cookie cleared: `Set-Cookie: vod_token=; Max-Age=0; Path=/`
- [ ] `vod_refresh` cookie cleared: `Set-Cookie: vod_refresh=; Max-Age=0; Path=/`
- [ ] If `vod_refresh` is present and decodable: `refresh:{userId}:{tokenId}` key deleted from Redis
- [ ] Redis deletion errors are swallowed — response is 200 regardless
- [ ] No authentication middleware on this route (must be callable with expired or invalid token)
- [ ] Security log emitted when token decodes successfully: `{ event: 'logout', userId, ip }` at INFO
- [ ] Response body: `{ ok: true }`

### Dependencies / Open Questions
None — ready to verify.

### Suggested Priority
**High** — already implemented; verify before shipping any frontend logout flow.

---

## Video Management: get all videos

> ⚠️ **Likely already implemented** — see `backend/src/routes/videos.ts:19–25`. Verify current behavior against the acceptance criteria below before starting new work; this ticket may need a scope decision (global vs. org-filtered), not new development.

### Description
Returns all video metadata records in the platform's library, ordered newest-first. All authenticated users currently receive all videos regardless of uploader. Used by the dashboard to populate the video grid.

### Acceptance Criteria
- [ ] 401 if no valid `vod_token` cookie (authenticate hook applied at plugin level)
- [ ] 200 with an array of video objects ordered by `created_at DESC`
- [ ] Each object includes: `id, title, course, department, description, language, status, file_path, file_size_bytes, original_filename, uploaded_by, created_at, updated_at`
- [ ] Empty array (not 404) when no videos exist
- [ ] No pagination — full result set returned

**Gap to resolve:** The current implementation returns ALL videos platform-wide (`SELECT * FROM videos ORDER BY created_at DESC`). If the intent is that each admin user sees only their own organization's videos, a `WHERE uploaded_by = $1` (authenticated user's id) filter is required. Confirm this scope decision with stakeholders; it affects the dashboard, analytics scoping, and the search ticket below.

### Dependencies / Open Questions
- Scope decision (global vs. org-scoped) affects this ticket and every downstream feature that reads from this endpoint.
- The Dashboard search ticket proposes extending this endpoint with a `?q=` param — coordinate to avoid conflicting changes.

### Suggested Priority
**High** — already implemented; confirm scope decision before frontend builds on top of it.

---

## Video Management: get a specific video based on id

> ⚠️ **Likely already implemented** — see `backend/src/routes/videos.ts:28–37`. Verify current behavior against the acceptance criteria below before starting new work.

### Description
Returns full metadata for a single video record identified by its UUID. Used by the video detail and player page to populate metadata fields before initiating the streaming URL.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4 (regex: `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
- [ ] 404 if no video exists with that id
- [ ] 200 with the full video row on success
- [ ] No ownership check — any authenticated user may read metadata for any video

### Dependencies / Open Questions
None — ready to verify.

### Suggested Priority
**High** — already implemented; verify before building the video player page against it.

---

## Video Management: patch a video details

> ⚠️ **Likely already implemented** — see `backend/src/routes/videos.ts:108–169`. Verify current behavior against the acceptance criteria below before starting new work.

### Description
Partially updates the metadata fields of a video record. Only the user who originally uploaded the video (`uploaded_by` match) may perform this update. The `status` field and `uploaded_by` are intentionally excluded and must not be settable via this endpoint — `status` is managed by the upload/transcoding pipeline.

### Fields / Request Shape (all optional; at least one required)

| Field | Type | Constraints |
|-------|------|-------------|
| title | string | 1–200 chars; no HTML characters (`<>{}[]`) |
| course | string | 1–20 chars; no HTML; stored in uppercase |
| department | string | 1–100 chars; no HTML |
| description | string | max 2000 chars; no HTML |
| language | string | 1–30 chars; no HTML |

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 400 if request body is empty (zero fields provided; `minProperties: 1` enforced by schema)
- [ ] 400 if any field fails type, length, or HTML-pattern validation
- [ ] 400 if any unrecognized field is present (`additionalProperties: false`)
- [ ] 404 if video not found
- [ ] 403 if authenticated user is not the uploader (IDOR prevention — OWASP-08)
- [ ] 200 with the full updated video row on success
- [ ] `course` stored in uppercase regardless of input case
- [ ] `updated_at` refreshed automatically by the `videos_updated_at` DB trigger — not set manually by the route handler

### Dependencies / Open Questions
None — ready to verify.

### Suggested Priority
**Medium** — already implemented; verify before building the video edit UI.

---

## Video Management: Publish a particular video based on id

### Description
Marks a video as visible to the platform's audience (students/viewers). Publishing is a visibility concept separate from the transcoding `status` column: a video can be `ready` (transcoding complete) but still unpublished — the instructor has not yet released it. Only a published + ready video should appear in any student-facing view. This endpoint sets the video's visibility to published.

**Schema migration required before implementation.** No `is_published` column or `visibility` enum exists in `backend/src/db/schema.sql`. Two options — decide before writing any code:

- **Option A (recommended):** `is_published BOOLEAN NOT NULL DEFAULT false` — simple, binary, minimal migration, easy to query with `WHERE is_published = true`.
- **Option B:** `visibility VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (visibility IN ('draft', 'published', 'archived'))` — supports a future "archived" state without another migration, at the cost of slightly more complex queries.

### Fields / Request Shape
No request body. The target video is identified by `:id` in the path.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 404 if no video exists with that id
- [ ] 403 if the authenticated user is not the uploader (owner-only; same check as PATCH)
- [ ] 409 if the video's `status` is not `'ready'` — a video that has not finished processing must not be publishable
- [ ] 200 with the updated video row, including the new published state, on success
- [ ] The change is immediately reflected in `GET /api/videos` and `GET /api/videos/:id` responses
- [ ] 200 (idempotent) if the video is already published — do not return an error on a double-publish
- [ ] No rate limit needed (low-frequency, authenticated, owner-only)

### Dependencies / Open Questions
- **Schema migration required** — resolve Option A vs B above before estimating this ticket.
- Confirm whether non-uploader admins should also be able to publish any video in the platform, or strictly uploader-only.
- After publish/unpublish is added, `GET /api/videos` will need an optional `?published=true` filter so a student-facing view can request only published videos without exposing drafts. Track as a follow-on ticket.
- Implement Publish and Unpublish in the same PR (single schema migration, two route handlers).

### Suggested Priority
**High** — core content management capability; without it there is no controlled content release mechanism.

---

## Video Management: unpublish a particular video based on id

### Description
Revokes audience visibility for a previously published video without deleting it. Instructors use this to temporarily withdraw content (corrections needed, end of term, re-recording planned). The video file, metadata, and watch-time history are fully preserved — only the visibility flag changes. The video can be re-published at any time.

### Fields / Request Shape
No request body. The target video is identified by `:id` in the path.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 404 if video not found
- [ ] 403 if not the uploader (owner-only)
- [ ] 200 with the updated video row (is_published: false / visibility: 'draft') on success
- [ ] 200 (idempotent) if the video is already unpublished — do not error on double-unpublish
- [ ] Change is immediately reflected in `GET /api/videos` (video no longer appears in student-facing filtered list)

### Dependencies / Open Questions
- Same schema migration dependency as the Publish ticket. Implement both in a single PR after the schema decision is made — they cannot be split.

### Suggested Priority
**High** — should ship in the same PR as Publish.

---

## Video Management: delete a particular video based on id

> ⚠️ **Likely already implemented** — see `backend/src/routes/videos.ts:173–188`. Verify current behavior against the acceptance criteria below before starting new work; there is one known gap (file cleanup) to address.

### Description
Permanently removes a video's metadata record from Postgres. Only the original uploader may delete a video. Deletion is irreversible. The `ON DELETE CASCADE` on `video_views.video_id` ensures watch-time history is also deleted.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 404 if no video exists with that id
- [ ] 403 if the authenticated user is not the uploader (IDOR prevention — OWASP-08)
- [ ] 204 No Content on success
- [ ] Postgres row deleted; `video_views` rows cascade-deleted automatically
- [ ] **File cleanup (gap in current implementation):** `file_path` on the video row is not deleted from disk. The handler should call `fs.unlink(filePath)` after the DB delete, with graceful handling if the file is already absent (not an error condition). Without this, deleted videos accumulate as orphaned files on the server.

### Dependencies / Open Questions
- Confirm scope of file cleanup: should the handler unlink synchronously before returning 204, or enqueue a background job? For an MVP, synchronous unlink with error suppression is acceptable.
- If publish/unpublish is implemented: should delete be blocked if the video is currently published? Or should delete implicitly unpublish first?

### Suggested Priority
**High** — already implemented; address file cleanup gap before production.

---

## Video Management: upload a particular video

> ⚠️ **Likely already implemented** — see `backend/src/routes/upload.ts`. Two upload modes exist. Verify current behavior against the acceptance criteria below before starting new work.

### Description
Attaches a video file to a metadata record previously created via `POST /api/videos`. Two upload paths are available: a legacy single-shot multipart upload and a resumable chunked upload (preferred for large files). The chunked path supports browser-native resume if connectivity is interrupted mid-upload.

### Fields / Request Shape

**Legacy (single-shot):** `POST /api/videos/:id/upload`
- Content-Type: `multipart/form-data`
- Form field: `file` — the video file

**Chunked init:** `POST /api/videos/:id/upload/init`

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| totalChunks | integer | Yes | 1–5000 |
| originalFilename | string | Yes | 1–255 chars |
| mimetype | string | Yes | One of: `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm` |
| fileSizeBytes | number | Yes | > 0 |

**Chunk upload:** `POST /api/videos/:id/upload/chunk`
- Content-Type: `application/octet-stream`
- Headers: `X-Upload-Id: {uploadId}`, `X-Chunk-Index: {0-based integer}`
- Body: raw bytes, max 5 MB + 1 MB headroom per chunk

**Status resume:** `GET /api/videos/:id/upload/status?uploadId={uploadId}`

### Behavior (chunked path)
1. `POST .../upload/init`: validate mimetype, verify ownership, create Redis session (`upload:session:{uploadId}`), return `{ uploadId, chunkSizeBytes: 5242880 }`
2. `POST .../upload/chunk` (repeated per chunk): validate session, check index bounds, validate magic bytes on chunk 0, write `.part` file, track received chunks in Redis Set
3. When all chunks received: assemble in order, update video `status → 'ready'`, clean up tmp files and Redis keys
4. `GET .../upload/status?uploadId=`: return received chunk list for client-side resume detection

### Acceptance Criteria
- [ ] 401 if not authenticated on any upload endpoint
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 403 if authenticated user did not create the video record (ownership enforced at init step)
- [ ] 409 if video `status` is not `'pending'` at init time (file already uploaded)
- [ ] 415 if mimetype is not one of: `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm`
- [ ] 415 on chunk 0 if first bytes do not match the expected magic bytes for the declared mimetype (MP4: `ftyp` box at bytes 4–8; MKV/WebM: `0x1A 0x45 0xDF 0xA3`; MOV: `0x00 0x00 0x00 0x14 ftyp`)
- [ ] 400 if `X-Upload-Id` or `X-Chunk-Index` headers are absent or invalid on chunk upload
- [ ] 410 if the upload session has expired in Redis (24-hour TTL from init)
- [ ] 403 if the `X-Upload-Id` session's `videoId` does not match `:id` in the path
- [ ] 400 if chunk index ≥ totalChunks
- [ ] 413 if single-shot upload file exceeds 10 GB (`config.maxFileSizeBytes`)
- [ ] On assembly: video status set to `'ready'`, `file_path` and `file_size_bytes` stored, tmp dir and Redis session cleaned
- [ ] 500 with Redis state preserved (allowing retry via last-chunk re-send) if assembly fails
- [ ] Resume: `GET .../upload/status` returns `{ uploadId, receivedChunks: number[], totalChunks, createdAt }`
- [ ] Original filename sanitized: non-word characters replaced with `_`, truncated to 255 chars

### Dependencies / Open Questions
None — ready to verify against both upload paths.

### Suggested Priority
**High** — already implemented (Phase 2 + Phase 3 chunked addition); verify fully before shipping upload UI.

---

## Dashboard Management: Search functionality based on video title

### Description
Extends `GET /api/videos` with an optional `?q=` query parameter that filters results to videos whose title contains the search term (case-insensitive substring match). When `?q=` is absent, all videos are returned unchanged — the change is backward-compatible. Search is server-side; the frontend sends the query parameter and renders whatever the API returns.

### Fields / Request Shape

| Parameter | Location | Type | Required | Constraints |
|-----------|----------|------|----------|-------------|
| q | query string | string | No | max 200 chars; no HTML characters (`<>{}[]`); empty string treated as absent (returns all) |

### Behavior
1. Parse `?q=` from the query string
2. If `q` is absent or empty string after trimming: execute existing `SELECT * FROM videos ORDER BY created_at DESC` — no change
3. If `q` is present and non-empty: execute `SELECT * FROM videos WHERE title ILIKE $1 ORDER BY created_at DESC` with `$1 = '%' + q.trim() + '%'` — value always passed as a parameterized argument, never string-interpolated
4. Return matching array (empty array if no matches — not 404)

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] `GET /api/videos` (no `?q=`) continues to return all videos — fully backward-compatible
- [ ] `GET /api/videos?q=quantum` returns only videos with "quantum" in the title (case-insensitive, any position)
- [ ] `GET /api/videos?q=` (empty string) behaves identically to no `?q=` param
- [ ] 400 if `?q=` exceeds 200 chars
- [ ] 400 if `?q=` contains HTML characters (`<>{}[]`) — same XSS prevention pattern used on video fields
- [ ] 200 with empty array when no titles match (not 404)
- [ ] SQL injection prevention: `q` value is always a parameterized query argument — never interpolated into the SQL string
- [ ] Search is case-insensitive (Postgres `ILIKE`)
- [ ] Results ordered by `created_at DESC` (same as unfiltered endpoint)
- [ ] Performance note: for libraries exceeding ~10,000 videos, a `pg_trgm` GIN index on `videos.title` (`CREATE INDEX ON videos USING GIN (title gin_trgm_ops)`) is recommended. Not required for initial implementation but should be created as a follow-on migration if the library grows large.

### Dependencies / Open Questions
- Confirm whether search should extend to `course` or `department` fields in addition to `title`, or title-only for now.
- If org-scoping is added to `GET /api/videos` (see Flag 1 and the "get all videos" ticket), search must respect that scope — implement or coordinate together.

### Suggested Priority
**Medium** — UX quality-of-life; not blocking any core flows. Implement after CRUD routes and upload flow are verified.

---

## Settings Management: user onboarding

### Description
**Scope is undefined — this ticket requires clarification before any implementation or estimation.**

The title "user onboarding" is ambiguous. Based on the platform's architecture it could mean one or more of the following, each with a different implementation scope:

1. **First-login guided flow:** After registration, redirect the admin to a multi-step setup screen (complete profile, invite team members, upload first video). Requires an `onboarding_completed BOOLEAN NOT NULL DEFAULT false` column on `users` and a middleware or SSR check gating access until the flag is set.
2. **Terms of service / acceptable use policy acceptance:** Display the institution's T&C on first login; block access until acknowledged. Requires a `tos_accepted_at TIMESTAMPTZ` column and a content management decision (where is the T&C text stored and versioned?).
3. **MFA / OTP enrollment:** Force the admin to configure their OTP delivery method on first login. Blocked by the OTP delivery method decision (same as Auth Verify OTP API).
4. **Profile completion prompt:** Accounts created via `POST /api/users` (admin-created, not self-registered) have no username, phone, or logo. On first login, prompt these users to complete their profile before accessing the dashboard. Requires a completeness check (missing required fields → redirect) and depends on the Settings: organizational details update ticket.

### Acceptance Criteria
**Cannot be written until scope is defined.** Add acceptance criteria once the scope decision above is made.

### Dependencies / Open Questions
- **Scope undefined** — do not start implementation until the team agrees which of options 1–4 (or a combination) is in scope for this ticket.
- Option 1 requires: `onboarding_completed` column migration.
- Option 2 requires: T&C content decision (where stored, how versioned) + `tos_accepted_at` column migration.
- Option 3 requires: OTP delivery method decision (currently unresolved; see Auth Verify OTP API open questions).
- Option 4 requires: Settings: organizational details update ticket to be implemented first.

### Suggested Priority
**Low (blocked)** — do not start until scope is clarified with stakeholders.

---

## Settings Management: organizational details update

### Description
Allows the authenticated admin to update the mutable fields of their account profile: username, phone, and logo_url. Per the Organization Registration ticket, `org_name` and `email` are locked permanently after registration and must not be updatable through any endpoint. Password changes are out of scope for this ticket and should be tracked separately.

### Fields / Request Shape (all optional; at least one required)

| Field | Type | Constraints |
|-------|------|-------------|
| username | string | 3–100 chars; pattern `^[a-zA-Z0-9_-]+$` (alphanumeric, underscore, dash only); globally unique across all users |
| phone | string | Indian phone format: 10-digit mobile `^[6-9]\d{9}$` or with +91 prefix `^\+91[6-9]\d{9}$` |
| logo_url | string | max 2048 chars; must be a syntactically valid URL (`https://` or `http://` scheme) |

### Behavior
1. Authenticate request via `vod_token` cookie
2. Validate body schema: at least one of the accepted fields present; reject unknown fields (`additionalProperties: false` must exclude `org_name`, `email`, `password`, `role`)
3. If `username` present: check uniqueness against all users except the current user (`WHERE email != $currentEmail`)
4. If all validations pass: `UPDATE users SET [fields] WHERE id = $userId RETURNING id, email, username, org_name, phone, logo_url, role`
5. Return 200 with the updated profile object

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if body is empty or contains only unrecognized fields
- [ ] 400 if `username` is provided but fails pattern (`^[a-zA-Z0-9_-]+$`) or length (3–100 chars)
- [ ] 400 if `phone` is provided but does not match Indian mobile format
- [ ] 400 if `logo_url` is provided but exceeds 2048 chars or is not a valid URL
- [ ] 409 if `username` is already in use by another user
- [ ] 403 equivalent: `org_name` and `email` must not be accepted even if submitted — rejected via `additionalProperties: false` with 400, not silently ignored
- [ ] 200 with `{ id, email, username, org_name, phone, logo_url, role }` on success — `password_hash` must never appear in the response
- [ ] No rate limit required (low-frequency, authenticated, self-scoped)
- [ ] Successful update logged at INFO: `{ event: 'profile_updated', userId, fields: [list of updated field names] }`

### Dependencies / Open Questions
- **No user-self-update endpoint exists yet.** The current `/api/users` routes only support `GET /` (list all, admin-only) and `POST /` (create, admin-only). A new `PATCH /api/auth/me` or `PATCH /api/users/me` route is needed; choose one and keep it consistent with the `/api/auth/me` GET route that already exists.
- **logo_url size constraint:** the registration ticket says logo must not exceed 2 MB. If `logo_url` is a URL pointing to an already-hosted image (not an in-band upload), the server cannot enforce the 2 MB constraint without fetching the asset. Decide whether: (a) the constraint is enforced client-side only, (b) the server does a HEAD request to check Content-Length, or (c) logo upload is converted to an in-band file upload endpoint (separate ticket). Resolve before implementing.
- **Password change** is not in scope here — track as a separate ticket (`PATCH /api/auth/password` or `/api/users/me/password`).

### Suggested Priority
**Medium** — needed for admin profile management; implement after core auth flow is complete and verified.

---

## Analytics Section: get the watch time of all videos for an org for a week on day basis

> ⚠️ **Likely already implemented (partially)** — see `backend/src/routes/analytics.ts:59–145` (`GET /api/analytics/watch-time`). The endpoint exists and returns weekly watch-time data, but it aggregates platform-wide with no org-scoping filter. See Architecture Flags 1 and 2 before working this ticket.

### Description
Returns a 7-day rolling window of watch-time metrics for all videos belonging to the authenticated admin's organization (videos where `uploaded_by = authenticated user.id`), broken down by calendar day. Days with no views return zeros. Used by the analytics dashboard to render the weekly engagement trend chart.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 200 with `weeklyWatchTime`: array of exactly 7 objects in chronological order (oldest day first)
- [ ] Each object: `{ day: "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun", date: "YYYY-MM-DD", minutes: number, views: number }`
- [ ] Days with no views in this org's videos return `minutes: 0, views: 0` (zero-filled via LEFT JOIN)
- [ ] **Org scope (gap vs. current):** all three sub-queries in the endpoint must join through `videos` and filter `videos.uploaded_by = $userId` — watch-time from other organizations' videos must not appear
- [ ] Response also includes `topVideos` array and `mostWatchedToday` object — see separate tickets for those fields' acceptance criteria
- [ ] No rate limit (authenticated read-only)

**Gap to fix:** Add `JOIN videos v ON v.id = vv.video_id WHERE v.uploaded_by = $userId` to the `agg` CTE in the weekly query (and to the topVideos and mostWatchedToday sub-queries in the same endpoint). The `$userId` bind param is `request.user.sub`.

### Dependencies / Open Questions
- **Architecture Flag 2 (ingestion missing):** video_views has no write endpoint — all watch-time data is seeded demo data. Create the `POST /api/videos/:id/view` ingestion ticket and implement it before this ticket shows real data in production.
- Org-scoping interpretation: this ticket assumes org = single admin user (see Flag 1). If multi-admin-per-org is ever needed, a schema change is required — do not build for it now.
- Top 5 and most-watched-today fields share the same org-scope fix — address all three in one PR.

### Suggested Priority
**High** — dashboard analytics currently show seeded demo data; org-scoping gap makes them misleading in a multi-user deployment.

---

## Analytics Section: get a watch time of a week on daily basis for a particular video

> ⚠️ **Likely already implemented** — see `backend/src/routes/analytics.ts:148–186` (`GET /api/analytics/watch-time/:videoId`). Verify current behavior against the acceptance criteria below; there is one known gap (missing 404 for unknown video IDs).

### Description
Returns a 7-day rolling window of watch-time metrics broken down by day for one specific video. Used by the individual video detail page to render a per-video engagement chart. Days with no views return zeros.

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:videoId` is not a valid UUID v4
- [ ] **404 if no video exists with that id (gap in current implementation)** — the current handler queries `video_views` directly without first checking `videos`, so a valid-format UUID for a non-existent video returns 200 with 7 days of zeros instead of 404
- [ ] 200 with `{ weeklyWatchTime: [ { day, minutes, views }, ... ] }` — exactly 7 objects in chronological order
- [ ] Each day object: `{ day: "Mon" | ... , minutes: number, views: number }`
- [ ] Days with no views: `minutes: 0, views: 0`
- [ ] No ownership check — any authenticated user may view analytics for any video (confirm this is intended for this admin-only platform)

**Gap to fix:** Add a preliminary `SELECT id FROM videos WHERE id = $1` check before the main query and return 404 if no row found.

### Dependencies / Open Questions
- **Architecture Flag 2 (ingestion missing):** video_views has no write endpoint — the weekly data shown is seed data only. Create and implement the `POST /api/videos/:id/view` ingestion ticket first.
- Confirm whether the endpoint should be restricted to the video's uploader only (owner-scoped) or readable by all admins.

### Suggested Priority
**Medium** — already implemented; fix 404 gap and verify before building the video-detail analytics chart.

---

## Analytics Section: get top 5 videos based on watch for a week

> ⚠️ **Likely already implemented** — returned as the `topVideos` field in `GET /api/analytics/watch-time` — see `backend/src/routes/analytics.ts:86–101`. No dedicated endpoint. Verify current behavior against the acceptance criteria below; the org-scoping gap applies here too.

### Description
Returns the 5 videos with the highest total watch time over the last 7 days, along with their total minutes watched and view count for that window. Surfaced in the analytics dashboard as a "most-watched this week" module. Returned as part of the `GET /api/analytics/watch-time` response — not a dedicated endpoint.

### Acceptance Criteria
- [ ] Included in `GET /api/analytics/watch-time` response as `topVideos: TopVideo[]`
- [ ] At most 5 items (LIMIT 5); fewer if fewer videos have been watched in the 7-day window
- [ ] Each item: `{ id, title, course, department, totalMinutes: number, viewCount: number }`
- [ ] Ordered by `total_minutes DESC` for the last 7 days
- [ ] Videos with zero views in the window may appear (LEFT JOIN — they rank at the bottom with `totalMinutes: 0`)
- [ ] **Org scope (gap):** must filter to videos where `uploaded_by = authenticated user.id` — currently returns top 5 platform-wide

**Gap to fix:** Add the org scope JOIN to the `topVideos` sub-query in the same endpoint alongside the weekly watch-time fix.

### Dependencies / Open Questions
- **Architecture Flag 2 (ingestion missing):** video_views has no write endpoint. Top-5 ranking is showing seed data only.
- Fix org-scoping in the same PR as the weekly watch-time and most-watched-today tickets — they share the same endpoint and the same fix.
- Future: if independent caching per module is needed (e.g., top-5 refreshes more frequently than weekly trend), expose as a dedicated `GET /api/analytics/top-videos` endpoint. Not needed now.

### Suggested Priority
**Medium** — fix org-scoping in the same PR as the weekly watch-time ticket.

---

## Analytics Section: most watched video for a day

> ⚠️ **Likely already implemented** — returned as the `mostWatchedToday` field in `GET /api/analytics/watch-time` — see `backend/src/routes/analytics.ts:103–117`. No dedicated endpoint. Verify current behavior against the acceptance criteria below; the org-scoping gap and a timezone issue both apply.

### Description
Returns the single video with the highest view count for the current calendar day, within the authenticated admin's organization. Surfaced on the analytics dashboard as a "today's spotlight" metric. Returns `null` if no views have been recorded today. Returned as part of the `GET /api/analytics/watch-time` response.

### Acceptance Criteria
- [ ] Included in `GET /api/analytics/watch-time` response as `mostWatchedToday: TopVideo | null`
- [ ] Returns `null` if no views exist for today in this org's videos
- [ ] Object shape: `{ id, title, course, department, totalMinutes: number, viewCount: number }`
- [ ] Ordered by `view_count DESC LIMIT 1`
- [ ] "Today" defined as the calendar day in **IST (UTC+5:30)**, not UTC — `DATE_TRUNC('day', viewed_at AT TIME ZONE 'Asia/Kolkata')` — the current query uses plain `DATE_TRUNC('day', NOW())` in UTC, which shifts the day boundary by 5h30m relative to Indian Standard Time
- [ ] **Org scope (gap):** must filter to videos where `uploaded_by = authenticated user.id`

**Gap to fix (two changes):**
1. Add `AT TIME ZONE 'Asia/Kolkata'` to the `viewed_at` date-trunc in the `mostWatchedToday` sub-query.
2. Add the org-scope JOIN (same as the other sub-queries in this endpoint).

### Dependencies / Open Questions
- **Architecture Flag 2 (ingestion missing):** video_views has no write endpoint — the "today" value is seeded data frozen in time.
- Timezone: confirm with the IITK team whether "today" should be UTC (current behavior) or IST. Applying `AT TIME ZONE 'Asia/Kolkata'` is recommended given the platform's user base; requires the `timezone` PostgreSQL extension or `AT TIME ZONE` string (supported natively in Postgres without extensions).
- Fix org-scoping and timezone in the same PR as the weekly watch-time and top-5 tickets.

### Suggested Priority
**Medium** — fix alongside the other watch-time tickets in one PR.

---

## Prerequisite Ticket (suggested — not yet on the board)

## Analytics: record a video view event

### Description
Provides a write endpoint so the frontend player can record a completed (or partially completed) watch session. Without this endpoint, the `video_views` table is populated only by the one-time seed in migration 002 and receives no live data. All four analytics watch-time tickets depend on this existing.

Endpoint: `POST /api/videos/:id/view`

### Fields / Request Shape

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| watch_duration_sec | integer | Yes | min 0; max 86400 (24 hours — sanity cap) |

### Acceptance Criteria
- [ ] 401 if not authenticated
- [ ] 400 if `:id` is not a valid UUID v4
- [ ] 400 if `watch_duration_sec` is absent, non-integer, negative, or > 86400
- [ ] 404 if no video exists with that id
- [ ] 409 if video `status` is not `'ready'` (cannot record a view on an unprocessed video)
- [ ] 201 on success; response body: `{ ok: true }`
- [ ] Inserts one row: `INSERT INTO video_views (video_id, watch_duration_sec) VALUES ($1, $2)`
- [ ] Rate limit: max 60 requests / user / hour (prevents rapid-fire view inflation)
- [ ] No de-duplication by user (video_views has no user_id column) — confirm this is acceptable or flag for a schema change adding `user_id UUID REFERENCES users(id)`

### Suggested Priority
**High** — blocks all 4 analytics watch-time tickets from showing real data.
