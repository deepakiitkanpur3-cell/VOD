const ALL_VARS = [
  'PORT',
  'HOST',
  'JWT_SECRET',
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_USER',
  'DB_PASSWORD',
  'UPLOAD_DIR',
  'FRONTEND_URL',
];

describe('config', () => {
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = {};
    for (const key of ALL_VARS) {
      savedEnv[key] = process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it('uses hard-coded defaults when env vars are not set', () => {
    // Delete all vars so the ?? fallback is taken
    for (const key of ALL_VARS) delete process.env[key];

    // Use an isolated module registry with a no-op dotenv mock so .env is not reloaded
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let cfg: any;
    jest.isolateModules(() => {
      jest.doMock('dotenv/config', () => ({}));
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      cfg = require('./config').config;
    });

    expect(cfg.port).toBe(4000);
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.jwtSecret).toBe('dev-jwt-secret-change-in-prod');
    expect(cfg.db.host).toBe('localhost');
    expect(cfg.db.port).toBe(5432);
    expect(cfg.db.database).toBe('vod');
    expect(cfg.db.user).toBe('vodadmin');
    expect(cfg.db.password).toBe('vod_dev_2026');
    expect(cfg.uploadDir).toBe('./uploads');
    expect(cfg.frontendUrl).toBe('http://localhost:3000');
  });

  it('uses environment variable values when set', () => {
    process.env.PORT = '5000';
    process.env.HOST = '127.0.0.1';
    process.env.JWT_SECRET = 'my-test-secret';
    process.env.DB_HOST = 'db.example.com';
    process.env.DB_PORT = '5433';
    process.env.DB_NAME = 'testdb';
    process.env.DB_USER = 'testuser';
    process.env.DB_PASSWORD = 'testpass';
    process.env.UPLOAD_DIR = '/tmp/uploads';
    process.env.FRONTEND_URL = 'https://example.com';

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let cfg: any;
    jest.isolateModules(() => {
      jest.doMock('dotenv/config', () => ({}));
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      cfg = require('./config').config;
    });

    expect(cfg.port).toBe(5000);
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.jwtSecret).toBe('my-test-secret');
    expect(cfg.db.host).toBe('db.example.com');
    expect(cfg.db.port).toBe(5433);
    expect(cfg.db.database).toBe('testdb');
    expect(cfg.db.user).toBe('testuser');
    expect(cfg.db.password).toBe('testpass');
    expect(cfg.uploadDir).toBe('/tmp/uploads');
    expect(cfg.frontendUrl).toBe('https://example.com');
  });
});
