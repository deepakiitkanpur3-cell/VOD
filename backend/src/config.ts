import 'dotenv/config';

export const config = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? '0.0.0.0',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 5432),
    database: process.env.DB_NAME ?? 'vod',
    user: process.env.DB_USER ?? 'vodadmin',
    password: process.env.DB_PASSWORD ?? 'vod_dev_2026',
  },
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  maxFileSizeBytes: 10 * 1024 * 1024 * 1024, // 10 GB
  maxThumbnailSizeBytes: 5 * 1024 * 1024, // 5 MB
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
};
