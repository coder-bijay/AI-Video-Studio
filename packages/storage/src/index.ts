import { createHash, randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface StorageConfig {
  endpoint?: string | undefined;
  /** Host browsers reach; signed URLs are issued for it. Defaults to `endpoint`. */
  publicEndpoint?: string | undefined;
  region: string;
  /** Bucket and keys may be missing: storage is then "not set up" and every call says so. */
  bucket?: string | undefined;
  accessKeyId?: string | undefined;
  secretAccessKey?: string | undefined;
  forcePathStyle?: boolean;
}

/** Storage calls made before a bucket and keys are configured. Safe to show. */
export class StorageNotConfiguredError extends Error {
  constructor() {
    super('File storage is not set up yet: add the S3_* settings, then redeploy');
    this.name = 'StorageNotConfiguredError';
  }
}

/** Signed URL lifetime defaults: short-lived, private bucket (PRD §15). */
export const DEFAULT_UPLOAD_TTL_SEC = 15 * 60;
export const DEFAULT_DOWNLOAD_TTL_SEC = 10 * 60;

export class ObjectStorage {
  readonly client: S3Client;
  /** Signs URLs for the public endpoint; signing is local, it never connects. */
  private readonly signer: S3Client;
  readonly bucket: string;
  /** False until a bucket and keys are configured; then every call throws StorageNotConfiguredError. */
  readonly configured: boolean;

  constructor(cfg: StorageConfig) {
    this.configured = !!(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
    this.bucket = cfg.bucket ?? '';
    const make = (endpoint: string | undefined) =>
      new S3Client({
        region: cfg.region,
        endpoint,
        forcePathStyle: cfg.forcePathStyle ?? true,
        credentials: {
          accessKeyId: cfg.accessKeyId ?? '',
          secretAccessKey: cfg.secretAccessKey ?? '',
        },
      });
    this.client = make(cfg.endpoint);
    this.signer = cfg.publicEndpoint ? make(cfg.publicEndpoint) : this.client;
  }

  private ready(): void {
    if (!this.configured) throw new StorageNotConfiguredError();
  }

  async ensureBucket(): Promise<void> {
    this.ready();
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  async isHealthy(): Promise<boolean> {
    if (!this.configured) return false;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch {
      return false;
    }
  }

  presignUpload(
    key: string,
    contentType: string,
    maxTtlSec = DEFAULT_UPLOAD_TTL_SEC,
  ): Promise<string> {
    this.ready();
    return getSignedUrl(
      this.signer,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      { expiresIn: maxTtlSec },
    );
  }

  /** `filename` makes the browser download rather than display (used for originals). */
  presignDownload(
    key: string,
    ttlSec = DEFAULT_DOWNLOAD_TTL_SEC,
    filename?: string,
  ): Promise<string> {
    this.ready();
    return getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: filename
          ? `attachment; filename="${filename.replace(/[^\w.\- ]/g, '_')}"`
          : undefined,
      }),
      { expiresIn: ttlSec },
    );
  }

  async put(
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
  ): Promise<{ checksum: string }> {
    this.ready();
    const checksum = sha256(body);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: { sha256: checksum },
      }),
    );
    return { checksum };
  }

  async head(key: string): Promise<{ size: number; contentType: string | undefined } | null> {
    this.ready();
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType };
    } catch {
      return null;
    }
  }

  async getBytes(key: string): Promise<Uint8Array> {
    this.ready();
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!r.Body) throw new Error(`Empty object body: ${key}`);
    return r.Body.transformToByteArray();
  }

  /** SHA-256 (hex) of a stored object, streamed so large videos are not held in memory. */
  async sha256(key: string): Promise<string> {
    this.ready();
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!r.Body) throw new Error(`Empty object body: ${key}`);
    const hash = createHash('sha256');
    for await (const chunk of r.Body as AsyncIterable<Uint8Array>) hash.update(chunk);
    return hash.digest('hex');
  }

  /** First bytes of an object (for signature checks) without downloading all of it. */
  async getRange(key: string, length: number): Promise<Uint8Array> {
    this.ready();
    const r = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: `bytes=0-${String(length - 1)}`,
      }),
    );
    if (!r.Body) throw new Error(`Empty object body: ${key}`);
    return r.Body.transformToByteArray();
  }

  async delete(key: string): Promise<void> {
    this.ready();
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export function sha256(data: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** Owner-scoped object key: owners/{ownerId}/projects/{projectId}/{kind}/{uuid}{ext}. */
export function buildObjectKey(parts: {
  ownerId: string;
  projectId?: string | undefined;
  kind: string;
  extension?: string;
}): string {
  for (const seg of [parts.ownerId, parts.projectId, parts.kind].filter((s): s is string => !!s)) {
    if (!SAFE_SEGMENT.test(seg)) throw new Error(`Unsafe storage key segment: ${seg}`);
  }
  const ext = parts.extension ? `.${parts.extension.replace(/[^a-z0-9]/gi, '').toLowerCase()}` : '';
  const scope = parts.projectId ? `projects/${parts.projectId}/` : '';
  return `owners/${parts.ownerId}/${scope}${parts.kind}/${randomUUID()}${ext}`;
}
export * from './temp.js';
