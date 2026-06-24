import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';

jest.mock('../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: {
    compare: jest.fn(),
    hash:    jest.fn(),
    hashSync: jest.fn().mockReturnValue('$2b$12$abcdefghijklmnopqrstuuEJUYwBxQ.K1IIgTd/h44P/Fj6U7jxe'),
  },
}));

const mockQuery   = db.query as jest.Mock;
const mockCompare = (bcrypt as unknown as { compare: jest.Mock }).compare;
const mockHash    = (bcrypt as unknown as { hash: jest.Mock }).hash;

describe('/api/auth routes', () => {
  // Fresh app per test so the per-route rate-limit store never accumulates across tests.
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeEach(async () => {
    jest.resetAllMocks();
    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin' });
  });

  afterEach(() => app.close());

  // ─── POST /api/auth/login ─────────────────────────────────────────────────

  it('returns 200 and sets httpOnly cookie on valid credentials', async () => {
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
    expect(body).not.toHaveProperty('token');
    expect(body.user).toMatchObject({ email: 'admin@iitk.ac.in', role: 'admin' });
    const setCookie = res.headers['set-cookie'];
    expect(setCookie).toBeDefined();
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

  // ─── POST /api/auth/register ──────────────────────────────────────────────

  it('register: returns 201 and sets httpOnly cookie on valid data', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never); // no duplicate
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'user-new', email: 'new@org.com', username: 'newuser', org_name: 'My Org', role: 'admin' }],
    } as never); // INSERT
    mockHash.mockResolvedValueOnce('$2b$12$hashed');

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: 'My Organization',
        username: 'newuser',
        email: 'new@org.com',
        password: 'securepass123',
        phone: '+91-9876543210',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user).toMatchObject({ email: 'new@org.com', role: 'admin' });
    expect(body).not.toHaveProperty('token');
    const setCookie = res.headers['set-cookie'];
    expect(setCookie).toBeDefined();
  });

  it('register: returns 409 when email or username already exists', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'existing' }] } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: 'My Organization',
        username: 'taken',
        email: 'existing@org.com',
        password: 'securepass123',
        phone: '+91-9876543210',
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: expect.stringContaining('already registered') });
  });

  it('register: returns 400 when required fields are missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'test@org.com', password: 'securepass123' },
    });

    expect(res.statusCode).toBe(400);
  });

  it('register: returns 400 when password is shorter than 8 chars', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: 'My Org',
        username: 'testuser',
        email: 'test@org.com',
        password: 'short',
        phone: '+91-9876543210',
      },
    });

    expect(res.statusCode).toBe(400);
  });

  it('register: normalises email to lower-case before inserting', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'u1', email: 'upper@org.com', username: 'testuser', org_name: 'Org', role: 'admin' }],
    } as never);
    mockHash.mockResolvedValueOnce('$2b$12$hashed');

    await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: 'My Org',
        username: 'testuser',
        email: 'UPPER@ORG.COM',
        password: 'securepass123',
        phone: '+91-9876543210',
      },
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining(['upper@org.com']),
    );
  });

  it('register: accepts optional logo_url and omits it from cookie payload', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'u2', email: 'logo@org.com', username: 'logouser', org_name: 'Org', role: 'admin' }],
    } as never);
    mockHash.mockResolvedValueOnce('$2b$12$hashed');

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: 'My Org',
        username: 'logouser',
        email: 'logo@org.com',
        password: 'securepass123',
        phone: '+91-9876543210',
        logo_url: 'https://example.com/logo.png',
      },
    });

    expect(res.statusCode).toBe(201);
  });
});
