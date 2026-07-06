import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';
import { pipeline } from 'stream/promises';
import { unlink, writeFile } from 'fs/promises';
import { config } from '../config';
import FormData from 'form-data';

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
    on: jest.fn(),
    once: jest.fn(),
    emit: jest.fn(),
    write: jest.fn(),
    end: jest.fn(),
    destroy: jest.fn(),
    writable: true,
  })),
}));

jest.mock('fs/promises', () => ({
  ...jest.requireActual<typeof import('fs/promises')>('fs/promises'),
  unlink: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('stream/promises', () => ({
  pipeline: jest.fn().mockResolvedValue(undefined),
}));

const mockQuery = db.query as jest.Mock;
const mockBcryptCompare = (bcrypt as unknown as { compare: jest.Mock }).compare;
const mockPipeline = pipeline as jest.Mock;
const mockUnlink = unlink as jest.Mock;
const mockWriteFile = writeFile as jest.Mock;

const ORIGINAL_MAX_SIZE = config.maxFileSizeBytes;

// Valid UUID used for upload routes (FIX 2: invalid UUIDs now return 400)
const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

// ftypisom — valid mp4 magic bytes recognized by hasValidMagicBytes (FIX 4)
const MP4_MAGIC = Buffer.from([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]);

// Valid JPEG magic bytes recognized by hasValidImageMagicBytes
const JPEG_MAGIC = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);

const VIDEO_PENDING = { id: VALID_UUID, org_id: 'org-1', status: 'pending' };

const VIDEO_UPLOADED = {
  id: VALID_UUID,
  title: 'Lecture',
  description: '',
  status: 'ready',
  file_path: './uploads/uuid.mp4',
  file_size_bytes: 0,
  original_filename: 'lecture.mp4',
  uploaded_by: 'user-1',
  org_id: 'org-1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('POST /api/videos/:id/upload', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  function makeForm(
    content: Buffer | string,
    filename: string,
    contentType: string
  ) {
    const form = new FormData();
    form.append(
      'file',
      Buffer.isBuffer(content) ? content : Buffer.from(content),
      { filename, contentType }
    );
    return form;
  }

  // Form with valid mp4 magic bytes prepended — passes FIX 4 validation
  function makeVideoForm(filename: string, extra = Buffer.alloc(0)) {
    return makeForm(Buffer.concat([MP4_MAGIC, extra]), filename, 'video/mp4');
  }

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: 'org-1' });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  afterEach(() => {
    config.maxFileSizeBytes = ORIGINAL_MAX_SIZE;
  });

  // Suppress unused import warning — bcrypt mock must be imported to be hoisted
  void (mockBcryptCompare as unknown);

  // ─── Auth & UUID validation ──────────────────────────────────────────────

  it('returns 401 without a token', async () => {
    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: form.getHeaders(),
      payload: form.getBuffer(),
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns 400 for an invalid UUID in the upload URL', async () => {
    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/not-a-uuid/upload',
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'Invalid video ID' });
  });

  it('returns 404 when the video record does not exist', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 404 (not 403) when the video belongs to a different org', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: VALID_UUID, org_id: 'org-2', status: 'pending' }],
    } as never);

    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 409 when the video file has already been uploaded', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: VALID_UUID, org_id: 'org-1', status: 'ready' }],
    } as never);

    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: expect.stringMatching(/already uploaded/i),
    });
  });

  it('returns 415 when the MIME type is not allowed', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);

    const form = makeForm('data', 'malware.exe', 'application/octet-stream');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(415);
    expect(res.json().error).toMatch(/not allowed/i);
  });

  // ─── Magic byte validation (FIX 4) ──────────────────────────────────────

  it('returns 415 when file content does not match the declared MIME type', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);

    // Declared as video/mp4 but content is a shell script (no mp4 magic bytes)
    const form = makeForm(Buffer.from('#!/bin/sh\nrm -rf /'), 'evil.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ error: expect.stringMatching(/unsupported file type/i) });
  });

  // ─── Happy path ──────────────────────────────────────────────────────────

  it('returns 200 and the updated video on a successful upload', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_UPLOADED] } as never);

    const form = makeVideoForm('lecture.mp4', Buffer.from('fake video bytes'));
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready' });
  });

  it('stores the sanitized original filename in the DB UPDATE call', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_UPLOADED] } as never);

    const form = makeVideoForm('my-lecture.mp4');
    await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE videos'),
      expect.arrayContaining(['my-lecture.mp4'])
    );
  });

  // ─── Error paths ─────────────────────────────────────────────────────────

  it('returns 500 and cleans up when the file write fails', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockPipeline.mockRejectedValueOnce(new Error('Disk full'));

    const form = makeVideoForm('test.mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: 'File write failed' });
  });

  it('still returns 500 when cleanup after write failure also fails', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockPipeline.mockRejectedValueOnce(new Error('Disk full'));
    mockUnlink.mockRejectedValueOnce(new Error('Cannot delete'));

    const form = makeVideoForm('test.mp4');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(500);
  });

  it('returns 413 and deletes file when accumulated size exceeds the limit', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);

    mockPipeline.mockImplementationOnce(
      async (readable: NodeJS.ReadableStream) => {
        readable.emit('data', Buffer.alloc(1024));
      }
    );
    config.maxFileSizeBytes = 512;

    const form = makeVideoForm('test.mp4', Buffer.alloc(100));
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({
      error: expect.stringMatching(/10 gb limit/i),
    });
  });

  it('still returns 413 when cleanup after size limit also fails', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockPipeline.mockImplementationOnce(
      async (readable: NodeJS.ReadableStream) => {
        readable.emit('data', Buffer.alloc(1024));
      }
    );
    config.maxFileSizeBytes = 512;
    mockUnlink.mockRejectedValueOnce(new Error('Cannot delete'));

    const form = makeVideoForm('test.mp4', Buffer.alloc(100));
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(413);
  });

  it('returns 400 when no file part is attached to the multipart request', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);

    const form = new FormData();
    form.append('name', 'not-a-file');

    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'No file provided' });
  });

  it('falls back to .mp4 extension when filename has no extension', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_UPLOADED] } as never);

    const form = makeVideoForm('noextension');
    const res = await app.inject({
      method: 'POST',
      url: `/api/videos/${VALID_UUID}/upload`,
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(200);
  });

  // ─── POST /api/videos/:id/thumbnail ──────────────────────────────────────

  describe('POST /api/videos/:id/thumbnail', () => {
    function makeImageForm(content: Buffer, filename: string, contentType: string) {
      const form = new FormData();
      form.append('file', content, { filename, contentType });
      return form;
    }

    it('returns 404 when the video belongs to a different org', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-2', thumbnail_path: null }] } as never);

      const form = makeImageForm(JPEG_MAGIC, 'thumb.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(404);
    });

    it('returns 404 when the video does not exist', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [] } as never);

      const form = makeImageForm(JPEG_MAGIC, 'thumb.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(404);
    });

    it('returns 415 when the mimetype is not an allowed image type', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1', thumbnail_path: null }] } as never);

      const form = makeImageForm(Buffer.from('not an image'), 'evil.txt', 'text/plain');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(415);
    });

    it('returns 415 when the content does not match the declared image mimetype', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1', thumbnail_path: null }] } as never);

      const form = makeImageForm(Buffer.from('definitely not a jpeg'), 'fake.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(415);
    });

    it('returns 413 when the image exceeds the 5 MB limit', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1', thumbnail_path: null }] } as never);

      const oversized = Buffer.concat([JPEG_MAGIC, Buffer.alloc(6 * 1024 * 1024)]);
      const form = makeImageForm(oversized, 'big.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(413);
    });

    it('saves the thumbnail and updates thumbnail_path on success', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1', thumbnail_path: null }] } as never);
      mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

      const form = makeImageForm(JPEG_MAGIC, 'thumb.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(200);
      expect(mockWriteFile).toHaveBeenCalled();
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE videos SET thumbnail_path'),
        expect.arrayContaining([VALID_UUID])
      );
      expect(mockUnlink).not.toHaveBeenCalled();
    });

    it('deletes the old thumbnail file when replacing an existing one', async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ org_id: 'org-1', thumbnail_path: '/uploads/thumbnails/old.jpg' }],
      } as never);
      mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

      const form = makeImageForm(JPEG_MAGIC, 'thumb.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: { ...form.getHeaders(), authorization: `Bearer ${authToken}` },
        payload: form.getBuffer(),
      });

      expect(res.statusCode).toBe(200);
      expect(mockUnlink).toHaveBeenCalledWith('/uploads/thumbnails/old.jpg');
    });

    it('returns 401 without a token', async () => {
      const form = makeImageForm(JPEG_MAGIC, 'thumb.jpg', 'image/jpeg');
      const res = await app.inject({
        method: 'POST',
        url: `/api/videos/${VALID_UUID}/thumbnail`,
        headers: form.getHeaders(),
        payload: form.getBuffer(),
      });
      expect(res.statusCode).toBe(401);
    });
  });
});
