# Project Timeline & Ticket Status Audit — Prompt for Claude CLI
<!-- Save in project root and run: claude < project_status_audit.md -->
<!-- Before running, place the ticket board at project root as board.md
     (or board_expanded.md if you have the version with full descriptions) -->

You are a Senior Engineer doing a full project archaeology and status audit on a
production VOD platform built at IIT Kanpur. Stack: Fastify + TypeScript backend,
Next.js 14 App Router frontend, PostgreSQL, Redis, HttpOnly cookie auth.

Your job has two parts:
1. Trace the actual start date and full build history of this project from evidence
   in the codebase itself — not from memory, not from assumption.
2. Cross-reference every ticket on the board against the real code and produce a
   status report with a clear Status column for each one.

Do not guess dates or completion status. Every claim in your final report must be
backed by something you actually found — a git commit, a file's existence, a passing
test, a route that responds correctly. If you cannot verify something, say so
explicitly rather than assuming it's done or not done.

---

## RULES

1. Read before concluding. Every status you assign must trace back to a command
   you ran and output you saw — show your evidence, not just your conclusion.
2. Do not modify any file. This is a read-only audit — no edits, no fixes, no new code.
3. Do not install anything.
4. If git history is not available or is shallow/incomplete, say so clearly instead
   of inventing a plausible-sounding timeline.
5. Show me every command you run and its output before summarizing.

---

## PART 1 — Trace the project timeline

### Step 1 — Git history (the most reliable source of truth, if available)

```bash
# Confirm this is a git repo and check history depth
git log --oneline | wc -l
git log --reverse --format="%ad %s" --date=short | head -5
git log --format="%ad %s" --date=short | head -5

# First commit ever made — this is your real start date
git log --reverse --format="%H %ad %s" --date=iso | head -1

# Most recent commit — confirms how current the repo is
git log -1 --format="%H %ad %s" --date=iso

# Commit activity by day — shows the actual work rhythm, including gaps
git log --format="%ad" --date=short | sort | uniq -c | sort -k2

# Commit activity by author, in case work is split across people
git log --format="%an" | sort | uniq -c

# Look for any early commits that reveal initial scaffolding/architecture decisions
git log --reverse --oneline | head -20
```

Show me all output. If `git log` returns very few commits or the history looks
squashed/incomplete (e.g. one giant initial commit with everything already in it),
say so explicitly — this affects how much you can trust commit dates as real history.

### Step 2 — File system timestamps (secondary evidence, use only if git history is thin)

```bash
# Oldest files in the repo by modification time (excluding node_modules, .git)
find . -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.sql" -o -name "*.json" \) \
  -not -path "*/node_modules/*" -not -path "*/.git/*" -not -path "*/.next/*" \
  -printf '%T@ %p\n' 2>/dev/null | sort -n | head -20

# If -printf isn't supported (macOS), use stat instead:
find . -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.sql" \) \
  -not -path "*/node_modules/*" -not -path "*/.git/*" | \
  xargs stat -f "%m %N" 2>/dev/null | sort -n | head -20
```

File timestamps are weaker evidence than git history (they can be altered by
checkouts, clones, or CI) — only lean on this if Step 1 came back thin.

### Step 3 — Package/dependency history

```bash
# Check package.json creation dates and how dependency lists evolved
git log --follow --format="%ad %s" --date=short -- backend/package.json | tail -5
git log --follow --format="%ad %s" --date=short -- frontend/package.json | tail -5
```

### Step 4 — Look for any existing session summaries or documentation with dates

```bash
find . -iname "*session*summary*" -o -iname "*changelog*" -o -iname "*CHANGELOG*" \
  -not -path "*/node_modules/*" 2>/dev/null
```

If any exist, read them and note dates mentioned — these are often more reliable
than commit metadata for understanding the real narrative of what was built when.

### Step 5 — Summarize the timeline

Based on everything above, write a short section:

```markdown
## Project Timeline (evidence-based)

**Earliest evidence found:** [date] — [what it was: first commit / oldest file /
  earliest doc reference]
**Confidence level:** High / Medium / Low — [explain why, e.g. "High — clean git
  history with no squashed commits" or "Low — single large initial commit,
  cannot distinguish actual start date from a bulk import"]

**Rough build phases observed** (only include phases you can actually evidence):
- [Date range] — [what the commits/files from this period suggest was being built]
- [Date range] — [...]

**Gaps or anomalies noticed:** [e.g. large gaps in commit activity, commits with
  generic messages that don't reveal what changed, any sign of squashed history]
```

---

## PART 2 — Ticket status cross-reference

### Step 1 — Read the ticket board

```bash
cat board_expanded.md 2>/dev/null || cat board.md 2>/dev/null || \
  find . -maxdepth 2 -iname "*ticket*" -o -iname "*board*" | grep -v node_modules
```

Show me the full contents.

### Step 2 — For EVERY ticket on the board, verify its real status against the code

Do not trust ticket titles alone — actually check. For each ticket:

- Search for the relevant route/file/table it would require
- If a route exists, actually test it makes sense (read the handler, don't just
  confirm the route is registered — confirm it does what the ticket asks)
- Check for a corresponding test that verifies the ticket's acceptance criteria
- Check git blame / git log on the relevant file(s) to see when it was last
  meaningfully touched, if git history is usable

Recon commands to run (adapt per ticket, this is a starting set):

```bash
# All registered routes
grep -rn 'fastify\.\(get\|post\|put\|patch\|delete\)' backend/src/routes --include="*.ts" | grep -v node_modules

# Schema — to check for tables a ticket might depend on (e.g. organizations)
cat backend/src/db/schema.sql

# Redis usage — for tickets involving CAPTCHA, OTP, sessions, rate limits
grep -rn 'redis\.' backend/src --include="*.ts" | grep -v node_modules | grep -v test

# Test coverage per area
find backend/src/__tests__ frontend/src -iname "*.test.ts*" | grep -v node_modules

# Frontend routes/pages
find frontend/src/app -type f -name "page.tsx" | grep -v node_modules
```

### Step 3 — Assign a status to every ticket using this exact scale

```
✅ Done              — fully implemented AND verified by a passing test that
                        actually covers the ticket's acceptance criteria
⚠️  Partially Done    — some part exists (e.g. route exists but no test, or
                        happy path works but error cases from acceptance
                        criteria are unhandled) — explain exactly what's missing
🔲 Not Started        — no evidence of this in the codebase at all
🚧 Blocked            — cannot proceed without an external dependency or decision
                        (e.g. AWS credentials, a schema decision, another team)
❓ Needs Verification — you found something that MIGHT satisfy this ticket but
                        you're not confident enough to call it Done — explain
                        exactly what you're unsure about
```

Never default to "Done" without having actually read the code and confirmed it
against every acceptance criterion in the ticket, not just the title.

### Step 4 — Produce the final status table

Output a markdown table with these exact columns:

```markdown
| # | Ticket | Status | Evidence | Notes / Gaps |
|---|--------|--------|----------|---------------|
| 1 | [Ticket title] | ✅ Done | backend/src/routes/auth.ts:170, 14 passing tests in auth.test.ts | — |
| 2 | [Ticket title] | ⚠️ Partially Done | Route exists at routes/videos.ts:80 | No test covers the 403 ownership case from acceptance criteria |
| 3 | [Ticket title] | 🔲 Not Started | No matches found for "organization" anywhere in schema | Depends on multi-tenant migration, which hasn't been built yet |
```

The Evidence column must cite an actual file path and line number, or a test file
name and pass/fail count — never a vague claim like "looks implemented."

The Notes/Gaps column should be honest and specific — if something is 80% done,
say exactly what the missing 20% is, don't round up to Done.

---

## PART 3 — Final summary

Write to a single output file: `project_status_report.md`

Structure:
1. The Project Timeline section from Part 1
2. A one-paragraph plain-language summary of where the project stands overall
   right now (not per-ticket — the big picture)
3. The full ticket status table from Part 2
4. A short "Needs Your Input" list — every ticket marked 🚧 Blocked or
   ❓ Needs Verification, pulled out separately so it's easy to scan without
   reading the whole table

After writing the file, show me:
1. The full contents of `project_status_report.md`
2. A quick count: how many tickets are ✅ Done, ⚠️ Partially Done, 🔲 Not Started,
   🚧 Blocked, ❓ Needs Verification

---

## WHAT NOT TO DO

- Do not mark anything ✅ Done without having actually read the relevant code
  and confirmed a passing test covers it
- Do not invent a start date if git history doesn't clearly support one — say
  "Low confidence" and explain why instead
- Do not modify, fix, or create any file — this is audit-only
- Do not skip a ticket because it looks hard to verify — mark it
  ❓ Needs Verification with an explanation instead of skipping it silently
