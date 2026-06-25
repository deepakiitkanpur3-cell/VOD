# VOD Platform — Session Summary
**Date:** 2026-06-25  
**Scope:** Frontend architecture refactor (Next.js App Router), SSR/SSG/ISR patterns, cookie-based auth, client/server component split, bug fixes

---

## Table of Contents
1. [What Changed & Why](#1-what-changed--why)
2. [Architecture Before vs After](#2-architecture-before-vs-after)
3. [Rendering Strategy Per Route](#3-rendering-strategy-per-route)
4. [Server ↔ Client Component Split Pattern](#4-server--client-component-split-pattern)
5. [Cookie Auth Flow](#5-cookie-auth-flow)
6. [File Tree of Changes](#6-file-tree-of-changes)
7. [Bug Fixes](#7-bug-fixes)
8. [Test Changes](#8-test-changes)
9. [What Was Not Changed](#9-what-was-not-changed)

---

## 1. What Changed & Why

### The Problem (Before)
Every page was a `"use client"` component with:
- Auth stored in `localStorage` (`vod_user`, `vod_token`)
- Data fetched inside `useEffect` on the client after the page loads
- No separation between interactive UI and data-fetching logic
- All pages fetched data in the browser — slow first paint, no SEO, no caching

### The Goal (After)
Follow Next.js 15+ App Router best practices:
- **Pages are Server Components** — they fetch data, check auth, and pass results as props
- **Interactive pieces are Client Components** (`_components/XClient.tsx`) — they receive data as props and handle events, state, and hooks
- **Auth via HTTP-only cookies** — no `localStorage`, no XSS risk
- **Correct rendering mode per route** — SSG, SSR, or ISR depending on what the page needs

---

## 2. Architecture Before vs After

```
BEFORE (everything client-side)
────────────────────────────────────────────────────────────
Browser                         Backend API
  │                                  │
  │── page loads ──────────────────> │
  │<── HTML (empty shell) ─────────  │
  │                                  │
  │── useEffect fires ─────────────> │  GET /api/videos
  │<── JSON data ──────────────────  │
  │── render with data               │
  │                                  │
  Auth: localStorage.getItem('vod_user')  ← XSS risk
  Every page: "use client" + useEffect   ← slow, no cache


AFTER (server-first, client only where needed)
────────────────────────────────────────────────────────────
Browser          Next.js Server              Backend API
  │                    │                          │
  │── request ───────> │                          │
  │                    │── cookies() ─────────>   │  (read HttpOnly cookie)
  │                    │── fetch ───────────────> │  GET /api/videos
  │                    │<── JSON ───────────────  │
  │                    │── render HTML with data  │
  │<── Full HTML ─────  │                          │
  │── hydrate           │                          │
  │   (client component │                          │
  │    takes over UI)   │                          │
  │                    │                          │
  Auth: HttpOnly cookie (set by backend, unreadable by JS)
```

---

## 3. Rendering Strategy Per Route

| Route | Strategy | Directive | Why |
|-------|----------|-----------|-----|
| `/login` | **SSG** — Static Site Generation | `export const dynamic = 'force-static'` | No auth needed, content never changes, fastest possible load |
| `/register` | **SSG** | `export const dynamic = 'force-static'` | Same as login |
| `/dashboard` | **SSR** — Server-Side Rendering | `async` server component + `await cookies()` | Auth required, video list must be fresh every request |
| `/dashboard/videos/[id]` | **SSR** | `async` server component + `await params` | Dynamic content per video ID |
| `/team` | **SSR** | `async` server component + `await cookies()` | Auth required, user list must be current |
| `/upload/*` | **SSR** (layout guards) | Auth check in `upload/layout.tsx` | Protects all upload sub-routes with one check |
| `/analytics` | **ISR** — Incremental Static Regeneration | `export const revalidate = 60` | Analytics data can be 60s stale, avoids hitting DB every request |

### SSG vs SSR vs ISR explained

```
SSG (Static Site Generation)
  Build time ──> HTML generated once ──> served from CDN
  Best for: login, register, marketing pages
  
SSR (Server-Side Rendering)
  Every request ──> server runs the component ──> fresh HTML
  Best for: dashboard, team (needs auth + live data)

ISR (Incremental Static Regeneration)
  First request ──> server renders + caches
  Next 60 seconds ──> serve cached version
  After 60s ──> regenerate in background
  Best for: analytics (acceptable to be slightly stale)
```

---

## 4. Server ↔ Client Component Split Pattern

Every route that needs interactivity follows this structure:

```
src/app/<route>/
├── page.tsx                    ← Server Component (NO "use client")
│                                  - reads cookies()
│                                  - fetches data from backend
│                                  - passes data as props ──────────┐
├── _components/                                                    │
│   └── XClient.tsx             ← Client Component ("use client")  │
│                                  - receives props ◄───────────────┘
│                                  - useState, useEffect, useRouter
│                                  - handles all user interaction
├── loading.tsx                 ← Server Component (Suspense skeleton)
└── error.tsx                   ← Client Component ("use client", error boundary)
```

### Example — Dashboard

```
dashboard/page.tsx (SERVER)
  │
  ├── await cookies()           → reads 'vod_token' HttpOnly cookie
  ├── if (!token) redirect('/login')
  ├── await api.getVideos(token)
  │
  └── returns JSX:
        <StatCards videos={videos} />        ← Server component, pure display
        <h2>Video Library</h2>
        <VideoGrid                           ← Client component
          videos={videos}
          errorMessage={fetchError}
        />
```

```
dashboard/_components/VideoGrid.tsx (CLIENT "use client")
  │
  ├── receives: { videos, errorMessage }
  ├── useState for search input + tab filter
  └── renders filtered video cards with links
```

---

## 5. Cookie Auth Flow

```
LOGIN FLOW
──────────────────────────────────────────────────────────

  Browser (LoginClient)          Backend
       │                            │
       │── POST /api/auth/login ──> │
       │   { email, password }      │
       │   credentials:'include'    │
       │                            │── verify password (bcrypt)
       │                            │── generate JWT
       │<── 200 OK ────────────────  │
       │    Set-Cookie: vod_token=<JWT>;
       │                HttpOnly; SameSite=Strict
       │
       │── router.push('/dashboard')
       │
       ▼
  Dashboard (Server Component)
       │── await cookies()
       │── cookieStore.get('vod_token')   ← browser sends cookie automatically
       │── api.getVideos(token)
       └── renders full page with data


PROTECTED ROUTE CHECK (SSR pages)
──────────────────────────────────────────────────────────

  const cookieStore = await cookies();        // next/headers
  const token = cookieStore.get('vod_token');
  if (!token) redirect('/login');             // server-side redirect


UPLOAD ROUTE GUARD (layout-level auth)
──────────────────────────────────────────────────────────

  upload/layout.tsx checks cookie ONCE
       │
       ├── /upload/details  ─┐
       ├── /upload/file     ─┼── all protected by the layout
       └── (future routes)  ─┘
  No need to check auth in each upload page separately


LOGOUT FLOW
──────────────────────────────────────────────────────────

  Browser (Sidebar)              Backend
       │── POST /api/auth/logout ──> │
       │                             │── Set-Cookie: vod_token=; Max-Age=0
       │<── 200 OK ─────────────────  │   (clears the cookie)
       │── router.push('/login')
```

---

## 6. File Tree of Changes

```
frontend/src/
│
├── lib/
│   └── api.ts                          MODIFIED
│       • Added optional token param to getVideos, getVideo,
│         getWatchTimeAnalytics, getUsers (for server-side calls)
│       • Added serverHeaders(token) helper
│       • Removed localStorage.removeItem from logout()
│       • Fixed cookie name: access_token → vod_token
│
├── components/
│   ├── Sidebar.tsx                     MODIFIED
│   │   • Removed localStorage.getItem for user display
│   │   • Now calls api.me() in useEffect instead
│   └── __tests__/
│       └── Sidebar.test.tsx            MODIFIED
│           • Added api.me mock
│
└── app/
    │
    ├── login/
    │   ├── page.tsx                    MODIFIED → thin SSG wrapper
    │   ├── loading.tsx                 CREATED
    │   ├── error.tsx                   CREATED
    │   ├── _components/
    │   │   └── LoginClient.tsx         CREATED
    │   │       • All form logic, CAPTCHA, lockout
    │   │       • CAPTCHA hydration fix (useEffect deferred init)
    │   │       • Removed localStorage.setItem after login
    │   └── __tests__/
    │       └── page.test.tsx           MODIFIED
    │           • Added solveCaptcha() helper
    │           • Fixed lockout + loading tests to solve CAPTCHA
    │
    ├── register/
    │   ├── page.tsx                    MODIFIED → thin SSG wrapper
    │   ├── loading.tsx                 CREATED
    │   ├── error.tsx                   CREATED
    │   ├── _components/
    │   │   └── RegisterClient.tsx      CREATED
    │   │       • 3-step wizard logic
    │   │       • CAPTCHA hydration fix
    │   │       • Removed localStorage.setItem after register
    │   │       • Fixed redirect: /dashboard → /login after signup
    │   └── __tests__/
    │       └── page.test.tsx           MODIFIED
    │           • Updated redirect assertion to /login
    │
    ├── dashboard/
    │   ├── page.tsx                    MODIFIED → SSR server component
    │   │   • await cookies() for auth
    │   │   • await api.getVideos(token)
    │   │   • Passes data to StatCards + VideoGrid
    │   ├── loading.tsx                 CREATED
    │   ├── error.tsx                   CREATED
    │   ├── _components/
    │   │   ├── StatCards.tsx           CREATED (Server Component)
    │   │   │   • Total Videos, Ready count, Storage Used
    │   │   └── VideoGrid.tsx           CREATED (Client Component)
    │   │       • Search input, tab filter
    │   │       • Renders VideoCard per video
    │   ├── videos/[id]/
    │   │   ├── page.tsx                MODIFIED → SSR, await params
    │   │   ├── loading.tsx             CREATED
    │   │   └── error.tsx               CREATED
    │   └── __tests__/
    │       └── page.test.tsx           MODIFIED
    │           • jest.mock('next/headers') with cookies mock
    │           • await DashboardPage() pattern for async server component
    │           • Removed localStorage spy
    │           • Fixed redirect test (rejects.toThrow)
    │           • Fixed vod_token cookie name
    │
    ├── analytics/
    │   ├── page.tsx                    MODIFIED → ISR (revalidate=60)
    │   ├── loading.tsx                 CREATED
    │   ├── error.tsx                   CREATED
    │   └── _components/
    │       └── AnalyticsClient.tsx     CREATED (Client Component)
    │           • Receives initialData from ISR page
    │           • VideoWeeklyChart, TopVideoRow, MostWatchedCard
    │
    ├── team/
    │   ├── page.tsx                    MODIFIED → SSR server component
    │   ├── loading.tsx                 CREATED
    │   ├── error.tsx                   CREATED
    │   ├── _components/
    │   │   └── TeamClient.tsx          CREATED (Client Component)
    │   │       • Add Member modal
    │   │       • useState(initialUsers) for live append
    │   └── __tests__/
    │       └── page.test.tsx           MODIFIED
    │           • jest.mock('next/headers')
    │           • await TeamPage() pattern
    │           • Removed localStorage spy
    │           • Fixed vod_token cookie name
    │
    └── upload/
        ├── layout.tsx                  MODIFIED
        │   • Auth guard via cookies() — covers ALL upload routes
        ├── details/
        │   ├── page.tsx                MODIFIED → thin server wrapper
        │   ├── loading.tsx             CREATED
        │   ├── error.tsx               CREATED
        │   └── _components/
        │       └── UploadDetailsClient.tsx  CREATED
        │           • Video metadata form (step 1)
        │           • sessionStorage for wizard state (not auth)
        └── file/
            ├── page.tsx                MODIFIED → thin server wrapper
            ├── loading.tsx             CREATED
            ├── error.tsx               CREATED
            └── _components/
                └── UploadFileClient.tsx     CREATED
                    • Drag-and-drop file picker
                    • File type + size validation
                    • XHR upload with progress bar
                    • Stage machine: idle→selected→uploading→done→error
```

---

## 7. Bug Fixes

### Bug 1 — Cookie name mismatch (login redirected back to /login)
```
Backend sets:   Set-Cookie: vod_token=<JWT>
Frontend read:  cookieStore.get('access_token')  ← WRONG, always undefined
Result:         Every SSR page thought user was unauthenticated → redirect loop

Fix:            cookieStore.get('vod_token')  ← matches backend
Files:          dashboard/page.tsx, team/page.tsx, analytics/page.tsx,
                upload/layout.tsx, dashboard/videos/[id]/page.tsx,
                lib/api.ts (serverHeaders helper)
```

### Bug 2 — Hydration mismatch on CAPTCHA (Math.random)
```
Problem:  generateChallenge() uses Math.random()
          Called during SSG render on server → e.g. "3 + 5 = ?"
          Called again on client hydration  → e.g. "7 × 2 = ?"
          React detects mismatch → hydration error in console

Fix:      Initialize challenge state to stable { question:'', answer:0 }
          Generate real challenge in useEffect (client-only, after hydration)
          Show '···' placeholder for the single frame before useEffect fires

Files:    login/_components/LoginClient.tsx
          register/_components/RegisterClient.tsx
```

### Bug 3 — Registration auto-logged user into dashboard
```
Problem:  After api.register() succeeded, code did:
          router.push('/dashboard')
          Backend also set a vod_token cookie on register

Expected: User should land on /login to enter credentials manually

Fix:      router.push('/login')  after successful registration

File:     register/_components/RegisterClient.tsx
```

---

## 8. Test Changes

### Strategy for testing async Server Components
Server components are async functions. RTL's `render()` doesn't support async components directly. Pattern used:

```typescript
// OLD (doesn't work for async server components)
render(<DashboardPage />);

// NEW — await the async function to get JSX, then render
async function renderPage() {
  const jsx = await DashboardPage();
  return render(jsx as React.ReactElement);
}
```

### Mocking next/headers
```typescript
jest.mock("next/headers", () => ({
  cookies: jest.fn(),
}));

beforeEach(() => {
  (cookies as jest.Mock).mockResolvedValue({
    get: (name: string) =>
      name === "vod_token" ? { name: "vod_token", value: "fake-token" } : undefined,
  });
});
```

### Mocking server-side redirect
```typescript
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  redirect: (url: string) => { throw new Error(url); },  // mimics Next.js internal throw
}));

// Test that redirect fires:
it("redirects when no token", async () => {
  (cookies as jest.Mock).mockResolvedValue({ get: () => undefined });
  await expect(DashboardPage()).rejects.toThrow("/login");
});
```

### CAPTCHA solver helper (login tests)
```typescript
// Reads the rendered equation from the DOM and types the correct answer.
// captchaValue persists across failed login attempts (no auto-refresh),
// so calling once before the loop is sufficient.
async function solveCaptcha(user) {
  const el = document.querySelector(".tracking-widest");
  const text = el?.textContent?.trim() ?? "";
  const m = text.match(/^(\d+)\s*([+\-×])\s*(\d+)/);
  const [, a, op, b] = m;
  const ans = op === "+" ? +a + +b : op === "-" ? +a - +b : +a * +b;
  await user.clear(screen.getByLabelText(/verification/i));
  await user.type(screen.getByLabelText(/verification/i), String(ans));
}
```

### Test results
```
Test Suites: 9 passed, 9 total
Tests:       72 passed, 72 total
```

---

## 9. What Was Not Changed

| Item | Status | Reason |
|------|--------|--------|
| Backend API routes | Unchanged | Out of scope for this session |
| Database schema | Unchanged | No new tables needed |
| Sidebar.tsx layout | Mostly unchanged | Only removed localStorage usage |
| `sessionStorage` in upload wizard | Kept intentionally | This is wizard flow state, not auth — acceptable |
| E2E / Playwright tests | Not created | Deferred (noted in security audit backlog) |
| Refresh token / token rotation | Not implemented | Deferred from previous security audit |

---

## Summary

| Category | Count |
|----------|-------|
| Files created | 22 |
| Files modified | 15 |
| Bugs fixed | 3 |
| Tests updated | 5 suites |
| Tests passing | 72 / 72 |
