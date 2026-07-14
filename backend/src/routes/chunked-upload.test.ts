import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';
import { pipeline } from 'stream/promises';
import { writeFile, rm } from 'fs/promises';
import { mkdirSync } from 'fs';
import { CHUNK_SIZE } from './upload';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('../lib/redis', () => ({
  redis: {
    hset:     jest.fn().mockResolvedValue('OK'),
    hgetall:  jest.fn().mockResolvedValue({}),
    expire:   jest.fn().mockResolvedValue(1),
    del:      jest.fn().mockResolvedValue(2),
    sadd:     jest.fn().mockResolvedValue(1),
    scard:    jest.fn().mockResolvedValue(0),
    smembers: jest.fn().mockResolvedValue([]),
    // kept for auth middleware compatibility
    set:  jest.fn().mockResolvedValue('OK'),
    get:  jest.fn().mockResolvedValue(null),
    keys: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: {
    compare: jest.fn(),
    hashSync: jest.fn().mockReturnValue('$2b$12$abcdefghijklmnopqrstuuEJUYwBxQ.K1IIgTd/h44P/Fj6U7jxe'),
  },
}));

jest.mock('fs', () => ({
  ...jest.requireActual<typeof import('fs')>('fs'),
  mkdirSync: jest.fn(),
  createWriteStream: jest.fn(() => ({
    on:      jest.fn(),
    once:    jest.fn(),
    emit:    jest.fn(),
    write:   jest.fn(),
    end:     jest.fn(),
    destroy: jest.fn(),
    writable: true,
  })),
}));

jest.mock('fs/promises', () => ({
  ...jest.requireActual<typeof import('fs/promises')>('fs/promises'),
  unlink:    jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
  readFile:  jest.fn().mockResolvedValue(Buffer.alloc(8)),
  rm:        jest.fn().mockResolvedValue(undefined),
}));

jest.mock('stream/promises', () => ({
  pipeline: jest.fn().mockResolvedValue(undefined),
}));

const mockQuery    = db.query as jest.Mock;
const mockRedis    = jest.requireMock('../lib/redis').redis as Record<string, jest.Mock>;
const mockPipeline = pipeline as jest.Mock;
const mockWriteFile = writeFile as jest.Mock;
const mockRm       = rm as jest.Mock;
const mockMkdirSync = mkdirSync as jest.Mock;

// Suppress unused-variable lint warning — bcrypt must be imported so the mock is hoisted
void (bcrypt as unknown);

const VALID_UUID  = '550e8400-e29b-41d4-a716-446655440000';
const UPLOAD_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const OTHER_UUID_FOR_MISMATCH = '11111111-2222-3333-4444-555555555555';

// Valid mp4 magic bytes (ftypisom)
const MP4_MAGIC = Buffer.from([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]);

const SESSION = {
  videoId:          VALID_UUID,
  totalChunks:      '2',
  originalFilename: 'lecture.mp4',
  mimetype:         'video/mp4',
  fileSizeBytes:    '10000',
  createdAt:        '2026-01-01T00:00:00.000Z',
  ownerId:          'user-1',
};

describe('Resumable upload — init / chunk / status', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: 'org-1' });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  // ── POST /:id/upload/init ────────────────────────────────────────────────

  describe('POST /api/videos/:id/upload/init', () => {
    const INIT_BODY = {
      totalChunks: 3,
      originalFilename: 'lecture.mp4',
      mimetype: 'video/mp4',
      fileSizeBytes: 15_000_000,
    };

    it('returns 401 without a token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json' },
        payload: INIT_BODY,
      });
      expect(res.statusCode).toBe(401);
    });

    it('returns 400 for an invalid UUID', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/videos/not-a-uuid/upload/init',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: INIT_BODY,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'Invalid video ID' });
    });

    it('returns 404 when the video record does not exist', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: INIT_BODY,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: 'Video not found' });
    });

    it('returns 403 when the requester does not own the video', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID, uploaded_by: 'other-user', status: 'pending' }] });
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: INIT_BODY,
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'Forbidden' });
    });

    it('returns 409 when the video has already been uploaded', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID, uploaded_by: 'user-1', status: 'ready' }] });
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: INIT_BODY,
      });
      expect(res.statusCode).toBe(409);
    });

    it('returns 415 for a disallowed mimetype', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID, uploaded_by: 'user-1', status: 'pending' }] });
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: { ...INIT_BODY, mimetype: 'application/octet-stream' },
      });
      expect(res.statusCode).toBe(415);
    });

    it('returns 201 with uploadId and chunkSizeBytes on success', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID, uploaded_by: 'user-1', status: 'pending' }] });
      mockRedis.hset.mockResolvedValueOnce('OK');
      mockRedis.expire.mockResolvedValue(1);
      mockMkdirSync.mockImplementation(() => undefined);

      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/upload/init`,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        payload: INIT_BODY,
      });

      expect(res.statusCode).toBe(201);
      const body = res.json<{ uploadId: string; chunkSizeBytes: number }>();
      expect(body.uploadId).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.chunkSizeBytes).toBe(CHUNK_SIZE);
      expect(mockRedis.hset).toHaveBeenCalledWith(
        expect.stringMatching(/^upload:session:/),
        expect.objectContaining({ videoId: VALID_UUID, totalChunks: '3', ownerId: 'user-1' })
      );
    });
  });

  // ── POST /:id/upload/chunk ───────────────────────────────────────────────

  describe('POST /api/videos/:id/upload/chunk', () => {
    function chunkHeaders(uploadId: string, chunkIndex: number, extra: Record<string, string> = {}) {
      return {
        'content-type':  'application/octet-stream',
        'x-upload-id':   uploadId,
        'x-chunk-index': String(chunkIndex),
        authorization:   `Bearer ${authToken}`,
        ...extra,
      };
    }

    it('returns 410 when the upload session has expired (hgetall returns empty)', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({});
      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 0),
        payload: MP4_MAGIC,
      });
      expect(res.statusCode).toBe(410);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/expired/i) });
    });

    it('returns 410 (not 403) when the caller does not own the upload session — indistinguishable from a nonexistent uploadId', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({ ...SESSION, ownerId: 'other-user' });

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 0),
        payload: MP4_MAGIC,
      });

      // Same status + message as the "session doesn't exist" case above —
      // a caller with no rights to this uploadId can't tell it's real.
      expect(res.statusCode).toBe(410);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/expired/i) });
    });

    it('returns 410 (not 403) when the uploadId belongs to a different video', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({ ...SESSION, videoId: OTHER_UUID_FOR_MISMATCH });

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 0),
        payload: MP4_MAGIC,
      });

      expect(res.statusCode).toBe(410);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/expired/i) });
    });

    it('returns 415 when chunk 0 fails magic byte validation', async () => {
      mockRedis.hgetall.mockResolvedValueOnce(SESSION);
      mockRedis.del.mockResolvedValueOnce(2);
      mockRm.mockResolvedValueOnce(undefined);

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 0),
        payload: Buffer.from('#!/bin/sh\nrm -rf /'), // not a video file
      });

      expect(res.statusCode).toBe(415);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/unsupported file type/i) });
      // Session must be cleaned up on magic byte failure
      expect(mockRedis.del).toHaveBeenCalledWith(
        `upload:session:${UPLOAD_UUID}`,
        `upload:chunks:${UPLOAD_UUID}`
      );
    });

    it('returns 200 with receivedChunks for an intermediate chunk', async () => {
      mockRedis.hgetall.mockResolvedValueOnce(SESSION);
      mockWriteFile.mockResolvedValueOnce(undefined);
      mockRedis.sadd.mockResolvedValueOnce(1);
      mockRedis.expire.mockResolvedValueOnce(1);
      mockRedis.scard.mockResolvedValueOnce(1); // 1 of 2 received
      mockRedis.smembers.mockResolvedValueOnce(['0']);

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 0),
        payload: MP4_MAGIC,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ receivedChunks: [0], totalChunks: 2 });
      expect(res.json().complete).toBeUndefined();
    });

    it('returns 200 with complete:true when the last chunk triggers assembly', async () => {
      mockRedis.hgetall.mockResolvedValueOnce(SESSION);
      mockWriteFile.mockResolvedValueOnce(undefined);
      mockRedis.sadd.mockResolvedValueOnce(1);
      mockRedis.expire.mockResolvedValueOnce(1);
      mockRedis.scard.mockResolvedValueOnce(2); // 2 of 2 = complete
      // Assembly mocks
      mockPipeline.mockResolvedValueOnce(undefined);
      mockQuery.mockResolvedValueOnce({ rows: [{ status: 'ready' }] }); // UPDATE
      mockRm.mockResolvedValueOnce(undefined);
      mockRedis.del.mockResolvedValueOnce(2);

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 1),
        payload: Buffer.from([0x01, 0x02, 0x03]),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ complete: true, videoId: VALID_UUID, status: 'ready' });
      // DB UPDATE must be called during assembly
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE videos'),
        expect.arrayContaining([VALID_UUID])
      );
    });

    it('reports completion without re-running assembly when the lock is already held (concurrent final-chunk race)', async () => {
      mockRedis.hgetall.mockResolvedValueOnce(SESSION);
      mockWriteFile.mockResolvedValueOnce(undefined);
      mockRedis.sadd.mockResolvedValueOnce(1);
      mockRedis.expire.mockResolvedValueOnce(1);
      mockRedis.scard.mockResolvedValueOnce(2); // 2 of 2 = complete
      // Lock NX fails — another concurrent request already won it
      mockRedis.set.mockResolvedValueOnce(null);

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 1),
        payload: Buffer.from([0x01, 0x02, 0x03]),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ complete: true, videoId: VALID_UUID, status: 'ready' });
      // Assembly (and its DB UPDATE) must NOT have run for the losing request
      expect(mockPipeline).not.toHaveBeenCalled();
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('releases the assembly lock and leaves session state intact when assembly fails', async () => {
      mockRedis.hgetall.mockResolvedValueOnce(SESSION);
      mockWriteFile.mockResolvedValueOnce(undefined);
      mockRedis.sadd.mockResolvedValueOnce(1);
      mockRedis.expire.mockResolvedValueOnce(1);
      mockRedis.scard.mockResolvedValueOnce(2);
      mockRedis.set.mockResolvedValueOnce('OK'); // lock acquired
      mockPipeline.mockRejectedValueOnce(new Error('disk full'));

      const res = await app.inject({
        method:  'POST',
        url:     `/api/videos/${VALID_UUID}/upload/chunk`,
        headers: chunkHeaders(UPLOAD_UUID, 1),
        payload: Buffer.from([0x01, 0x02, 0x03]),
      });

      expect(res.statusCode).toBe(500);
      expect(mockRedis.del).toHaveBeenCalledWith('upload:assembling:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
      // Session/chunks keys are NOT among the del calls — only the lock is released
      expect(mockRedis.del).not.toHaveBeenCalledWith(
        `upload:session:${UPLOAD_UUID}`,
        `upload:chunks:${UPLOAD_UUID}`
      );
    });
  });

  // ── GET /:id/upload/status ───────────────────────────────────────────────

  describe('GET /api/videos/:id/upload/status', () => {
    it('returns 404 when no active session exists', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({});
      const res = await app.inject({
        method:  'GET',
        url:     `/api/videos/${VALID_UUID}/upload/status?uploadId=${UPLOAD_UUID}`,
        headers: { authorization: `Bearer ${authToken}` },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/no active upload session/i) });
    });

    it('returns 200 with receivedChunks sorted ascending', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({ ...SESSION, ownerId: 'user-1' });
      mockRedis.smembers.mockResolvedValueOnce(['2', '0', '1']);

      const res = await app.inject({
        method:  'GET',
        url:     `/api/videos/${VALID_UUID}/upload/status?uploadId=${UPLOAD_UUID}`,
        headers: { authorization: `Bearer ${authToken}` },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{ uploadId: string; receivedChunks: number[]; totalChunks: number }>();
      expect(body.receivedChunks).toEqual([0, 1, 2]);
      expect(body.totalChunks).toBe(2);
      expect(body.uploadId).toBe(UPLOAD_UUID);
    });

    it('returns 400 when uploadId query param is missing', async () => {
      const res = await app.inject({
        method:  'GET',
        url:     `/api/videos/${VALID_UUID}/upload/status`,
        headers: { authorization: `Bearer ${authToken}` },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 (same as nonexistent) when the caller does not own the session', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({ ...SESSION, ownerId: 'other-user' });
      const res = await app.inject({
        method:  'GET',
        url:     `/api/videos/${VALID_UUID}/upload/status?uploadId=${UPLOAD_UUID}`,
        headers: { authorization: `Bearer ${authToken}` },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/no active upload session/i) });
    });

    it('returns 404 (same as nonexistent) when the uploadId belongs to a different video', async () => {
      mockRedis.hgetall.mockResolvedValueOnce({ ...SESSION, videoId: OTHER_UUID_FOR_MISMATCH, ownerId: 'user-1' });
      const res = await app.inject({
        method:  'GET',
        url:     `/api/videos/${VALID_UUID}/upload/status?uploadId=${UPLOAD_UUID}`,
        headers: { authorization: `Bearer ${authToken}` },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: expect.stringMatching(/no active upload session/i) });
    });
  });
});
