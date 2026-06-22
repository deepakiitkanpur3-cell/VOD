/**
 * @jest-environment node
 */
// Node 18+ has native fetch/Request/Response — required by msw/node's interceptors.
// This file tests api.ts network calls, not React components, so jsdom is not needed.

// TEST TYPE: integration
// COVERS: frontend/src/lib/api.ts — all exported api.* methods
// MUST FAIL BEFORE FIX:
//   login() localStorage test  → yes  — api.ts:46 stores 'undefined' when token not in body
//   login() 401 throws         → no   — handleResponse already throws on !res.ok
//   uploadFile() onProgress    → no   — progress callback already fires correctly
//   getVideos() 200            → no   — returns typed array correctly
//   getVideos() no token       → no   — throws on 401 correctly
//
// msw intercepts fetch at the Node.js network layer — no live server needed.
// XMLHttpRequest (uploadFile) is mocked directly because msw does not simulate
// upload progress events when running in the Node/jsdom test environment.

// Node environment lacks window/localStorage — api.ts guards on typeof window and uses localStorage.
// Define both so the module initialises correctly without importing jsdom.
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
  // Login: returns user only (no token in body) + Set-Cookie to simulate post-fix behaviour.
  // The current api.ts still tries to store data.token → stores 'undefined' in localStorage.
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

  // Videos: returns array when Authorization is present; 401 when missing.
  http.get(`${BASE}/api/videos`, ({ request }) => {
    if (!request.headers.get('Authorization')) {
      return HttpResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return HttpResponse.json([VIDEO_FIXTURE]);
  })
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
      // Arrange — MSW handler returns { user } with Set-Cookie, no "token" field in body

      // Act
      await api.login('admin@iitk.ac.in', 'correct-password');

      // Assert
      // FAILS: api.ts line 46 does localStorage.setItem('vod_token', data.token)
      // data.token is undefined (not in the response body) → localStorage stores the string 'undefined'
      expect(localStorage.getItem('vod_token')).toBeNull();
    }
  );

  it(
    'given a server that returns 401 with an error message, when login is called with wrong credentials, then it throws with the parsed error message',
    async () => {
      // Arrange — MSW handler returns 401 for any password != 'correct-password'

      // Act + Assert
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
      // Arrange — mock XMLHttpRequest to simulate upload progress synchronously
      const OrigXHR = global.XMLHttpRequest;
      const progressValues: number[] = [];

      function MockXHR(this: Record<string, unknown>) {
        this.open = jest.fn();
        this.setRequestHeader = jest.fn();
        this.upload = {} as XMLHttpRequestUpload;
        this.send = jest.fn().mockImplementation(() => {
          const upload = this.upload as { onprogress?: (e: ProgressEvent) => void };
          // Fire two progress events then resolve
          upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 } as ProgressEvent);
          upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 } as ProgressEvent);
          this.status = 200;
          this.responseText = JSON.stringify(VIDEO_FIXTURE);
          (this.onload as () => void)?.();
        });
      }
      global.XMLHttpRequest = MockXHR as unknown as typeof XMLHttpRequest;
      localStorage.setItem('vod_token', 'fake-token');

      // Act
      await api.uploadFile('video-123', new File(['v'], 'lecture.mp4', { type: 'video/mp4' }), (pct) =>
        progressValues.push(pct)
      );

      // Assert
      expect(progressValues.length).toBeGreaterThan(0);
      progressValues.forEach((pct) => {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
        expect(Number.isInteger(pct)).toBe(true);
      });

      // Cleanup
      global.XMLHttpRequest = OrigXHR;
    }
  );
});

describe('api.getVideos()', () => {
  it(
    'given a valid token in localStorage, when fetching videos, then it returns a typed Video array',
    async () => {
      // Arrange
      localStorage.setItem('vod_token', 'valid-token');

      // Act
      const videos = await api.getVideos();

      // Assert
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
    'given no token in localStorage, when fetching videos, then it throws an authentication error',
    async () => {
      // Arrange — localStorage is already clear (afterEach clears it)

      // Act + Assert
      await expect(api.getVideos()).rejects.toThrow();
    }
  );
});
