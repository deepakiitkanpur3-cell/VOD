import Fastify, { FastifyRequest, FastifyReply, FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { config } from './config';
import { authRoutes } from './routes/auth';
import { videoRoutes } from './routes/videos';
import { uploadRoutes } from './routes/upload';

export async function buildApp(opts: Pick<FastifyServerOptions, 'logger'> = {}) {
  const app = Fastify({ logger: opts.logger ?? true });

  // Security headers (SSDLC)
  await app.register(helmet);

  // CORS — only allow the frontend origin
  await app.register(cors, {
    origin: config.frontendUrl,
    credentials: true,
  });

  // Global rate limit — tighter per-route limits can be added as needed
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });

  // JWT
  await app.register(jwt, { secret: config.jwtSecret });
  app.decorate(
    'authenticate',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        await request.jwtVerify();
      } catch (err) {
        reply.send(err);
      }
    }
  );

  // Multipart / file uploads (10 GB hard ceiling)
  await app.register(multipart, {
    limits: { fileSize: config.maxFileSizeBytes, files: 1 },
  });

  // Routes
  await app.register(authRoutes,  { prefix: '/api/auth' });
  await app.register(videoRoutes, { prefix: '/api/videos' });
  await app.register(uploadRoutes, { prefix: '/api/videos' });

  app.get('/health', async () => ({ status: 'ok' }));

  return app;
}
