import Redis from 'ioredis';

// REDIS_URL is validated by the startup guard in server.ts before this module is active.
export const redis = new Redis(process.env.REDIS_URL!);

// Dedicated connection for @fastify/rate-limit, deliberately not the client above.
// The limiter must fail *open*: with enableOfflineQueue=false a command issued
// while Redis is down rejects immediately, which @fastify/rate-limit's default
// skipOnError:true turns into "allow the request" rather than hanging it on a
// queued command. The main client keeps the offline queue, because upload-session
// and view-throttle writes do want to buffer through a short blip instead of failing.
export const rateLimitRedis = new Redis(process.env.REDIS_URL!, { enableOfflineQueue: false });
