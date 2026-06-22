import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: { compare: jest.fn() },
}));

const mockQuery = db.query as jest.Mock;
const mockCompare = (bcrypt as unknown as { compare: jest.Mock }).compare;

const VIDEO_STUB = {
  id: 'vid-1',
  title: 'Intro to Algorithms',
  course: 'CS101',
  department: 'Computer Science',
  description: 'First lecture',
  language: 'English',
  status: 'pending',
  file_path: null,
  file_size_bytes: null,
  original_filename: null,
  uploaded_by: 'user-1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('/api/videos routes', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });

    // Get a valid auth token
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
    mockCompare.mockResolvedValueOnce(true);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in', password: 'pass' },
    });
    authToken = res.json().token;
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

  // ─── GET /api/videos/:id ────────────────────────────────────────────────

  it('returns a single video by ID', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/vid-1',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'vid-1' });
  });

  it('returns 404 when the video ID does not exist', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/nonexistent',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 401 for GET /:id without a token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/vid-1',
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
        course: 'cs101',
        department: 'Computer Science',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ title: 'Intro to Algorithms' });
  });

  it('uppercases the course code on insert', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [VIDEO_STUB] } as never);

    await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {
        title: 'Lecture',
        course: 'cs101',
        department: 'CS',
      },
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO videos'),
      expect.arrayContaining(['CS101'])
    );
  });

  it('returns 400 when title is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { course: 'CS101', department: 'CS' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when course is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Lecture', department: 'CS' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when department is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: 'Lecture', course: 'CS101' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 401 for POST without a token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      payload: { title: 'Lecture', course: 'CS101', department: 'CS' },
    });
    expect(res.statusCode).toBe(401);
  });

  // ─── DELETE /api/videos/:id ──────────────────────────────────────────────

  it('deletes a video and returns 204', async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 1 } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/videos/vid-1',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(204);
  });

  it('returns 404 when deleting a non-existent video', async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0 } as never);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/videos/nonexistent',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('returns 401 for DELETE without a token', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/videos/vid-1',
    });
    expect(res.statusCode).toBe(401);
  });
});
