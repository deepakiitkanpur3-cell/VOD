import { NextRequest, NextResponse } from 'next/server';

// Centralized auth guard (per CLAUDE.md: "Auth guards live in middleware.ts,
// not scattered per-page checks" — this project is on Next.js 16, which
// renamed the middleware.ts/middleware() file convention to proxy.ts/proxy();
// see https://nextjs.org/docs/messages/middleware-to-proxy). This only checks
// cookie *presence*, the same guarantee every page.tsx already relied on —
// not signature/expiry. An invalid/expired-but-present token is still caught
// where it always was: the backend returns 401 on the first API call, and
// each layout/page redirects on that.
export function proxy(request: NextRequest) {
  const token = request.cookies.get('vod_token');
  if (!token) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  return NextResponse.next();
}

// matcher must be a statically-analyzable literal (Next.js parses this via
// AST at build time, not by executing the module) — a computed array (e.g.
// derived via .map() over a shared prefix list) is silently ignored and the
// proxy then runs on every route instead, including /login itself.
export const config = {
  matcher: ['/dashboard/:path*', '/analytics/:path*', '/team/:path*', '/upload/:path*'],
};
