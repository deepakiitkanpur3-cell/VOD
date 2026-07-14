import { buildApp } from '../app';
import { parseRange } from './videos';
import { db } from '../db/client';
import { redis } from '../lib/redis';
import bcrypt from 'bcryptjs';
import { writeFileSync, unlinkSync, mkdtempSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('../lib/redis', () => ({
  redis: {
    set:  jest.fn().mockResolvedValue('OK'),
    get:  jest.fn().mockResolvedValue(null),
    del:  jest.fn().mockResolvedValue(1),
    keys: jest.fn().mockResolvedValue([]),
  },
}));

const mockRedisSet = redis.set as jest.Mock;

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: {
    compare: jest.fn(),
    hashSync: jest.fn().mockReturnValue('$2b$12$abcdefghijklmnopqrstuuEJUYwBxQ.K1IIgTd/h44P/Fj6U7jxe'),
  },
}));

const mockQuery = db.query as jest.Mock;

// Suppress unused import warning — bcrypt mock must be imported to be hoisted
void (bcrypt as unknown);

const ORG_ID = 'org-1';
const OTHER_ORG_ID = 'org-2';

const VIDEO_STUB = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  title: 'Intro to Algorithms',
  description: 'First lecture',
  status: 'pending',
  file_path: null,
  file_size_bytes: null,
  original_filename: null,
  uploaded_by: 'user-1',
  org_id: ORG_ID,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_UUID = '00000000-0000-0000-0000-000000000000';

describe('/api/videos routes', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;
  let orgMediaToken: string;
  let videoMediaToken: string;
  let otherOrgMediaToken: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    // Sign directly — avoids login round-trip and is independent of OWASP-06 cookie fix
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: ORG_ID });

    // Media tokens as the /media-token route mints them: org-scoped (thumbnail
    // grids) and video-scoped (the player). Signed here rather than fetched so the
    // stream/thumbnail tests don't depend on the mint route also being correct.
    orgMediaToken   = app.jwt.sign({ sub: 'user-1', org_id: ORG_ID, purpose: 'media' });
    videoMediaToken = app.jwt.sign({ sub: 'user-1', org_id: ORG_ID, purpose: 'media', video_id: VALID_UUID });
    // Pinned to the *same* video but issued to another org — so the only thing that
    // can stop it is the org filter, not the video_id pin.
    otherOrgMediaToken = app.jwt.sign({
      sub: 'user-2', org_id: OTHER_ORG_ID, purpose: 'media', video_id: VALID_UUID,
    });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  // ─── GET /api/videos ────────────────────────────────────────────────────

  it('returns 401 without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/videos' });
    expect(res.statusCode).toBe(401);
  });

  it('returns the list of videos for an authenticated user', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]).toMatchObject({ title: 'Intro to Algorithms' });
  });

  it('returns an empty array when there are no videos', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it('scopes the video list query to the caller\'s org_id', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('org_id'),
      [ORG_ID]
    );
  });

  // ─── GET /api/videos/:id ────────────────────────────────────────────────

  it('returns a single video by ID', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: VALID_UUID });
  });

  it('returns 404 when the video ID does not exist', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${OTHER_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 404 (not 403) for a video belonging to another org — same DB result as not-found', async () => {
    // The org-scoped query itself excludes cross-org rows, so the DB simply
    // returns no rows — indistinguishable from a nonexistent ID, which is
    // the point (a 403 here would confirm the video exists in another org).
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('org_id'),
      [VALID_UUID, ORG_ID]
    );
  });

  it('returns 400 for a non-UUID video ID', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/not-a-uuid',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 401 for GET /:id without a token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${VALID_UUID}`,
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── POST /api/videos ────────────────────────────────────────────────────

  it('creates a video record and returns 201', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {
        title: 'Intro to Algorithms',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ title: 'Intro to Algorithms' });
  });

  it('stamps new videos with the caller\'s org_id', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Lecture' },
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO videos'),
      expect.arrayContaining([ORG_ID])
    );
  });

  it('returns 400 when title is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 401 for POST without a token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      payload: { title: 'Lecture' },
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── DELETE /api/videos/:id ──────────────────────────────────────────────

  it('owner deletes a video and returns 204', async () => {
    // SELECT org check — video belongs to the caller's org
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: ORG_ID }] } as never);
    // DELETE
    mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(204);
  });

  it('a different user in the same org can also delete — org-wide management', async () => {
    // Video was uploaded by someone else, but org_id matches the caller's org
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: ORG_ID }] } as never);
    mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(204);
  });

  it('returns 404 when deleting a non-existent video', async () => {
    // SELECT returns no rows → 404 without calling DELETE
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${OTHER_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 404 (not 403) when deleting a video belonging to another org', async () => {
    // SELECT returns a different org — cross-org must not confirm existence via 403
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: OTHER_ORG_ID }] } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 401 for DELETE without a token', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${VALID_UUID}`,
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── POST /api/videos — XSS (FIX 3) ─────────────────────────────────────

  it('returns 400 when title contains HTML characters', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {
        title: '<script>alert(1)</script>',
      },
    });
    expect(res.statusCode).toBe(400);
  });

  // ─── PATCH /api/videos/:id (FIX 6) ───────────────────────────────────────

  it('owner can update title — returns the updated record', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: ORG_ID }] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [{ ...VIDEO_STUB, title: 'Updated Title' }] } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Updated Title' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ title: 'Updated Title' });
  });

  it('a different user in the same org can also patch — org-wide management', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: ORG_ID }] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [{ ...VIDEO_STUB, title: 'Updated Title' }] } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Updated Title' },
    });

    expect(res.statusCode).toBe(200);
  });

  it('returns 404 when patching a non-existent video', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Updated Title' },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 404 (not 403) when a video belonging to another org is patched', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: OTHER_ORG_ID }] } as never);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Updated Title' },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 400 when PATCH title contains HTML characters', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: '<script>alert(1)</script>' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 for an invalid UUID on PATCH', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/videos/not-a-uuid',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Updated' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 401 for PATCH without a token', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${VALID_UUID}`,
      payload: { title: 'Updated' },
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── GET /api/videos/:id/status (FIX 7) ─────────────────────────────────

  it('returns id, status, and updatedAt for an existing video', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: VALID_UUID, status: 'pending', updatedAt: '2026-01-01T00:00:00Z' }],
    } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${VALID_UUID}/status`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ id: VALID_UUID, status: 'pending' });
    expect(body).toHaveProperty('updatedAt');
  });

  it('returns 404 for an unknown video id on /status', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${OTHER_UUID}/status`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 400 for an invalid UUID on /status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/bad-id/status',
      headers: { authorization: `Bearer ${authToken}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 401 for unauthenticated /status request', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${VALID_UUID}/status`,
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── POST /api/videos/:id/view — org scoping ────────────────────────────

  it('records a view when the video belongs to the caller\'s org', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID }] } as never);
    mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/view`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { watchDurationSec: 30 },
    });

    expect(res.statusCode).toBe(204);
    expect(mockQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('org_id'),
      [VALID_UUID, ORG_ID]
    );
  });

  it('returns 404 recording a view for a video in another org', async () => {
    // Org-scoped existence check finds nothing for a foreign-org video ID
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/view`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { watchDurationSec: 30 },
    });

    expect(res.statusCode).toBe(404);
  });

  it('returns 400 when watchDurationSec exceeds the 60s per-call cap', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/view`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { watchDurationSec: 3600 },
    });

    expect(res.statusCode).toBe(400);
  });

  it('silently no-ops (204, no INSERT) when the per-user-per-video throttle is active', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID }] } as never);
    // Throttle key already set (NX fails) — simulates a call faster than the
    // real ~15s flush cadence
    mockRedisSet.mockResolvedValueOnce(null);

    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/view`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { watchDurationSec: 30 },
    });

    expect(res.statusCode).toBe(204);
    // Only the org-check SELECT ran — no INSERT INTO video_views
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  // ─── GET /api/videos/:id/thumbnail ───────────────────────────────────────

  describe('GET /api/videos/:id/thumbnail', () => {
    let tmpDir: string;
    let thumbPath: string;

    beforeAll(() => {
      tmpDir = mkdtempSync(join(tmpdir(), 'vod-thumb-test-'));
      thumbPath = join(tmpDir, 'thumb.jpg');
      writeFileSync(thumbPath, Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]));
    });

    afterAll(() => {
      unlinkSync(thumbPath);
    });

    it('returns 400 for an invalid UUID', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/videos/not-a-uuid/thumbnail',
        headers: { Cookie: `vod_token=${authToken}` },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 401 with no cookie and no token', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
      });
      expect(res.statusCode).toBe(401);
    });

    it('returns 404 when the video has no thumbnail', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ thumbnail_path: null }] } as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { Cookie: `vod_token=${authToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('returns 404 when the video is in another org', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] } as never); // org filter in WHERE excludes it
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { Cookie: `vod_token=${authToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('serves the thumbnail with the correct Content-Type when authenticated via cookie', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ thumbnail_path: thumbPath }] } as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { Cookie: `vod_token=${authToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    });

    it('serves the thumbnail with an org-scoped media token in ?token=', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ thumbnail_path: thumbPath }] } as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail?token=${orgMediaToken}`,
      });
      expect(res.statusCode).toBe(200);
    });

    it('serves the thumbnail with a video-scoped media token', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ thumbnail_path: thumbPath }] } as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail?token=${videoMediaToken}`,
      });
      expect(res.statusCode).toBe(200);
    });

    // The whole point of media tokens: a full access token is no longer honoured
    // in a query string, so it can't be the thing that leaks into logs/history.
    it('rejects a full access token in ?token=', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/thumbnail?token=${authToken}`,
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  // ─── POST /api/videos/media-token ────────────────────────────────────────

  describe('POST /api/videos/media-token', () => {
    const mint = (payload: object = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/videos/media-token',
        headers: { Cookie: `vod_token=${authToken}` },
        payload,
      });

    it('returns 401 without a token', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/videos/media-token', payload: {} });
      expect(res.statusCode).toBe(401);
    });

    it('mints an org-scoped media token when no videoId is given', async () => {
      const res = await mint();
      expect(res.statusCode).toBe(200);
      const { token } = res.json();
      const claims = app.jwt.verify<Record<string, unknown>>(token);
      expect(claims).toMatchObject({ org_id: ORG_ID, purpose: 'media' });
      expect(claims.video_id).toBeUndefined();
    });

    it('mints a video-scoped media token when videoId is given', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] } as never);
      const res = await mint({ videoId: VALID_UUID });
      expect(res.statusCode).toBe(200);
      const claims = app.jwt.verify<Record<string, unknown>>(res.json().token);
      expect(claims).toMatchObject({ org_id: ORG_ID, purpose: 'media', video_id: VALID_UUID });
    });

    it('returns 404 (not 403) for a videoId in another org — no token is minted', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] } as never); // org filter in WHERE excludes it
      const res = await mint({ videoId: OTHER_UUID });
      expect(res.statusCode).toBe(404);
      expect(res.json().token).toBeUndefined();
    });

    it('returns 400 for a malformed videoId', async () => {
      const res = await mint({ videoId: 'not-a-uuid' });
      expect(res.statusCode).toBe(400);
    });
  });

  // ─── Media tokens must not work as session credentials ───────────────────

  describe('media token privilege separation', () => {
    // A media token rides in a URL, so it will end up in history, Referer headers
    // and access logs. If it were accepted as a session cookie it would be strictly
    // worse than the access token it replaced. The authenticate decorator refuses it.
    it('is rejected as a session cookie on a normal API route', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/videos',
        headers: { Cookie: `vod_token=${orgMediaToken}` },
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('cannot be used to delete a video', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: `/api/videos/${VALID_UUID}`,
        headers: { Cookie: `vod_token=${videoMediaToken}` },
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('cannot mint itself a fresh media token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/videos/media-token',
        headers: { Cookie: `vod_token=${orgMediaToken}` },
        payload: {},
      });
      expect(res.statusCode).toBe(401);
    });

    // Refresh tokens are signed with the same secret and carry no org_id — they
    // must not authenticate an API call either.
    it('rejects a refresh token used as an access cookie', async () => {
      const refreshToken = app.jwt.sign({ sub: 'user-1', tokenId: 'abc' }, { expiresIn: '7d' });
      const res = await app.inject({
        method: 'GET',
        url: '/api/videos',
        headers: { Cookie: `vod_token=${refreshToken}` },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  // ─── GET /api/videos/:id/stream ──────────────────────────────────────────

  describe('GET /api/videos/:id/stream', () => {
    let tmpDir: string;
    let videoPath: string;
    const SIZE = 5000;

    beforeAll(() => {
      tmpDir = mkdtempSync(join(tmpdir(), 'vod-stream-test-'));
      videoPath = join(tmpDir, 'lecture.mp4');
      writeFileSync(videoPath, Buffer.alloc(SIZE, 0x61));
    });

    afterAll(() => {
      unlinkSync(videoPath);
    });

    const ready = () => ({ rows: [{ file_path: videoPath, status: 'ready' }] });

    const get = (headers: Record<string, string> = {}) =>
      app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream`,
        headers: { Cookie: `vod_token=${authToken}`, ...headers },
      });

    it('returns 401 with no cookie and no token', async () => {
      const res = await app.inject({ method: 'GET', url: `/api/videos/${VALID_UUID}/stream` });
      expect(res.statusCode).toBe(401);
    });

    it('streams with a video-scoped media token in ?token=', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream?token=${videoMediaToken}`,
      });
      expect(res.statusCode).toBe(200);
    });

    it('rejects a full access token in ?token=', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream?token=${authToken}`,
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    // An org-scoped token is enough for a thumbnail but deliberately NOT for the
    // video itself — streaming requires a token pinned to this exact video.
    it('rejects an org-scoped media token', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream?token=${orgMediaToken}`,
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    // The pin is what stops a token handed out for lecture A being replayed to
    // fetch lecture B.
    it('rejects a media token pinned to a different video', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${OTHER_UUID}/stream?token=${videoMediaToken}`,
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    // Pinned to this exact video, but minted for another org: the org filter in the
    // WHERE clause must still exclude it, and the response must be 404 rather than
    // anything that confirms the video exists.
    it('returns 404 for a media token from another org, and scopes the query to that org', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] } as never);
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream?token=${otherOrgMediaToken}`,
      });
      expect(res.statusCode).toBe(404);
      expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [VALID_UUID, OTHER_ORG_ID]);
    });

    it('rejects a token signed with the wrong secret', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/videos/${VALID_UUID}/stream?token=not-a-jwt`,
      });
      expect(res.statusCode).toBe(401);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('returns 409 when the video is not ready', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ file_path: null, status: 'processing' }] } as never);
      expect((await get()).statusCode).toBe(409);
    });

    it('serves the whole file with no Range header', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get();
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-length']).toBe(String(SIZE));
      expect(res.headers['accept-ranges']).toBe('bytes');
    });

    it('serves an explicit byte range as 206', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get({ Range: 'bytes=0-99' });
      expect(res.statusCode).toBe(206);
      expect(res.headers['content-range']).toBe(`bytes 0-99/${SIZE}`);
      expect(res.headers['content-length']).toBe('100');
      expect(res.rawPayload.length).toBe(100);
    });

    // Regression: `bytes=-N` is the RFC 7233 suffix form (the *last* N bytes).
    // The old split('-') parse read it as start=NaN and blew up createReadStream.
    it('serves a suffix range as the last N bytes', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get({ Range: 'bytes=-500' });
      expect(res.statusCode).toBe(206);
      expect(res.headers['content-range']).toBe(`bytes 4500-4999/${SIZE}`);
      expect(res.headers['content-length']).toBe('500');
      expect(res.rawPayload.length).toBe(500);
    });

    // Regression: `end` was never clamped to EOF, so the advertised
    // Content-Length exceeded what the stream could ever deliver and the
    // client hung waiting for bytes that don't exist.
    it('clamps an over-long range to EOF and advertises the real length', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get({ Range: 'bytes=0-999999' });
      expect(res.statusCode).toBe(206);
      expect(res.headers['content-range']).toBe(`bytes 0-4999/${SIZE}`);
      expect(res.headers['content-length']).toBe(String(SIZE));
      expect(res.rawPayload.length).toBe(SIZE);
    });

    it('returns 416 when the range starts past EOF', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get({ Range: 'bytes=5000-6000' });
      expect(res.statusCode).toBe(416);
      expect(res.headers['content-range']).toBe(`bytes */${SIZE}`);
    });

    it('returns 416 for a zero-length suffix range', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      expect((await get({ Range: 'bytes=-0' })).statusCode).toBe(416);
    });

    // RFC 7233: a malformed Range is ignored, not rejected — a proxy sending a
    // multi-range header should still get a playable response.
    it('ignores a malformed Range and serves the full body', async () => {
      mockQuery.mockResolvedValueOnce(ready() as never);
      const res = await get({ Range: 'bytes=0-1,100-200' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-length']).toBe(String(SIZE));
    });
  });
});

describe('parseRange', () => {
  const SIZE = 5000;

  it.each([
    ['bytes=0-99',      { start: 0,    end: 99 }],
    ['bytes=100-199',   { start: 100,  end: 199 }],
    ['bytes=-500',      { start: 4500, end: 4999 }],
    ['bytes=-99999',    { start: 0,    end: 4999 }], // suffix longer than the file
    ['bytes=0-999999',  { start: 0,    end: 4999 }], // clamped to EOF
    ['bytes=4999-4999', { start: 4999, end: 4999 }], // final byte
  ])('parses %s', (header, expected) => {
    expect(parseRange(header, SIZE)).toEqual(expected);
  });

  it('defaults an open-ended range to a 1 MiB window, clamped to EOF', () => {
    expect(parseRange('bytes=0-', SIZE)).toEqual({ start: 0, end: 4999 });
    expect(parseRange('bytes=0-', 10 * 1024 * 1024)).toEqual({ start: 0, end: 1024 * 1024 - 1 });
  });

  it.each([
    'bytes=5000-',      // start at EOF
    'bytes=6000-7000',  // start past EOF
    'bytes=200-100',    // inverted
    'bytes=-0',         // zero-length suffix
  ])('reports %s as unsatisfiable', (header) => {
    expect(parseRange(header, SIZE)).toBe('unsatisfiable');
  });

  it.each([
    'bytes=abc-def',
    'bytes=0-1,100-200', // multi-range
    'items=0-99',        // wrong unit
    'bytes=-',
    '',
  ])('reports %s as malformed', (header) => {
    expect(parseRange(header, SIZE)).toBeNull();
  });
});
