import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';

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
    hashSync: jest.fn().mockReturnValue('$2b$12$dummy'),
    hash: jest.fn().mockResolvedValue('$2b$12$hashed'),
  },
}));

const mockQuery = db.query as jest.Mock;
const mockHash = (bcrypt as unknown as { hash: jest.Mock }).hash;

const ORG_ID = 'org-1';

describe('/api/users routes', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let adminToken: string;
  let operatorToken: string;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockHash.mockResolvedValue('$2b$12$hashed');
    app = await buildApp({ logger: false });
    adminToken = app.jwt.sign({ sub: 'admin-uuid', email: 'admin@iitk.ac.in', role: 'admin', org_id: ORG_ID });
    operatorToken = app.jwt.sign({ sub: 'op-uuid', email: 'op@iitk.ac.in', role: 'operator', org_id: ORG_ID });
  });

  afterEach(() => app.close());

  // ─── GET /api/users ──────────────────────────────────────────────────────

  it('returns 401 when no auth cookie is present', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/users' });
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 for non-admin users', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { Cookie: `vod_token=${operatorToken}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: 'Admin access required' });
  });

  it('returns the user list for admin', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 'a1', email: 'admin@iitk.ac.in', role: 'admin', created_at: '2026-06-22T00:00:00Z' },
        { id: 'b2', email: 'staff@iitk.ac.in', role: 'operator', created_at: '2026-06-23T00:00:00Z' },
      ],
    } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({ email: 'admin@iitk.ac.in', role: 'admin' });
    expect(body[0]).not.toHaveProperty('password_hash');
  });

  it('scopes the user list query to the caller\'s org_id', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    await app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}` },
    });

    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('org_id'),
      [ORG_ID]
    );
  });

  // ─── POST /api/users ─────────────────────────────────────────────────────

  it('returns 401 when no auth cookie is present (create)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'Password123!' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 for non-admin users (create)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${operatorToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'Password123!' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('returns 400 when password is too short', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'short' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when email is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { password: 'Password123!' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 409 when email already exists', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'existing' }] } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'admin@iitk.ac.in', password: 'Password123!' },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'Email already registered' });
  });

  it('creates a user and returns 201 with user object (no password_hash)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({
        rows: [{ id: 'new-uuid', email: 'new@iitk.ac.in', role: 'admin', created_at: '2026-06-23T00:00:00Z' }],
      } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'Password123!', role: 'admin' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ email: 'new@iitk.ac.in', role: 'admin' });
    expect(body).not.toHaveProperty('password_hash');
    expect(mockHash).toHaveBeenCalledWith('Password123!', 12);
  });

  it('normalises email to lower-case before inserting', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({
        rows: [{ id: 'x', email: 'upper@iitk.ac.in', role: 'admin', created_at: '' }],
      } as never);

    await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'UPPER@IITK.AC.IN', password: 'Password123!' },
    });

    expect(mockQuery).toHaveBeenNthCalledWith(
      1, expect.any(String), ['upper@iitk.ac.in']
    );
  });

  it('defaults role to admin when role is omitted', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({
        rows: [{ id: 'x', email: 'new@iitk.ac.in', role: 'admin', created_at: '' }],
      } as never);

    await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'Password123!' },
    });

    expect(mockQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('INSERT INTO users'),
      ['new@iitk.ac.in', '$2b$12$hashed', 'admin', ORG_ID]
    );
  });

  it('new users join the inviting admin\'s org_id', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({
        rows: [{ id: 'x', email: 'new@iitk.ac.in', role: 'admin', created_at: '' }],
      } as never);

    await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { Cookie: `vod_token=${adminToken}`, 'Content-Type': 'application/json' },
      payload: { email: 'new@iitk.ac.in', password: 'Password123!' },
    });

    expect(mockQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('org_id'),
      expect.arrayContaining([ORG_ID])
    );
  });
});
