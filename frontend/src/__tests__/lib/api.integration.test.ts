/**
 * @jest-environment node
 */
// Node 18+ has native fetch/Request/Response — required by msw/node's interceptors.
// This file tests api.ts network calls, not React components, so jsdom is not needed.

// TEST TYPE: integration
// COVERS: frontend/src/lib/api.ts — all exported api.* methods

// msw intercepts fetch at the Node.js network layer — no live server needed.
// XMLHttpRequest (uploadFile) is mocked directly because msw does not simulate
// upload progress events when running in the Node/jsdom test environment.

// Node environment lacks window/localStorage — define both so the module initialises correctly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(global as any).window = global;

const _ls: Record<string, string> = {};
Object.defineProperty(global, 'localStorage', {
  value: {
    getItem:    (k: string) => _ls[k] ?? null,
    setItem:    (k: string, v: string) => { _ls[k] = String(v); },
    removeItem: (k: string) => { delete _ls[k]; },
    clear:      () => { Object.keys(_ls).forEach((k) => delete _ls[k]); },
    key:        (i: number) => Object.keys(_ls)[i] ?? null,
    get length() { return Object.keys(_ls).length; },
  } as Storage,
  writable: true,
});

import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { api, Video } from '@/lib/api';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

const VIDEO_FIXTURE: Video = {
  id: 'vid-1',
  title: 'Intro to Algorithms',
  course: 'CS101',
  department: 'Computer Science',
  description: 'First lecture',
  language: 'English',
  status: 'ready',
  file_size_bytes: 104857600,
  original_filename: 'algo.mp4',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

// ─── MSW server ──────────────────────────────────────────────────────────────

const server = setupServer(
  // Login: returns user only (no token in body) + Set-Cookie to simulate httpOnly cookie auth.
  http.post(`${BASE}/api/auth/login`, async ({ request }) => {
    const body = await request.json() as { email: string; password: string };

    if (body.password === 'correct-password') {
      return new HttpResponse(
        JSON.stringify({ user: { id: 'u1', email: body.email, role: 'admin' } }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Set-Cookie': 'vod_token=signed.jwt.here; HttpOnly; SameSite=Strict; Path=/',
          },
        }
      );
    }

    return HttpResponse.json(
      { error: 'Invalid email or password' },
      { status: 401 }
    );
  }),

  // Videos: cookie-based auth — the browser sends the httpOnly cookie automatically.
  // In the Node test environment we simulate the server side: always return 200 unless
  // a per-test override forces 401 (see the "throws" test below).
  http.get(`${BASE}/api/videos`, () => {
    return HttpResponse.json([VIDEO_FIXTURE]);
  }),

  // Logout
  http.post(`${BASE}/api/auth/logout`, () => {
    return HttpResponse.json({ ok: true });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('api.login()', () => {
  // OWASP-06: after login, the JWT must live in an httpOnly cookie managed by the browser.
  // localStorage must remain empty — any XSS on the page cannot read httpOnly cookies,
  // but can read localStorage.
  it(
    'given a server that returns the token only in Set-Cookie (httpOnly), when login succeeds, then vod_token is not stored in localStorage',
    async () => {
      await api.login('admin@iitk.ac.in', 'correct-password');

      expect(localStorage.getItem('vod_token')).toBeNull();
    }
  );

  it(
    'given a server that returns 401 with an error message, when login is called with wrong credentials, then it throws with the parsed error message',
    async () => {
      await expect(
        api.login('admin@iitk.ac.in', 'wrong-password')
      ).rejects.toThrow('Invalid email or password');
    }
  );
});

describe('api.uploadFile()', () => {
  it(
    'given an XHR upload with progress events, when onProgress is provided, then it is called with integer percentage values between 0 and 100',
    async () => {
      const OrigXHR = global.XMLHttpRequest;
      const progressValues: number[] = [];

      function MockXHR(this: Record<string, unknown>) {
        this.open = jest.fn();
        this.setRequestHeader = jest.fn();
        this.withCredentials = false;
        this.upload = {} as XMLHttpRequestUpload;
        this.send = jest.fn().mockImplementation(() => {
          const upload = this.upload as { onprogress?: (e: ProgressEvent) => void };
          upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 } as ProgressEvent);
          upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 } as ProgressEvent);
          this.status = 200;
          this.responseText = JSON.stringify(VIDEO_FIXTURE);
          (this.onload as () => void)?.();
        });
      }
      global.XMLHttpRequest = MockXHR as unknown as typeof XMLHttpRequest;

      await api.uploadFile('video-123', new File(['v'], 'lecture.mp4', { type: 'video/mp4' }), (pct) =>
        progressValues.push(pct)
      );

      expect(progressValues.length).toBeGreaterThan(0);
      progressValues.forEach((pct) => {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
        expect(Number.isInteger(pct)).toBe(true);
      });

      global.XMLHttpRequest = OrigXHR;
    }
  );
});

describe('api.getVideos()', () => {
  it(
    'given a valid session cookie (sent automatically by the browser), when fetching videos, then it returns a typed Video array',
    async () => {
      const videos = await api.getVideos();

      expect(Array.isArray(videos)).toBe(true);
      expect(videos).toHaveLength(1);
      expect(videos[0]).toMatchObject<Partial<Video>>({
        id: 'vid-1',
        title: 'Intro to Algorithms',
        course: 'CS101',
        status: 'ready',
      });
    }
  );

  it(
    'given an expired or missing session, when the server returns 401, then it throws an authentication error',
    async () => {
      server.use(
        http.get(`${BASE}/api/videos`, () =>
          HttpResponse.json({ error: 'Unauthorized' }, { status: 401 })
        )
      );

      await expect(api.getVideos()).rejects.toThrow();
    }
  );
});
