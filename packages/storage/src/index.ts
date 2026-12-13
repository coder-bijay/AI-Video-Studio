import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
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
  /**
   * Used when no bucket is set up: files are kept in the database and served by the API at
   * `${publicBaseUrl}/api/v1/files/<signed token>`.
   */
  database?: DatabaseStorage | undefined;
}

/** File contents kept somewhere other than S3 (the StoredFile table). */
export interface FileStore {
  put(key: string, data: Uint8Array, contentType: string, sha256: string): Promise<void>;
  get(key: string): Promise<{ data: Uint8Array; contentType: string; sha256: string } | null>;
  head(key: string): Promise<{ size: number; contentType: string; sha256: string } | null>;
  delete(key: string): Promise<void>;
  ping(): Promise<boolean>;
}

export interface DatabaseStorage {
  store: FileStore;
  /** Signs file links. Without it, links cannot be made (workers that never hand out links). */
  signingSecret?: string | undefined;
  /** Where browsers reach the API, e.g. the backend's public address. */
  publicBaseUrl?: string | undefined;
}

/** Largest file kept in the database (the free database is about 1 GB in all). */
export const MAX_DATABASE_FILE_BYTES = 100 * 1024 * 1024;

/** Path the API serves database-kept files under (after the global prefix). */
export const FILES_ROUTE = '/api/v1/files/';

export interface FileLink {
  /** Object key. */
  k: string;
  /** GET or PUT. */
  m: 'GET' | 'PUT';
  /** Expiry, seconds since the epoch. */
  e: number;
  /** Content type an upload must have. */
  ct?: string;
  /** Download file name (attachment). */
  fn?: string;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const linkSig = (body: string, secret: string) =>
  createHmac('sha256', `file-links:${secret}`).update(body).digest('base64url');

/** A signed, expiring token for one file and one method. */
export function signFileLink(link: FileLink, secret: string): string {
  const body = b64url(JSON.stringify(link));
  return `${body}.${linkSig(body, secret)}`;
}

/** The link a token stands for, or null when it is forged, altered, expired or for another method. */
export function verifyFileLink(
  token: string,
  method: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): FileLink | null {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(linkSig(body, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let link: FileLink;
  try {
    link = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as FileLink;
  } catch {
    return null;
  }
  const m = method === 'HEAD' ? 'GET' : method;
  if (link.m !== m || typeof link.e !== 'number' || link.e < nowSec) return null;
  return link;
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
  /** False until a bucket and keys (or the database fallback) are set; until then calls throw StorageNotConfiguredError. */
  readonly configured: boolean;
  /** Where files live: an S3 bucket, the database (no bucket set up), or nowhere yet. */
  readonly mode: 's3' | 'database' | 'none';
  private readonly db: DatabaseStorage | undefined;

  constructor(cfg: StorageConfig) {
    const s3 = !!(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
    this.mode = s3 ? 's3' : cfg.database ? 'database' : 'none';
    this.configured = this.mode !== 'none';
    this.db = cfg.database;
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

  /** The database store when files live there (no bucket), else undefined. */
  private get files(): FileStore | undefined {
    return this.mode === 'database' ? this.db?.store : undefined;
  }

  /**
   * Whether a file is read from the database: always without a bucket; with one, for files kept
   * there before the bucket was set up, so they keep working after the switch.
   */
  private async inDatabase(key: string): Promise<boolean> {
    if (this.files) return true;
    if (this.mode !== 's3' || !this.db) return false;
    return !!(await this.db.store.head(key).catch(() => null));
  }

  /** Whether the API should serve file links (files are, or were, kept in the database). */
  get servesFileLinks(): boolean {
    return !!this.db?.signingSecret;
  }

  private fileLink(link: Omit<FileLink, 'e'>, ttlSec: number): string {
    const secret = this.db?.signingSecret;
    const base = this.db?.publicBaseUrl;
    if (!secret || !base) throw new Error('File links need a signing secret and a public address');
    const token = signFileLink({ ...link, e: Math.floor(Date.now() / 1000) + ttlSec }, secret);
    return `${base.replace(/\/+$/, '')}${FILES_ROUTE}${token}`;
  }

  async ensureBucket(): Promise<void> {
    this.ready();
    if (this.files) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
    }
  }

  async isHealthy(): Promise<boolean> {
    if (!this.configured) return false;
    if (this.files) return this.files.ping();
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
    if (this.files)
      return Promise.resolve(this.fileLink({ k: key, m: 'PUT', ct: contentType }, maxTtlSec));
    return getSignedUrl(
      this.signer,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }),
      { expiresIn: maxTtlSec },
    );
  }

  /** `filename` makes the browser download rather than display (used for originals). */
  async presignDownload(
    key: string,
    ttlSec = DEFAULT_DOWNLOAD_TTL_SEC,
    filename?: string,
  ): Promise<string> {
    this.ready();
    if (await this.inDatabase(key))
      return this.fileLink({ k: key, m: 'GET', ...(filename ? { fn: filename } : {}) }, ttlSec);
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
    if (this.files) {
      if (body.length > MAX_DATABASE_FILE_BYTES)
        throw new Error('File is too large to keep without a storage bucket');
      await this.files.put(key, body, contentType, checksum);
      return { checksum };
    }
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
    if (await this.inDatabase(key)) {
      const h = await this.db?.store.head(key);
      return h ? { size: h.size, contentType: h.contentType } : null;
    }
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType };
    } catch {
      return null;
    }
  }

  async getBytes(key: string): Promise<Uint8Array> {
    this.ready();
    if (await this.inDatabase(key)) return (await this.fromDatabase(key)).data;
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!r.Body) throw new Error(`Empty object body: ${key}`);
    return r.Body.transformToByteArray();
  }

  /** SHA-256 (hex) of a stored object, streamed so large videos are not held in memory. */
  async sha256(key: string): Promise<string> {
    this.ready();
    if (await this.inDatabase(key)) {
      const h = await this.db?.store.head(key);
      if (!h) throw new Error(`Missing object: ${key}`);
      return h.sha256;
    }
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!r.Body) throw new Error(`Empty object body: ${key}`);
    const hash = createHash('sha256');
    for await (const chunk of r.Body as AsyncIterable<Uint8Array>) hash.update(chunk);
    return hash.digest('hex');
  }

  /** First bytes of an object (for signature checks) without downloading all of it. */
  async getRange(key: string, length: number): Promise<Uint8Array> {
    this.ready();
    if (await this.inDatabase(key)) return (await this.fromDatabase(key)).data.subarray(0, length);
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
    if (this.files) return this.files.delete(key);
    if (await this.inDatabase(key)) await this.db?.store.delete(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** A database-kept file with its type (for the API's file route); throws when missing. */
  async fromDatabase(key: string): Promise<{ data: Uint8Array; contentType: string }> {
    const f = await this.db?.store.get(key);
    if (!f) throw new Error(`Missing object: ${key}`);
    return f;
  }

  /** Verifies a file link token against this storage's signing secret. */
  verifyLink(token: string, method: string): FileLink | null {
    const secret = this.db?.signingSecret;
    return secret ? verifyFileLink(token, method, secret) : null;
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
