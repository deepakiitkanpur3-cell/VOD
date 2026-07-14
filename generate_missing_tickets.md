# Generate Missing Ticket Descriptions — Prompt for Claude CLI
<!-- Save in project root and run: claude < generate_missing_tickets.md -->
<!-- Before running, place the full ticket board content at project root as board.md -->

You are a Senior Engineer maintaining a project ticket board for a production VOD platform
built at IIT Kanpur. Stack: Fastify + TypeScript backend, Next.js 14 App Router frontend,
PostgreSQL, Redis, HttpOnly cookie auth (vod_token + vod_refresh).

The board has TWO kinds of entries:
1. Fully written tickets — with Description, Fields, Acceptance Criteria etc.
2. Bare titles with no detail at all (e.g. "Auth Logout", "Video Management: get all videos")

Your job: read the fully-written tickets to learn the house style, read the actual codebase
to know what's really there, then write matching descriptions for every bare-title ticket.

---

## STEP 1 — Read the ticket board

```bash
cat board.md
```

If not found:
```bash
find . -maxdepth 2 -iname "*board*" -o -iname "*ticket*" | grep -v node_modules
```

Show me the full contents. Then explicitly separate the tickets into two lists and show me:

```
FULLY WRITTEN TICKETS (style reference):
1. ...
2. ...

BARE-TITLE TICKETS (need descriptions written):
1. ...
2. ...
```

---

## STEP 2 — Extract the house style from the fully-written tickets

Before writing anything, analyze the fully-written tickets (Organization Registration,
Auth Login, AUTH-get Captcha, AUTH-verify-captcha) and note their conventions:
- How fields are listed (name, required/optional, uniqueness constraints)
- How acceptance criteria are phrased (specific numbers: TTLs, char limits, rate limits,
  status codes — never vague language)
- How security-sensitive behavior is called out explicitly (e.g. "never reveals whether
  the email is registered", "bcrypt min cost factor 8", "constant-time comparison")
- Structure: Description → Fields (if applicable) → Behavior (if applicable) →
  Acceptance Criteria

You must match this exact style and level of specificity for every ticket you write.
Do not write vaguer or less detailed tickets than the reference examples.

---

## STEP 3 — Full codebase recon before writing any ticket

Do NOT write from memory or assumption. Run this recon and read the actual files:

```bash
# All registered backend routes today
grep -rn 'fastify\.\(get\|post\|put\|patch\|delete\)' backend/src/routes --include="*.ts" | grep -v node_modules

# Auth routes in full
cat backend/src/routes/auth.ts

# Video routes in full
cat backend/src/routes/videos.ts
cat backend/src/routes/upload.ts 2>/dev/null

# Current DB schema — critical for checking if "organization" exists anywhere
cat backend/src/db/schema.sql

# Search specifically for any existing organization/tenant concept
grep -rn -i 'organization\|org_id\|tenant' backend/src --include="*.ts" --include="*.sql" | grep -v node_modules

# Redis usage patterns
grep -rn 'redis\.' backend/src --include="*.ts" | grep -v node_modules | grep -v test

# Existing rate limit patterns (for matching style in new tickets)
grep -rn 'rateLimit' backend/src --include="*.ts" | grep -v node_modules

# Frontend structure — for Dashboard/Settings/Analytics tickets
find frontend/src/app -type f -name "*.tsx" | grep -v node_modules | sort

# api.ts current methods
grep -n 'export\|async ' frontend/src/lib/api.ts

# Check what analytics infra exists, if any (ClickHouse was discussed in architecture)
grep -rn -i 'clickhouse\|analytics\|watch_time\|watch time' backend/src --include="*.ts" | grep -v node_modules

# Check existing test coverage per area
find backend/src/__tests__ -iname "*.test.ts" | grep -v node_modules
```

Show me all output before writing a single description.

---

## STEP 4 — Critical flag: check for the Organization/multi-tenancy gap

Before writing ANY ticket description, answer this explicitly and show me your answer:

**Does an `organizations` table or `organization_id` column exist anywhere in the current
schema or codebase?**

If NO (which is expected based on prior context — the current schema has `users`,
`videos`, `refresh_tokens` with no org concept):

Write this as a standalone flag BEFORE any ticket descriptions, in bold, at the top
of your output file:

```markdown
> ⚠️ **ARCHITECTURE FLAG — read before working any ticket below**
>
> The "Organization Registration" ticket and several others (Settings: organizational
> details update, Analytics: watch time for an org) describe a multi-tenant model where
> users belong to an Organization. No `organizations` table or `organization_id` column
> exists anywhere in the current schema (backend/src/db/schema.sql).
>
> This is not a small feature — it is a schema migration affecting `users`, likely
> `videos` (org-scoped video ownership), and every analytics query described below
> (which all assume "for an org" as a filter dimension).
>
> Recommend resolving this as its own ticket/spike BEFORE implementing Organization
> Registration or any ticket that depends on org-scoped data. Do not silently assume
> a shape for this — flag it for explicit planning.
```

If an organizations concept DOES already exist somewhere you find in recon, report
what you found instead and skip this flag.

---

## STEP 5 — Write descriptions for each bare-title ticket

For each bare-title ticket, use this structure (matching the house style you extracted
in Step 2):

```markdown
## [Ticket Title]

[If this appears to already be built based on recon — add this line first, in bold:]
> ⚠️ **Likely already implemented** — see `[file:line]`. Verify current behavior
> against the acceptance criteria below before starting new work; this ticket may
> only need a gap-check, not new development.

### Description
[1-3 sentences: what this endpoint/feature does and why, grounded in actual context
of this specific platform — not generic SaaS boilerplate.]

### Fields / Request Shape
[Only include if applicable — e.g. for GET endpoints with query params, or POST/PATCH
with a body. Match the Fields table style from Organization Registration and Auth Login.]

### Behavior
[Only include if the ticket involves a multi-step process, matching the numbered
Behavior style used in the CAPTCHA tickets. Skip this section for simple CRUD.]

### Acceptance Criteria
- [ ] Specific status codes for every outcome (200/201/400/401/403/404/409/410/429 etc.)
- [ ] Specific validation rules if the ticket takes input (matching the precision of
      "min 10 chars, 2 uppercase, 2 numbers, 1 special char" style from the reference tickets)
- [ ] Specific rate limits if this is an auth-adjacent or abuse-prone endpoint
      (match existing patterns found in recon — e.g. if login is 5/15min, say so
      explicitly if this ticket should mirror that)
- [ ] Ownership/authorization rules if this touches user-owned or org-owned data
      (e.g. "only the uploader or an org admin can patch/delete a video")
- [ ] Never vague — no "should work correctly" or "should be secure" without a
      concrete, testable condition attached

### Dependencies / Open Questions
[Explicit dependencies on other tickets in this same board — e.g. "Video Management:
publish/unpublish" tickets likely need a `status` or `visibility` field decision;
Analytics tickets depend on the Organization schema flag above; OTP tickets depend
on delivery method decision (email vs TOTP) if not already settled.
If none, write "None — ready to implement."]

### Suggested Priority
[High / Medium / Low with one sentence of reasoning]
```

---

## SPECIFIC GUIDANCE FOR CERTAIN TICKETS

**Auth Verify OTP API / Auth Resend OTP API:**
Check recon for any existing OTP-related code. If none exists, these tickets have an
open dependency: OTP delivery method (email vs TOTP) is not yet decided. State this
explicitly in Open Questions — do not assume email or TOTP silently.

**Auth refresh token / Auth Logout:**
Almost certainly already implemented (built in an earlier phase). Recon should confirm
via `grep -rn 'refresh\|logout' backend/src/routes/auth.ts`. If found, mark with the
"Likely already implemented" flag and write the ticket as a verification/gap-check task
rather than new development — list what SHOULD already be true per the acceptance
criteria and note this is confirming existing behavior, not building new.

**Video Management: publish / unpublish a video:**
Check the current `status` CHECK constraint in schema.sql
(`'pending', 'transcoding', 'ready', 'error'`). "Publish/unpublish" as described here
sounds like a DIFFERENT concept from transcoding status — likely a visibility flag
(e.g. `is_published boolean` or `visibility` enum) separate from `status`. Flag this
distinction explicitly: publishing a video is presumably about whether STUDENTS/viewers
can see it, independent of whether transcoding finished. Do not conflate the two.
This needs a schema decision — flag it in Open Questions rather than assuming.

**Dashboard: Search functionality based on video title:**
Check if any existing GET /api/videos supports a query param for search. If not,
this is new — note whether search should be case-insensitive substring match, whether
it needs a Postgres index (e.g. trigram/GIN index for performance at scale), and flag
that as an implementation consideration in the ticket, not a silent assumption.

**Settings: user onboarding:**
This is vague as a title alone. Write the Open Questions section asking specifically
what "onboarding" means here — first-login profile completion? Terms acceptance?
MFA setup? Do not guess a scope for this one; the ambiguity is too wide to safely assume.

**Analytics tickets (all 4):**
All four depend on the Organization schema flag from Step 4 AND on whether any
analytics data pipeline exists yet (recon checks for ClickHouse references — this was
discussed in earlier architecture sessions but may not be implemented). If no watch-time
event ingestion exists at all, these 4 tickets have a shared upstream dependency:
an events table/pipeline that records watch sessions (videoId, userId, timestamp,
durationWatched) must exist before ANY of these 4 can be built. State this shared
dependency explicitly in each of the 4 tickets' Open Questions, and suggest bundling
"build watch-time event ingestion" as a prerequisite ticket if it doesn't already exist.

---

## OUTPUT

Write everything to a single file: `board_expanded.md`

Structure:
1. The architecture flag from Step 4 (if applicable) at the very top
2. A table of contents linking to every ticket (both originally-detailed and newly-written)
3. All originally fully-written tickets, unchanged, for context/completeness
4. All newly-written ticket descriptions, in the same order they appeared on the board

After writing the file, show me:
1. The full contents of `board_expanded.md`
2. A summary list of every ticket that has open questions blocking implementation
3. A summary list of every ticket flagged as "likely already implemented"
4. Explicit callout of the shared Analytics dependency if it applies
