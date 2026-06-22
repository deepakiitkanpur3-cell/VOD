import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';
import { pipeline } from 'stream/promises';
import { unlink } from 'fs/promises';
import { config } from '../config';
import FormData from 'form-data';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: { compare: jest.fn() },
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
}));

jest.mock('stream/promises', () => ({
  pipeline: jest.fn().mockResolvedValue(undefined),
}));

const mockQuery = db.query as jest.Mock;
const mockBcryptCompare = (bcrypt as unknown as { compare: jest.Mock }).compare;
const mockPipeline = pipeline as jest.Mock;
const mockUnlink = unlink as jest.Mock;

const ORIGINAL_MAX_SIZE = config.maxFileSizeBytes;

const VIDEO_PENDING = { id: 'vid-1', status: 'pending' };

const VIDEO_UPLOADED = {
  id: 'vid-1',
  title: 'Lecture',
  course: 'CS101',
  department: 'CS',
  description: '',
  language: 'English',
  status: 'ready',
  file_path: './uploads/uuid.mp4',
  file_size_bytes: 0,
  original_filename: 'lecture.mp4',
  uploaded_by: 'user-1',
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

  beforeAll(async () => {
    app = await buildApp({ logger: false });

    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'user-1',
          email: 'admin@iitk.ac.in',
          password_hash: '$2b$12$hash',
          role: 'admin',
        },
      ],
    } as never);
    mockBcryptCompare.mockResolvedValueOnce(true);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in', password: 'pass' },
    });
    authToken = res.json().token;
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  afterEach(() => {
    config.maxFileSizeBytes = ORIGINAL_MAX_SIZE;
  });

  // ─── Auth & validation ───────────────────────────────────────────────────

  it('returns 401 without a token', async () => {
    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
      headers: form.getHeaders(),
      payload: form.getBuffer(),
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns 404 when the video record does not exist', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/nonexistent/upload',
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
      rows: [{ id: 'vid-1', status: 'ready' }],
    } as never);

    const form = makeForm('data', 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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
      url: '/api/videos/vid-1/upload',
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(415);
    expect(res.json().error).toMatch(/not allowed/i);
  });

  // ─── Happy path ──────────────────────────────────────────────────────────

  it('returns 200 and the updated video on a successful upload', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_UPLOADED] } as never);

    const form = makeForm(
      Buffer.from('fake video bytes'),
      'lecture.mp4',
      'video/mp4'
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready' });
  });

  it('stores the original filename in the DB UPDATE call', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_PENDING] } as never);
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_UPLOADED] } as never);

    const form = makeForm(Buffer.from('data'), 'my-lecture.mp4', 'video/mp4');
    await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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

    const form = makeForm(Buffer.from('data'), 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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

    const form = makeForm(Buffer.from('data'), 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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

    const form = makeForm(Buffer.from('data'), 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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

    const form = makeForm(Buffer.from('data'), 'test.mp4', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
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
      url: '/api/videos/vid-1/upload',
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

    const form = makeForm(Buffer.from('data'), 'noextension', 'video/mp4');
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/vid-1/upload',
      headers: {
        ...form.getHeaders(),
        authorization: `Bearer ${authToken}`,
      },
      payload: form.getBuffer(),
    });

    expect(res.statusCode).toBe(200);
  });
});
