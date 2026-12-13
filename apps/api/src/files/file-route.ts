import type { NextFunction, Request, Response } from 'express';
import { FILES_ROUTE, MAX_DATABASE_FILE_BYTES, type ObjectStorage, sha256 } from '@uvs/storage';

const safeName = (n: string) => n.replace(/[^\w.\- ]/g, '_');

/** One `bytes=a-b` range within `size`, or null for none or an unsatisfiable one. */
export function parseRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? [start, end] : null;
}

function readBody(req: Request, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > limit) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

/**
 * Files kept in the database (no S3 bucket set up), reached through signed, expiring links that
 * stand in for S3's signed URLs: GET/HEAD to read (with byte ranges for video seeking), PUT to
 * upload. The link is the only permission, as with S3, so it runs before the session and CSRF
 * guards; any origin may use it because the token, not a cookie, carries the access.
 */
export function fileRoute(storage: ObjectStorage) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!storage.servesFileLinks) {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') return void res.status(204).end();
    const token = decodeURIComponent(req.path.replace(/^\//, ''));
    const link = storage.verifyLink(token, req.method);
    if (!link)
      return void res
        .status(403)
        .json({ code: 'LINK_INVALID', message: 'This link has expired or is not valid' });
    try {
      if (req.method === 'PUT') {
        const type = (req.header('content-type') ?? '').split(';')[0]?.trim();
        if (link.ct && type !== link.ct)
          return void res
            .status(400)
            .json({ code: 'TYPE_MISMATCH', message: 'Wrong content type' });
        const body = await readBody(req, MAX_DATABASE_FILE_BYTES);
        if (!body)
          return void res.status(413).json({ code: 'TOO_LARGE', message: 'File is too large' });
        await storage.put(link.k, body, link.ct ?? type ?? 'application/octet-stream');
        res.setHeader('ETag', `"${sha256(body)}"`);
        return void res.status(200).end();
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return void res.status(405).end();
      const head = await storage.head(link.k);
      if (!head) return void res.status(404).json({ code: 'NOT_FOUND', message: 'File not found' });
      res.setHeader('Content-Type', head.contentType ?? 'application/octet-stream');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=300');
      if (link.fn)
        res.setHeader('Content-Disposition', `attachment; filename="${safeName(link.fn)}"`);
      const range = parseRange(req.header('range'), head.size);
      if (req.header('range') && !range) {
        res.setHeader('Content-Range', `bytes */${String(head.size)}`);
        return void res.status(416).end();
      }
      const [start, end] = range ?? [0, head.size - 1];
      res.setHeader('Content-Length', String(Math.max(0, end - start + 1)));
      if (range)
        res.setHeader(
          'Content-Range',
          `bytes ${String(start)}-${String(end)}/${String(head.size)}`,
        );
      res.status(range ? 206 : 200);
      if (req.method === 'HEAD') return void res.end();
      const { data } = await storage.fromDatabase(link.k);
      res.end(Buffer.from(data.buffer, data.byteOffset + start, end - start + 1));
    } catch (err) {
      next(err);
    }
  };
}

export { FILES_ROUTE };
