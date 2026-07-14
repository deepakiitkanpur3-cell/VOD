# House Rules — Read Before Any Code Change

You are working in an established codebase with specific architectural decisions already
made. These are not suggestions — they are constraints. If a task seems to require
violating one of these, stop and ask rather than defaulting to the generic/tutorial-level
pattern.

## Frontend (Next.js 14 App Router)

- **No `use client` on any `page.tsx` or `layout.tsx`.** These are server components by
  default and stay that way. `use client` is only permitted on genuinely interactive leaf
  components (forms, buttons with local state, anything needing browser APIs) — and even
  then, push it as far down the tree as possible rather than marking a whole page.
- **Data fetching happens in async server components**, then gets passed down as props to
  client components. Do not fetch inside `useEffect` + `useState` unless there is a
  concrete reason server-side fetching won't work (explain the reason if you do this).
- **Auth is exclusively via httpOnly cookies**, read using `cookies()` from `next/headers`.
  Never store a token in `localStorage`, `sessionStorage`, React context, or any
  client-readable location. If a feature seems to need client-side access to auth state,
  that's a signal to redesign the feature, not to relax this rule.
- **Auth guards live in `middleware.ts`**, not scattered per-page checks.
- **Routing uses `next/navigation`** (`useRouter`, `redirect`, `Link`) — never
  `window.location` for internal navigation.
- **CSS keyframes over JavaScript animations** wherever an animation is needed.

## Backend (Fastify + TypeScript + PostgreSQL + Redis)

- **Every route touching tenant-scoped data (`users`, `videos`, related tables) must
  filter by `org_id`**, matching the current session's org from the JWT — not just by
  resource ID. This is non-negotiable; treat it as the default assumption for any new
  route, not something to add later.
- **Cross-org or not-mine access attempts return 404, not 403** — do not confirm resource
  existence to an unauthorized caller. Apply this consistently across new routes; check
  existing sibling routes for the pattern before inventing a new one.
- **Row-Level Security is the backstop, not the only check** — application-layer
  `WHERE org_id = $1` filtering is still required even where RLS is enabled.
- **Input validation on every route** accepting body/params/query, rejecting malformed
  input before it reaches a DB query.
- **Schema changes go through the migration runner**, never direct edits to a
  already-applied schema file. If no migration runner exists in scope yet, ask before
  hand-editing `schema.sql`.
- **Never swallow an error silently.** A caught error either gets logged with context and
  rethrown/surfaced, or there's an explicit, stated reason it's safe to ignore.

## General — across both frontend and backend

- **Do not add a new npm/pip package for something already solvable with an existing
  dependency or the standard library.** If you think a new package is genuinely justified,
  say so explicitly and name the alternative you considered, rather than installing it
  silently.
- **No `any` in TypeScript** unless there's a specific, stated reason (e.g. genuinely
  untyped third-party data) — infer or define a proper type instead.
- **Write the minimum code that correctly solves the stated problem.** Don't scaffold
  speculative extensibility, unused config options, or generic abstractions for a single
  current use case.
- **When scaffolding something new that resembles an existing pattern in this codebase
  (a new route, a new page, a new form), find and follow the closest existing example
  first** rather than generating a clean-room implementation that happens to diverge from
  established conventions.
- **If you're not sure whether a rule above applies to the current task, say so and ask —
  do not silently pick the more generic/tutorial-style default.**
