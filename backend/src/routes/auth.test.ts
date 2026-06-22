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

describe('/api/auth routes', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });

    // Obtain a valid token once for GET /me tests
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

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in', password: 'correctpass' },
    });
    authToken = loginRes.json().token;
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  // ─── POST /api/auth/login ─────────────────────────────────────────────────

  it('returns 200 with a JWT token on valid credentials', async () => {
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
      payload: { email: 'admin@iitk.ac.in', password: 'correctpass' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('token');
    expect(body.user).toMatchObject({
      email: 'admin@iitk.ac.in',
      role: 'admin',
    });
  });

  it('returns 401 when password is wrong', async () => {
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
    mockCompare.mockResolvedValueOnce(false);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in', password: 'wrongpass' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'Invalid email or password' });
  });

  it('returns 401 when user does not exist', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);
    mockCompare.mockResolvedValueOnce(false);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'nobody@iitk.ac.in', password: 'anypass' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'Invalid email or password' });
  });

  it('returns 400 when email is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'pass123' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when password is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when body is empty', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });

  it('normalises email to lower-case before querying', async () => {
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

    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ADMIN@IITK.AC.IN', password: 'pass' },
    });

    expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [
      'admin@iitk.ac.in',
    ]);
  });

  // ─── GET /api/auth/me ────────────────────────────────────────────────────

  it('returns 401 without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(res.statusCode).toBe(401);
  });

  it('returns the user profile for a valid token', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'user-1',
          email: 'admin@iitk.ac.in',
          role: 'admin',
          created_at: '2026-01-01',
        },
      ],
    } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      email: 'admin@iitk.ac.in',
      role: 'admin',
    });
  });

  it('returns 404 when the user no longer exists in the DB', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
  });
});
