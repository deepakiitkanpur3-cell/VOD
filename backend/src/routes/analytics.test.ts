import { buildApp } from '../app';
import { db } from '../db/client';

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

const mockQuery = db.query as jest.Mock;
const ORG_ID = 'org-1';
const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

// These tests cover only the org-scoping behavior added 2026-07-03 — there is
// no pre-existing analytics.test.ts to extend, and full route coverage is out
// of scope for this pass.
describe('/api/analytics org scoping', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: ORG_ID });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  it('GET /api/analytics scopes all four aggregate queries to the caller\'s org_id', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ total: '0', ready: '0', transcoding: '0', pending: '0', storage_bytes: '0', dept_count: '0' }],
    } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/analytics',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(4);
    for (const call of mockQuery.mock.calls) {
      expect(call[0]).toEqual(expect.stringContaining('org_id'));
      expect(call[1]).toEqual([ORG_ID]);
    }
  });

  it('GET /api/analytics/watch-time scopes all three queries to the caller\'s org_id', async () => {
    mockQuery.mockResolvedValue({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: '/api/analytics/watch-time',
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    for (const call of mockQuery.mock.calls) {
      expect(call[0]).toEqual(expect.stringContaining('org_id'));
      expect(call[1]).toEqual([ORG_ID]);
    }
  });

  it('GET /api/analytics/watch-time/:videoId returns 404 for a video in another org', async () => {
    // Org-scoped existence check finds nothing for a foreign-org video ID
    mockQuery.mockResolvedValueOnce({ rows: [] } as never);

    const res = await app.inject({
      method: 'GET',
      url: `/api/analytics/watch-time/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(404);
    expect(mockQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('org_id'),
      [VALID_UUID, ORG_ID]
    );
  });

  it('GET /api/analytics/watch-time/:videoId returns data for a same-org video', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: VALID_UUID }] } as never); // org check
    mockQuery.mockResolvedValueOnce({ rows: [] } as never); // weekly
    mockQuery.mockResolvedValueOnce({ rows: [{ count: '3' }] } as never); // total

    const res = await app.inject({
      method: 'GET',
      url: `/api/analytics/watch-time/${VALID_UUID}`,
      headers: { authorization: `Bearer ${authToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ totalViews: 3 });
  });
});
