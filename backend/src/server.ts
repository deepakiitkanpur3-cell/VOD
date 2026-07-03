import { buildApp } from './app';
import { config } from './config';
import { sweepOrphanedUploads } from './routes/upload';

const ORPHAN_SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly

async function start() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.startsWith('dev-jwt-secret')) {
    throw new Error(
      'JWT_SECRET must be changed from the development default. ' +
      'Generate one with: openssl rand -hex 64'
    );
  }
  if (process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }

  if (!process.env.REDIS_URL) {
    throw new Error(
      'REDIS_URL is required. Add it to .env: REDIS_URL=redis://localhost:6379'
    );
  }

  // config.ts falls back to hardcoded dev defaults for these if unset — that's
  // convenient for local dev but means a misconfigured deploy would silently
  // start against whatever those defaults happen to reach. Require them to be
  // explicitly set in every environment; only hard-reject known
  // default/placeholder values in production, so today's dev .env (which does
  // use the config.ts default as its real local password) keeps working.
  if (!process.env.DB_USER || !process.env.DB_PASSWORD) {
    throw new Error(
      'DB_USER and DB_PASSWORD are required. Add them to .env.'
    );
  }
  const KNOWN_DEFAULT_DB_PASSWORDS = ['vod_dev_2026', 'your-db-password', 'postgres', 'password'];
  if (
    process.env.NODE_ENV === 'production' &&
    KNOWN_DEFAULT_DB_PASSWORDS.includes(process.env.DB_PASSWORD)
  ) {
    throw new Error(
      'DB_PASSWORD is set to a known default/placeholder value. ' +
      'Set a real production database password in .env.'
    );
  }

  const app = await buildApp();
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  // Registered here (not inside buildApp()) so tests that call buildApp()
  // directly never spin up a background timer.
  setInterval(() => {
    sweepOrphanedUploads(app.log).catch((err) => app.log.error({ err }, 'orphan sweep failed'));
  }, ORPHAN_SWEEP_INTERVAL_MS).unref();
}

start();
