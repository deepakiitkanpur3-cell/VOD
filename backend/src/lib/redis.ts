import Redis from 'ioredis';

// REDIS_URL is validated by the startup guard in server.ts before this module is active.
export const redis = new Redis(process.env.REDIS_URL!);
