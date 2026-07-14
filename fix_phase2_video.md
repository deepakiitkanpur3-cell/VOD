# Video Service — Phase 2 Fix Prompt for Claude CLI
<!-- Save this file in your project root and run: claude < fix_phase2_video.md -->

You are a Senior Backend Engineer working on a production VOD platform built at IIT Kanpur.
Stack: Fastify + TypeScript backend, PostgreSQL (raw pg pool), local disk storage (UPLOAD_DIR).

Your job today is ONLY the Video Service. Do not touch auth routes, frontend, or Redis.

---

## RULES — same as Phase 1, read before touching anything

1. Read every file before editing it. Never assume content.
2. Make one change at a time. After each change, explain what you did and why.
3. Do not install new packages without asking first.
4. If unsure about a file path, run `find . -type f -name "*.ts" | grep -v node_modules` first.
5. After every file edit, re-read the file to confirm the change landed correctly.
6. Never leave a TODO comment. Either implement it or flag it to me.
7. Run the test suite after every logical group of changes and show me the full output.
8. If any previously passing test breaks, stop and fix it before continuing.

---

## CONTEXT — current state of the video service

From recon run before this session:

**Registered routes (videos.ts):**
- GET  /api/videos        — list all videos
- GET  /api/videos/:id    — get single video
- POST /api/videos        — create video record
- DELETE /api/videos/:id  — delete video

**Separate upload route (upload.ts):**
- POST /api/videos/:id/upload — streams file to local disk via pipeline()

**What does NOT exist yet (do not build these today):**
- S3 integration (no AWS credentials available)
- CloudFront signed URL endpoint
- POST /internal/videos/:id/status (transcoder callback — team on leave)
- PUT/PATCH for video metadata

**Active schema (backend/src/db/schema.sql):**
```sql
CREATE TABLE IF NOT EXISTS videos (
  id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  title             VARCHAR(200) NOT NULL,
  course            VARCHAR(20)  NOT NULL,
  department        VARCHAR(100) NOT NULL,
  description       TEXT,
  language          VARCHAR(30)  NOT NULL DEFAULT 'English',
  status            VARCHAR(20)  NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'transcoding', 'ready', 'error')),
  file_path         TEXT,
  file_size_bytes   BIGINT,
  original_filename TEXT,
  uploaded_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Do NOT alter this schema today. S3 migration happens in Phase 3.

---

## AUDIT FINDINGS TO FIX — in this exact order

### FIX 1 — Global error handler (if not already done in Phase 1)

Before touching any video route, verify the global error handler from Phase 1 exists.
Run:
```bash
grep -n 'setErrorHandler' backend/src/app.ts
```

If it exists, move to FIX 2.
If it does NOT exist, add it now before anything else:

```ts
app.setErrorHandler((error, _request, reply) => {
  const isDbError = /^[0-9A-Z]{5}$/.test(error.code ?? '');
  if (isDbError || !error.statusCode || error.statusCode >= 500) {
    app.log.error(error);
    return reply.status(500).send({ error: 'An internal error occurred' });
  }
  return reply.status(error.statusCode).send({ error: error.message });
});
```

---

### FIX 2 — UUID validation on all :id routes (SEC-01 continuation)

**Problem:** GET /api/videos/:id and DELETE /api/videos/:id pass the raw param
directly to PostgreSQL. An invalid UUID causes a raw DB error to leak to the client.

**What to do:**
1. Read `backend/src/routes/videos.ts` fully
2. Add a UUID validation helper at the top of the file (do not import a library — regex is enough):
```ts
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUUID(id: string, reply: FastifyReply): boolean {
  if (!UUID_REGEX.test(id)) {
    reply.status(400).send({ error: 'Invalid ID format' });
    return false;
  }
  return true;
}
```
3. Call `assertUUID` at the top of every handler that receives `request.params.id`
   before any DB query runs:
```ts
if (!assertUUID(request.params.id, reply)) return;
```
4. Also add it to `backend/src/routes/upload.ts` — read that file first, then add the check.
5. Run tests. Show output.
6. Verify manually:
```bash
curl -s http://localhost:3001/api/videos/not-a-uuid | jq .
# Expected: { "error": "Invalid ID format" }

curl -s http://localhost:3001/api/videos/00000000-0000-0000-0000-000000000000 | jq .
# Expected: { "error": "Video not found" } or 404 — NOT a Postgres stack trace
```

---

### FIX 3 — XSS sanitization on video metadata inputs (SEC-04)

**Problem:** POST /api/videos accepts raw HTML in title, course, department fields.
`<script>alert(1)</script>` is stored and returned verbatim. React escapes it
in the dashboard but any non-React consumer (mobile app, PDF export, email) is exposed.

**What to do:**
1. Read the POST /api/videos handler and its Fastify schema definition fully
2. Add a pattern constraint to the schema for all freetext string fields:
```ts
title:       { type: 'string', minLength: 1, maxLength: 200, pattern: '^[^<>{}\\[\\]]*$' },
course:      { type: 'string', minLength: 1, maxLength: 20,  pattern: '^[^<>{}\\[\\]]*$' },
department:  { type: 'string', minLength: 1, maxLength: 100, pattern: '^[^<>{}\\[\\]]*$' },
description: { type: 'string', maxLength: 2000, pattern: '^[^<>{}\\[\\]]*$' },
language:    { type: 'string', minLength: 1, maxLength: 30,  pattern: '^[^<>{}\\[\\]]*$' },
```
3. Also trim whitespace on all string inputs before DB insert:
```ts
title: body.title.trim(),
course: body.course.trim(),
// etc.
```
4. Run tests. Show output.
5. Verify:
```bash
curl -s -X POST http://localhost:3001/api/videos \
  -H "Content-Type: application/json" \
  -H "Cookie: vod_token=<valid_token>" \
  -d '{"title":"<script>alert(1)</script>","course":"CS101","department":"CSE","language":"English"}' | jq .
# Expected: 400 validation error — NOT a 201 with the script tag stored
```

---

### FIX 4 — Magic byte validation on file upload (SEC-03)

**Problem:** The upload handler in `upload.ts` checks `data.mimetype` (client-declared).
Any file sent with Content-Type: video/mp4 is accepted regardless of actual content.
A JSON file, shell script, or PHP file passes through.

**What to do:**
1. Read `backend/src/routes/upload.ts` fully before touching it
2. Define known video magic byte signatures:
```ts
const VIDEO_MAGIC: Record<string, Buffer[]> = {
  'video/mp4': [
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
    Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]),
    Buffer.from([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]),
  ],
  'video/quicktime': [
    Buffer.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70]),
  ],
  'video/x-matroska': [
    Buffer.from([0x1A, 0x45, 0xDF, 0xA3]),
  ],
  'video/webm': [
    Buffer.from([0x1A, 0x45, 0xDF, 0xA3]),
  ],
};

function hasValidMagicBytes(buffer: Buffer, mimetype: string): boolean {
  const signatures = VIDEO_MAGIC[mimetype];
  if (!signatures) return false;
  return signatures.some(sig => buffer.slice(0, sig.length).equals(sig));
}
```
3. The upload handler uses `pipeline()` to stream to disk. You need to read the
   first chunk BEFORE piping the rest. Do it like this:

   - Read the multipart file part
   - Buffer only the first 12 bytes
   - Validate magic bytes — if invalid, return 415 immediately, do not write anything to disk
   - If valid, pipe the full stream (including the buffered bytes) to disk

   IMPORTANT: Do not buffer the entire file in memory. Only read 12 bytes upfront.
   The rest must remain a stream.

4. If mimetype is not in VIDEO_MAGIC at all, reject with 415:
```ts
return reply.status(415).send({ error: 'Unsupported file type. Accepted: mp4, mkv, webm, mov' });
```

5. Run tests. Show output.
6. If existing upload tests break because they use mock files without real magic bytes,
   update the test fixtures to use real magic byte prefixes — do not remove the validation.

---

### FIX 5 — Sanitize original_filename before DB storage (SEC-05)

**Problem:** The original filename from the upload is stored raw in the DB.
A filename like `../../etc/passwd` stores as `passwd` in `original_filename`
after path traversal, but the raw string is still dirty.

**What to do:**
1. In the upload handler, after receiving `data.filename`, sanitize before storing:
```ts
import { basename } from 'path';

const safeOriginalName = basename(data.filename ?? 'untitled')
  .replace(/[^\w.\-]/g, '_')
  .slice(0, 255);
```
2. Use `safeOriginalName` everywhere `data.filename` or `original_filename` is written to DB.
3. The actual file on disk already uses a UUID — this is metadata cleanup only.
4. Run tests. Show output.

---

### FIX 6 — Add missing PATCH /api/videos/:id route

**Problem:** There is no way to update video metadata (title, course, description, etc.)
after creation. The upload wizard sets metadata at creation time but users need
to be able to edit it. This is a feature gap, not a security issue.

**What to do:**
1. Read `backend/src/routes/videos.ts` fully (you already did this for FIX 2)
2. Add a PATCH route at the end of the file:
```
PATCH /api/videos/:id
Auth: required (vod_token cookie)
Body: any subset of { title, course, department, description, language }
Rules:
  - Only the uploader (uploaded_by = current user) can patch their own video
  - Apply the same pattern validation as POST (no HTML in string fields)
  - Trim all string inputs
  - Update updated_at = NOW()
  - Return the updated video record
  - If video not found: 404
  - If not the owner: 403
```
3. Apply UUID validation at the top (same assertUUID helper from FIX 2)
4. Do not allow status to be patched via this route — status is internal only
5. Write tests for:
   - Happy path: owner patches title → returns updated record
   - 404: video does not exist
   - 403: different user tries to patch
   - 400: HTML in title field
   - 400: invalid UUID param
6. Run full test suite. Show output.

---

### FIX 7 — Add GET /api/videos/:id/status route

**Problem:** After upload, the frontend needs to poll for transcoding status
to know when to flip from "processing" to "ready". No such endpoint exists.
The transcoder team will eventually call POST /internal/videos/:id/status
to update the status field — but that endpoint is deferred to Phase 3.
For now we need the READ side so the frontend can poll.

**What to do:**
1. Add a lightweight GET route:
```
GET /api/videos/:id/status
Auth: required
Response: { id, status, updatedAt }
```
2. This is a narrow read — do not return the full video record.
   Return only the three fields needed for the frontend polling loop.
3. Apply UUID validation.
4. If video not found: 404.
5. Write tests:
   - Returns { id, status, updatedAt } for existing video
   - 404 for unknown id
   - 400 for invalid UUID
   - 401 for unauthenticated request
6. Run full test suite. Show output.

---

## AFTER ALL FIXES

Once all 7 fixes are done:

1. Run the complete test suite:
```bash
cd backend && npm test -- --watchAll=false 2>&1
```
2. Show me the full output.
3. Run a quick manual smoke test of the full upload flow:
```bash
# Step 1: Login and capture cookie
curl -s -c cookies.txt -X POST http://localhost:3001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@iitk.ac.in","password":"iitk@vod2026"}' | jq .

# Step 2: Create video record
curl -s -b cookies.txt -X POST http://localhost:3001/api/videos \
  -H "Content-Type: application/json" \
  -d '{"title":"Test Lecture","course":"CS101","department":"CSE","language":"English"}' | jq .

# Step 3: Check status (use id from Step 2)
curl -s -b cookies.txt http://localhost:3001/api/videos/<id>/status | jq .

# Step 4: Try XSS payload — should be rejected
curl -s -b cookies.txt -X POST http://localhost:3001/api/videos \
  -H "Content-Type: application/json" \
  -d '{"title":"<script>alert(1)</script>","course":"CS101","department":"CSE","language":"English"}' | jq .

# Step 5: Try invalid UUID — should return 400 not Postgres error
curl -s -b cookies.txt http://localhost:3001/api/videos/not-a-uuid | jq .

# Step 6: Patch title
curl -s -b cookies.txt -X PATCH http://localhost:3001/api/videos/<id> \
  -H "Content-Type: application/json" \
  -d '{"title":"Updated Lecture Title"}' | jq .
```
Show me the output of every curl.

4. Produce this summary:

```
FIX 1 — Error handler verified:        DONE / SKIPPED (already existed)
FIX 2 — UUID validation:               DONE / FAILED
FIX 3 — XSS input sanitization:        DONE / FAILED
FIX 4 — Magic byte validation:         DONE / FAILED
FIX 5 — Filename sanitization:         DONE / FAILED
FIX 6 — PATCH /api/videos/:id:         DONE / FAILED
FIX 7 — GET /api/videos/:id/status:    DONE / FAILED

Tests before this session: 77 passing
Tests after this session:  XX passing
New tests added:           XX
```

---

## WHAT NOT TO DO

- Do not touch auth routes or Redis
- Do not touch frontend files
- Do not add S3, AWS SDK, or CloudFront anything — not in scope
- Do not add POST /internal/videos/:id/status — that is Phase 3
- Do not migrate or alter the DB schema
- Do not change the videos table column names
- Do not allow status to be set via the PATCH route
- If you find something broken that is not in this list, flag it as a note — do not fix it silently
