import { FastifyInstance } from 'fastify';
import { pipeline } from 'stream/promises';
import { createWriteStream, mkdirSync } from 'fs';
import { unlink } from 'fs/promises';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { db } from '../db/client';

const ALLOWED_MIME = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
]);

export async function uploadRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // POST /api/videos/:id/upload
  app.post<{ Params: { id: string } }>('/:id/upload', async (request, reply) => {
    const { id } = request.params;

    const { rows } = await db.query(
      'SELECT id, status FROM videos WHERE id = $1',
      [id]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
    if (rows[0].status !== 'pending') {
      return reply.status(409).send({ error: 'File already uploaded for this video' });
    }

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: 'No file provided' });

    if (!ALLOWED_MIME.has(data.mimetype)) {
      return reply.status(415).send({
        error: `File type "${data.mimetype}" is not allowed. Use MP4, MOV, MKV, or WebM.`,
      });
    }

    mkdirSync(config.uploadDir, { recursive: true });
    const ext = extname(data.filename) || '.mp4';
    const filename = `${randomUUID()}${ext}`;
    const filePath = join(config.uploadDir, filename);

    let fileSize = 0;
    data.file.on('data', (chunk: Buffer) => { fileSize += chunk.length; });

    try {
      await pipeline(data.file, createWriteStream(filePath));
    } catch {
      await unlink(filePath).catch(() => {});
      return reply.status(500).send({ error: 'File write failed' });
    }

    if (fileSize > config.maxFileSizeBytes) {
      await unlink(filePath).catch(() => {});
      return reply.status(413).send({ error: 'File exceeds the 10 GB limit' });
    }

    const { rows: updated } = await db.query(
      `UPDATE videos
       SET file_path = $1, file_size_bytes = $2, original_filename = $3,
           status = 'ready'
       WHERE id = $4
       RETURNING *`,
      [filePath, fileSize, data.filename, id]
    );

    return reply.send(updated[0]);
  });
}
