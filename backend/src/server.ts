import { buildApp } from './app';
import { config } from './config';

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

  const app = await buildApp();
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
