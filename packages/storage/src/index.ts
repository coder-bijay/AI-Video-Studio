import { DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash, randomUUID } from 'node:crypto';

export interface StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /**
   * Endpoint browsers use for signed URLs (e.g. https://files.example.com) when the service
   * endpoint is only reachable inside a private network. Defaults to `endpoint`.
   */
  publicEndpoint?: string;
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

/** Owner ids are cuids; anything else (empty, '/', '..') is refused by deleteOwnerPrefix. */
export const OWNER_ID_RE = /^[a-z0-9]{20,40}$/;

export const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

export class ObjectStorage {
  private s3: S3Client;
  /** Signs browser-facing URLs against the public endpoint; never used for requests. */
  private signer: S3Client;
  constructor(private readonly cfg: StorageConfig) {
    const client = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: cfg.region,
        forcePathStyle: true,
        credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      });
    this.s3 = client(cfg.endpoint);
    this.signer = cfg.publicEndpoint && cfg.publicEndpoint !== cfg.endpoint ? client(cfg.publicEndpoint) : this.s3;
  }

  keyFor(ownerId: string, projectId: string, ext: string) {
    return `${ownerId}/${projectId}/${randomUUID()}.${ext.replace(/[^a-z0-9]/gi, '')}`;
  }

  /** Signed PUT for a browser upload (public endpoint). */
  uploadUrl(key: string, contentType: string, expiresIn = 900) {
    return getSignedUrl(this.signer, new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, ContentType: contentType }), { expiresIn });
  }

  /** Signed GET for a browser (public endpoint). */
  downloadUrl(key: string, expiresIn = 900, opts: { filename?: string } = {}) {
    // A filename makes the browser save the file instead of playing it: an ASCII name for old
    // browsers plus the full UTF-8 name (RFC 6266 filename*), so titles in any script survive.
    const disposition = opts.filename ? { ResponseContentDisposition: attachmentDisposition(opts.filename) } : {};
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key, ...disposition }), { expiresIn });
  }

  /** Signed GET for a service inside the private network (service endpoint). */
  internalDownloadUrl(key: string, expiresIn = 900) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }), { expiresIn });
  }

  async getBuffer(key: string): Promise<Buffer> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }

  /** Streams an object (internal endpoint), e.g. to the malware scanner, without buffering it whole. */
  async getStream(key: string): Promise<AsyncIterable<Uint8Array>> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    if (!r.Body) throw new Error('Object has no body');
    return r.Body as unknown as AsyncIterable<Uint8Array>;
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType }));
    return { key, checksum: sha256(body), size: body.length };
  }

  /**
   * Deletes every object under one owner's prefix (all keys are `<ownerId>/...`, see keyFor).
   * Only an owner prefix is accepted, so a bad argument can never empty the bucket.
   * Idempotent; returns how many objects were deleted.
   */
  async deleteOwnerPrefix(ownerId: string): Promise<number> {
    if (!OWNER_ID_RE.test(ownerId)) throw new Error('Refusing to delete: not an owner id');
    const Prefix = `${ownerId}/`;
    let deleted = 0;
    let ContinuationToken: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.cfg.bucket, Prefix, ContinuationToken, MaxKeys: 1000 }));
      const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => Boolean(k?.startsWith(Prefix)));
      if (keys.length) {
        const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.cfg.bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
        if (r.Errors?.length) throw new Error(`Could not delete ${r.Errors.length} object(s) under the owner prefix`);
        deleted += keys.length;
      }
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
    return deleted;
  }

  /**
   * Deletes the given keys, all of which must sit under this owner's prefix (refused otherwise,
   * so one owner's call can never touch another owner's files). Idempotent; returns the count.
   */
  async deleteKeys(ownerId: string, keys: string[]): Promise<number> {
    if (!OWNER_ID_RE.test(ownerId)) throw new Error('Refusing to delete: not an owner id');
    const unique = [...new Set(keys)];
    if (unique.some((k) => !k.startsWith(`${ownerId}/`) || k.includes('..'))) throw new Error("Refusing to delete: a key is outside the owner's prefix");
    for (let i = 0; i < unique.length; i += 1000) {
      const batch = unique.slice(i, i + 1000);
      const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.cfg.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
      if (r.Errors?.length) throw new Error(`Could not delete ${r.Errors.length} file(s)`);
    }
    return unique.length;
  }

  /** Idempotent: deleting a key that does not exist succeeds. */
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}

/** `attachment; filename="ascii"; filename*=UTF-8''full` for a download name (header-safe). */
export function attachmentDisposition(filename: string): string {
  // Control characters, quotes and slashes would break the header or the path: each becomes "-".
  const full = [...filename]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || c === '"' || c === '\\' || c === '/' ? '-' : c))
    .join('')
    .replace(/-{2,}/g, '-')
    .slice(0, 160);
  const ascii = full
    .replace(/[^\w.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 120);
  const fallback = !ascii || ascii.startsWith('rev') || ascii.startsWith('.') ? `video-${ascii}` : ascii;
  if (full === fallback) return `attachment; filename="${fallback}"`;
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(full).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
