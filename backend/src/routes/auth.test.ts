import { buildApp } from '../app';
import { db } from '../db/client';
import bcrypt from 'bcryptjs';
import { redis } from '../lib/redis';

jest.mock('../db/client', () => ({
  db: { query: jest.fn(), connect: jest.fn() },
}));

jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: {
    compare: jest.fn(),
    hash:    jest.fn(),
    hashSync: jest.fn().mockReturnValue('$2b$12$abcdefghijklmnopqrstuuEJUYwBxQ.K1IIgTd/h44P/Fj6U7jxe'),
  },
}));

jest.mock('../lib/redis', () => ({
  redis: {
    set:  jest.fn(),
    get:  jest.fn(),
    del:  jest.fn(),
    scan: jest.fn(),
  },
}));

const mockQuery   = db.query as jest.Mock;
const mockConnect = db.connect as jest.Mock;
const mockCompare = (bcrypt as unknown as { compare: jest.Mock }).compare;
const mockHash    = (bcrypt as unknown as { hash: jest.Mock }).hash;
const mockRedisSet  = redis.set  as jest.Mock;
const mockRedisGet  = redis.get  as jest.Mock;
const mockRedisDel  = redis.del  as jest.Mock;
const mockRedisScan = redis.scan as jest.Mock;

// POST /register runs its org+user inserts on a checked-out transaction
// client (db.connect()), not the shared pool — this builds that mock client
// so BEGIN / set_config(app.rls_bypass) / INSERT organizations / INSERT users
// / COMMIT resolve in order. The set_config call is the RLS escape hatch
// (migrations/000010) letting this transaction's INSERT INTO users satisfy
// WITH CHECK for a brand-new org no session context matches yet.
function mockRegisterTransaction(userRow: Record<string, unknown>, orgId = 'org-new') {
  const clientQuery = jest.fn()
    .mockResolvedValueOnce(undefined)              // BEGIN
    .mockResolvedValueOnce(undefined)              // SELECT set_config('app.rls_bypass', ...)
    .mockResolvedValueOnce({ rows: [{ id: orgId }] }) // INSERT INTO organizations
    .mockResolvedValueOnce({ rows: [userRow] })     // INSERT INTO users
    .mockResolvedValueOnce(undefined);              // COMMIT
  const client = { query: clientQuery, release: jest.fn() };
  mockConnect.mockResolvedValueOnce(client);
  return client;
}

describe('/api/auth routes', () => {
  // Fresh app per test so the per-route rate-limit store never accumulates across tests.
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeEach(async () => {
    jest.resetAllMocks();
    // Safe defaults after reset so redis calls in production paths don't throw
    mockRedisSet.mockResolvedValue('OK');
    mockRedisGet.mockResolvedValue(null);
    mockRedisDel.mockResolvedValue(1);
    // scanKeys() loops until cursor is '0' — a single ['0', []] resolves immediately
    mockRedisScan.mockResolvedValue(['0', []]);

    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: 'org-1' });
  });

  afterEach(() => app.close());

  // ─── POST /api/auth/login ─────────────────────────────────────────────────

  it('returns 200 and sets both httpOnly cookies on valid credentials', async () => {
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
    const cookies = res.headers['set-cookie'] as string[];
    expect(cookies.some(c => c.startsWith('vod_token='))).toBe(true);
    expect(cookies.some(c => c.startsWith('vod_refresh='))).toBe(true);
    expect(mockRedisSet).toHaveBeenCalledTimes(1);
    expect(mockRedisSet.mock.calls[0][0]).toMatch(/^refresh:user-1:/);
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
    expect(mockRedisSet).not.toHaveBeenCalled();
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
    expect(mockRedisSet).not.toHaveBeenCalled();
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

  it('register: returns 201 and sets both httpOnly cookies on valid data', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] } as never); // no duplicate
    mockRegisterTransaction({
      id: 'user-new', email: 'new@org.com', username: 'newuser', org_name: 'My Org', role: 'admin', org_id: 'org-new',
    });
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
    const cookies = res.headers['set-cookie'] as string[];
    expect(cookies.some(c => c.startsWith('vod_token='))).toBe(true);
    expect(cookies.some(c => c.startsWith('vod_refresh='))).toBe(true);
    expect(mockRedisSet).toHaveBeenCalledTimes(1);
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
    mockRegisterTransaction({
      id: 'u1', email: 'upper@org.com', username: 'testuser', org_name: 'Org', role: 'admin', org_id: 'org-new',
    });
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
    mockRegisterTransaction({
      id: 'u2', email: 'logo@org.com', username: 'logouser', org_name: 'Org', role: 'admin', org_id: 'org-new',
    });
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

  // ─── POST /api/auth/refresh ──────────────────────────────────────────────

  it('refresh: returns 401 when vod_refresh cookie is absent', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'No refresh token' });
  });

  it('refresh: returns 401 when the refresh token has an invalid signature', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: 'vod_refresh=invalid.token.here' },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'Invalid refresh token' });
  });

  it('refresh: returns 401 when the token is not found in Redis (already used)', async () => {
    const tokenId = 'test-token-id-abc';
    const refreshToken = app.jwt.sign({ sub: 'user-1', tokenId }, { expiresIn: '7d' });
    // redis.get returns null (default) → replay attack path

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: `vod_refresh=${refreshToken}` },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'Refresh token expired or already used' });
    expect(mockRedisScan).toHaveBeenCalledWith('0', 'MATCH', 'refresh:user-1:*', 'COUNT', 100);
  });

  it('refresh: paginates through multiple SCAN cursors and deletes every key found', async () => {
    const tokenId = 'test-token-id-multi';
    const refreshToken = app.jwt.sign({ sub: 'user-1', tokenId }, { expiresIn: '7d' });

    // Two-page SCAN result — the loop must follow the cursor until it's '0'
    mockRedisScan
      .mockResolvedValueOnce(['17', ['refresh:user-1:a']])
      .mockResolvedValueOnce(['0', ['refresh:user-1:b']]);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: `vod_refresh=${refreshToken}` },
    });

    expect(res.statusCode).toBe(401);
    expect(mockRedisScan).toHaveBeenCalledTimes(2);
    expect(mockRedisScan).toHaveBeenNthCalledWith(2, '17', 'MATCH', 'refresh:user-1:*', 'COUNT', 100);
    expect(mockRedisDel).toHaveBeenCalledWith('refresh:user-1:a', 'refresh:user-1:b');
  });

  it('refresh: rotates both cookies and returns 200 on valid token', async () => {
    const tokenId = 'valid-token-id-xyz';
    const refreshToken = app.jwt.sign({ sub: 'user-1', tokenId }, { expiresIn: '7d' });

    // Redis returns stored entry for this token
    mockRedisGet.mockResolvedValueOnce(
      JSON.stringify({ userId: 'user-1', issuedAt: Date.now() })
    );
    // DB returns user data for fresh claims
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'user-1', email: 'admin@iitk.ac.in', role: 'admin' }],
    } as never);

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: `vod_refresh=${refreshToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });

    const cookies = res.headers['set-cookie'] as string[];
    expect(cookies.some(c => c.startsWith('vod_token='))).toBe(true);
    expect(cookies.some(c => c.startsWith('vod_refresh='))).toBe(true);

    // Old key was deleted
    expect(mockRedisDel).toHaveBeenCalledWith(`refresh:user-1:${tokenId}`);
    // New key was stored
    expect(mockRedisSet).toHaveBeenCalledTimes(1);
    expect(mockRedisSet.mock.calls[0][0]).toMatch(/^refresh:user-1:/);
    expect(mockRedisSet.mock.calls[0][0]).not.toContain(tokenId); // new UUID, not the old one
  });

  it('refresh: returns 401 when the user no longer exists in the DB', async () => {
    const tokenId = 'another-token-id';
    const refreshToken = app.jwt.sign({ sub: 'deleted-user', tokenId }, { expiresIn: '7d' });

    mockRedisGet.mockResolvedValueOnce(
      JSON.stringify({ userId: 'deleted-user', issuedAt: Date.now() })
    );
    mockQuery.mockResolvedValueOnce({ rows: [] } as never); // user deleted from DB

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: `vod_refresh=${refreshToken}` },
    });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'User not found' });
  });

  // ─── POST /api/auth/logout ──────────────────────────────────────────────

  it('logout: clears both vod_token and vod_refresh cookies', async () => {
    const tokenId = 'logout-token-id';
    const refreshToken = app.jwt.sign({ sub: 'user-1', tokenId }, { expiresIn: '7d' });

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: `vod_token=sometoken; vod_refresh=${refreshToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });

    const cookies = res.headers['set-cookie'] as string[];
    // clearCookie sets an empty value followed immediately by ; (Expires in the past)
    expect(cookies.some(c => /^vod_token=;/.test(c))).toBe(true);
    expect(cookies.some(c => /^vod_refresh=;/.test(c))).toBe(true);

    // Redis key for the refresh token should be deleted
    expect(mockRedisDel).toHaveBeenCalledWith(`refresh:user-1:${tokenId}`);
  });

  it('logout: succeeds even when no refresh cookie is present', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });
});
