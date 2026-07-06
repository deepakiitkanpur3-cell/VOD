# Production Readiness Review — VOD Platform (IIT Kanpur LMS)

**Date:** 2026-07-06
**Reviewer stance:** Principal Engineer / CTO-level sign-off review.
**Scope:** Everything *above* `FULL_AUDIT_2026-07-03.md` (which already covers OWASP Top 10,
per-route data flow, dependency CVEs, and the org-model/tenant-isolation migration in full).
This review does not re-litigate that document's findings except where a fresh check changed
or confirmed them — those are marked "reconfirmed" below. New ground: infra/deploy readiness,
testing depth beyond correctness, logging hygiene, legal/DPDP exposure, and operational
readiness (alerting, bus factor, rollback).
**Method:** every claim below was checked directly against the current repo (grep/read/`npm
audit`), not inferred from the prior audit or from memory of Friday's session.

---

## Area A — Infra & Deploy Readiness

**No deployment documentation, CI/CD, or Dockerfile anywhere in the repo.** Confirmed via a
full-tree search excluding `node_modules` — zero Dockerfiles, zero `.github/workflows` for
this project. `frontend/README.md` is untouched `create-next-app` boilerplate. Deploy
knowledge, if it exists, lives only in a person's head.

**No graceful shutdown.** `backend/src/server.ts`'s `start()` only calls `app.listen()` and
registers an hourly `setInterval` (unref'd) for the orphan-upload sweep. Zero matches for
`SIGTERM`/`SIGINT`/`process.on` anywhere in `backend/src`. A deploy or restart hard-kills
in-flight requests; the `pg.Pool` and `ioredis` connections are never explicitly closed.

**No Redis error handler.** `backend/src/lib/redis.ts` is a two-line file
(`new Redis(process.env.REDIS_URL!)`) with no `.on('error', ...)` listener. A Redis outage
becomes an unhandled-rejection 500 storm across every auth/upload route, and there's no
listener to even log the disconnect when it happens.

**CORS is correctly scoped, with one operational footgun.** `backend/src/app.ts:22-29`
registers `@fastify/cors` with a single explicit origin (`config.frontendUrl`) and
`credentials: true` — not a wildcard-with-credentials misconfiguration. However
`config.frontendUrl` (`backend/src/config.ts:16`) silently defaults to `http://localhost:3000`
if `FRONTEND_URL` is unset, so a missing env var in prod fails *closed but silent* (CORS
rejects the real frontend with no obvious error) rather than failing loud at boot.

**Helmet is registered with defaults** (`backend/src/app.ts:19`, no options) — appropriate for
a JSON API. The one deliberate override is scoped correctly: `routes/videos.ts:297` sets
`Cross-Origin-Resource-Policy: cross-origin` only on the streaming response, so a `<video>`
element on the frontend origin can load it — this is a narrow, commented, intentional
exception, not a blanket CORP bypass.

**Migration-runner concurrency — reconfirmed safe.** Read `node-pg-migrate`'s
`dist/legacy/runner.js` directly: it calls `pg_try_advisory_lock` before running and
`pg_advisory_unlock` after, gated on `!options.noLock`. The `migrate:up` script
(`node-pg-migrate up --envPath .env`) never passes `--no-lock`, so two concurrent migration
runs cannot race. This closes the open question from Friday — no gap here.

---

## Area B — Testing Depth

**10 of 11 backend `*.test.ts` files mock `db/client`** (the 11th, `config.test.ts`, tests
config parsing and has no DB dependency to mock). There is no test in the suite that talks to
a real Postgres connection. 105 backend / 91 frontend tests pass, but the suite is entirely
retrospective — regression guards for already-fixed bugs — not exploratory.

**Zero tests exercise the actual failure paths that matter most in production:**
- No Postgres-down / connection-refused / pool-exhaustion test.
- No Redis-down / connection-refused test.
- No expired-access-JWT → 401 test.

The `mockRejectedValue` / "expired" hits that do exist are disk-full/ENOENT filesystem errors
(`upload.test.ts`, `upload-sweep.test.ts`) and Redis-*key*-expiry for chunked-upload sessions
(`chunked-upload.test.ts`) or refresh-token replay (`auth.test.ts`) — none of them simulate the
underlying connection itself failing.

---

## Area C — Logging Hygiene

**Clean of secrets.** Grepped every `log.*()` call site in `backend/src` (excluding tests):
only `event` names, `email`, `userId`, `ip`, `userAgent`, and generic `err` objects are ever
logged. No password, JWT, or refresh-token value is passed to a logger anywhere.

**Default framework logging doesn't leak bodies** — `app.ts:16` uses `logger: true` (stock
Pino via Fastify) with no custom serializers or `redact` config. Fastify's default request
logging only serializes method/url/statusCode/responseTime, not the body, so the `password`
field on `POST /login` is never captured by the framework itself.

**However — see the stream-token finding in Area D.** The one meaningful logging exposure in
this codebase isn't a body-logging bug, it's that a bearer credential ends up *in the URL*,
which the default serializer logs as a matter of course.

---

## Area D — Legal / DPDP & Content Protection

**Finding (new, more concrete than Friday's placeholder): the video stream token leaks into
the backend's own logs on every request.** `routes/videos.ts`'s `streamRoutes` accepts the
*same* general-purpose 15-minute access JWT as a `?token=` query param when no cookie is
present (needed because cross-origin `<video>` sub-resource requests don't carry
`SameSite=Strict` cookies). Fastify's default Pino request serializer logs the full `req.url`,
query string included — so this full-privilege bearer token is written to the backend's log
stream on every range request a video player makes (i.e., repeatedly per playback, not once).
This is worse than the "browser history / Referer" exposure already known from the prior
audit: it's active, guaranteed self-logging of a reusable API credential, not just a
theoretical leak vector. A scoped, stream-only, single-purpose token (rather than reusing the
full access JWT) would contain the blast radius if logs are ever exfiltrated.

**"Who uploaded what, when" is answerable today, but not durably.** `videos.uploaded_by` +
`created_at` answer this only while both the video row and the uploader's user row still
exist. `videos.uploaded_by` is declared `REFERENCES users(id) ON DELETE SET NULL`
(`migrations/000000_initial_schema.sql`), so the attribution silently disappears if the user
row is ever deleted. Currently unreachable in practice — there is no account-deletion endpoint
at all (see below) — but it's a real gap for any future admin tooling, and it's exactly the
gap the (paused) `audit_log` design work exists to close.

**DPDP Act 2023 gaps, confirmed against the actual schema:**
- `users` carries `email`, `username`, `org_name`, `phone`, `logo_url`
  (`migrations/000000` + `000001`) — personal data, no retention policy anywhere in the
  migrations.
- Auth logs additionally capture `ip` and `user-agent` per login/refresh/logout event
  (`routes/auth.ts`) — also unbounded retention.
- **`video_views` has no `user_id` column at all** (`migrations/000002_add_video_views.sql`) —
  confirmed as a genuine data-minimization positive, not an oversight to fix.
- **No account deletion or data-export endpoint exists anywhere.** `routes/users.ts` only
  registers `GET /` and `POST /` — no `DELETE`, no export route, in the whole file.

---

## Area E — Operational Readiness

**No observability tooling of any kind.** Grepped both `package.json` files — zero hits for
Sentry, Datadog, Prometheus, New Relic, or OpenTelemetry. Combined with Area A's "no
graceful shutdown" and "no Redis error handler," failures are effectively invisible until a
user reports them.

**No rollback tooling**, which is really a restatement of Area A: no CI/CD means there is
nothing to roll back *to* — a bad deploy is fixed by manually re-deploying a known-good
commit, if someone remembers which one that was.

**Bus factor** is a two-person-team, one-currently-on-leave situation as stated by you — not
something verifiable in code, but worth stating plainly in the sign-off: combined with zero
deploy docs (Area A), the operational knowledge for this system currently lives in one
person's head.

---

## Area F — Scale Sanity Check

Mostly a reconfirmation pass; nothing regressed post-org-model migration.

- **`org_id` scoping is intact everywhere** — reverified `videos.ts`, `analytics.ts`, and the
  stream route directly; every list/read/write query filters by `org_id` from the session,
  matching `FULL_AUDIT_2026-07-03.md`'s findings.
- **`GET /api/videos` still has no pagination** (`routes/videos.ts:23`, `SELECT * ... ORDER BY
  created_at DESC` with no `LIMIT`) — same finding as the prior audit, just now scoped per-org
  so the blast radius per query is smaller, not eliminated.
- **Postgres pool defaults (size 10, no per-query timeout)** — unchanged from the prior audit,
  still true today.
- `video_views_video_id_idx` / `video_views_viewed_at_idx` exist (`migrations/000002`) and are
  the right shape for the current query patterns.

---

## Summary for sign-off

| Area | Verdict |
|---|---|
| A — Infra/Deploy | **Not production-ready.** No CI/CD, no Dockerfile, no graceful shutdown, no Redis error handling. CORS/helmet/migration-locking are all actually fine. |
| B — Testing depth | **Gap.** Suite is comprehensive for correctness, has zero coverage for infra failure modes (DB down, Redis down, token expiry). |
| C — Logging hygiene | **Clean**, no secrets logged directly — but see D for the token-in-URL issue. |
| D — Legal/DPDP | **Not ready.** Stream token leaks into logs on every playback request; no account deletion/export endpoint; unbounded PII retention. |
| E — Operational readiness | **Not production-ready.** Zero observability, zero rollback tooling, single-person bus factor. |
| F — Scale | **Acceptable for current load**, with known, already-tracked debt (no pagination, default pool sizing) that scales with usage, not urgent yet. |

**Recommendation:** this system is functionally correct and reasonably secure at the
application layer (per the 2026-07-03 audit), but is not operationally production-ready as-is.
The highest-leverage fixes, roughly in order: (1) stop reusing the full access JWT as the
stream query token — mint a short-lived, stream-scoped token instead; (2) add a Redis error
handler and graceful shutdown before the next deploy, both are small changes with
disproportionate blast-radius reduction; (3) stand up even minimal CI (lint + test on PR) and
one alerting channel before treating this as unattended-production-grade; (4) the
account-deletion/export gap and the `audit_log` work are the right next items for DPDP
compliance, in that order.
