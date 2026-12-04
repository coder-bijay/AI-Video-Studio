import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash, randomUUID } from 'node:crypto';

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export const ALLOWED_UPLOAD_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/wav', 'video/mp4', 'text/vtt']);
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/** Magic-number check so a renamed file can't pass as media. */
export function sniffMime(head: Buffer): string | null {
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8) return 'image/jpeg';
  if (head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WAVE') return 'audio/wav';
  if (head.subarray(4, 8).toString() === 'ftyp') return 'video/mp4';
  if (head.subarray(0, 3).toString() === 'ID3' || (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (head.subarray(0, 6).toString() === 'WEBVTT') return 'text/vtt';
  return null;
}

export const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

export class ObjectStorage {
  private s3: S3Client;
  constructor(private readonly cfg: StorageConfig) {
    this.s3 = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: true,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }

  keyFor(ownerId: string, projectId: string, ext: string) {
    return `${ownerId}/${projectId}/${randomUUID()}.${ext.replace(/[^a-z0-9]/gi, '')}`;
  }

  uploadUrl(key: string, contentType: string, expiresIn = 900) {
    return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, ContentType: contentType }), { expiresIn });
  }

  downloadUrl(key: string, expiresIn = 900) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }), { expiresIn });
  }

  async getBuffer(key: string): Promise<Buffer> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType }));
    return { key, checksum: sha256(body), size: body.length };
  }

  /** Idempotent: deleting a key that does not exist succeeds. */
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}
