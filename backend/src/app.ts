import Fastify, { FastifyRequest, FastifyReply, FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { config } from './config';
import { rateLimitRedis } from './lib/redis';
import { authRoutes } from './routes/auth';
import { videoRoutes, streamRoutes } from './routes/videos';
import { uploadRoutes } from './routes/upload';
import { analyticsRoutes } from './routes/analytics';
import { userRoutes } from './routes/users';

export async function buildApp(opts: Pick<FastifyServerOptions, 'logger'> = {}) {
  const app = Fastify({ logger: opts.logger ?? true });

  // Security headers (SSDLC)
  await app.register(helmet);

  // CORS — allow the frontend origin with credentials so the httpOnly cookie is sent
  await app.register(cors, {
    origin: config.frontendUrl,
    credentials: true,
    // Explicit allowedHeaders so the preflight for chunk uploads (which carry
    // X-Upload-Id and X-Chunk-Index) is accepted — header reflection alone is
    // not reliable in all @fastify/cors versions.
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Upload-Id', 'X-Chunk-Index'],
  });

  // Global rate limit — tighter per-route limits override this as needed.
  //
  // Backed by Redis so counters are shared across processes. The default store is
  // in-memory and per-process, which quietly defeats the limiters that actually
  // matter: the 3-attempts-per-hour brute-force guard on login means 3×N attempts
  // across N instances, and a restart or redeploy resets every counter to zero.
  //
  // Tests keep the in-memory store — they mock lib/redis, and per-suite counter
  // isolation is what the existing rate-limit tests rely on.
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    ...(config.nodeEnv === 'test' ? {} : { redis: rateLimitRedis }),
  });

  // Cookie plugin must be registered before JWT so jwtVerify() can read the cookie
  await app.register(cookie);

  // JWT — reads from Authorization header, falls back to httpOnly cookie
  await app.register(jwt, {
    secret: config.jwtSecret,
    cookie: { cookieName: 'vod_token', signed: false },
  });

  app.decorate(
    'authenticate',
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        await request.jwtVerify();
      } catch (err) {
        return reply.send(err);
      }

      // Only a full access token may authenticate an API request. Media tokens
      // (purpose:'media') and refresh tokens ({sub, tokenId}) are signed with the
      // same secret, so a signature check alone would let either be replayed as a
      // session cookie — and a media token is designed to travel in a URL, where
      // it leaks into history, Referer and logs. Without this, that leaked token
      // would unlock the entire API.
      //
      // This invariant is also what lets FastifyJWT['user'] stay strictly typed:
      // nothing but an access token ever reaches request.user.
      const claims = request.user as {
        purpose?: string;
        email?: string;
        role?: string;
        org_id?: string;
      };
      if (claims.purpose || !claims.email || !claims.role || !claims.org_id) {
        return reply.status(401).send({ error: 'Unauthorized' });
      }
    }
  );

  // Multipart / file uploads (10 GB hard ceiling)
  await app.register(multipart, {
    limits: { fileSize: config.maxFileSizeBytes, files: 1 },
  });

  // Global error handler — prevents raw DB error codes and stack traces reaching the client
  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      app.log.error({ err: error, reqId: request.id }, 'unhandled error');
      return reply.status(500).send({ error: 'Internal server error' });
    }
    return reply.status(status).send({ error: error.message });
  });

  // Routes
  await app.register(authRoutes,     { prefix: '/api/auth' });
  await app.register(videoRoutes,    { prefix: '/api/videos' });
  await app.register(streamRoutes,   { prefix: '/api/videos' });
  await app.register(uploadRoutes,   { prefix: '/api/videos' });
  await app.register(analyticsRoutes, { prefix: '/api/analytics' });
  await app.register(userRoutes,      { prefix: '/api/users' });

  app.get('/health', async () => ({ status: 'ok' }));

  return app;
}
