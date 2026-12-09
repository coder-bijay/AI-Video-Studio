import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM encryption for OAuth tokens at rest (P11-BE-03, PRD §15).
 * Ciphertext format: `enc:v1:<keyId>:<iv>:<tag>:<data>` (base64url parts). The key id lets a
 * rotated key decrypt old values while new values use the current key.
 */
const PREFIX = 'enc:v1:';

export function parseKey(raw: string): Buffer {
  const s = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64');
  if (key.length !== 32) throw new Error('Encryption keys must be 32 bytes (base64 or hex)');
  return key;
}

export const keyId = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 8);

export class TokenCipher {
  private readonly keys = new Map<string, Buffer>();
  readonly currentKeyId: string;

  /** `previous` keys can only decrypt; everything new is written with `current`. */
  constructor(current: string, previous: string[] = []) {
    const k = parseKey(current);
    this.currentKeyId = keyId(k);
    this.keys.set(this.currentKeyId, k);
    for (const p of previous) {
      const pk = parseKey(p);
      this.keys.set(keyId(pk), pk);
    }
  }

  /** `context` is bound as associated data, so a value cannot be moved to another record. */
  encrypt(plain: string, context: string): string {
    const key = this.keys.get(this.currentKeyId);
    if (!key) throw new Error('No current key');
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from(context));
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return `${PREFIX}${this.currentKeyId}:${iv.toString('base64url')}:${c.getAuthTag().toString('base64url')}:${data.toString('base64url')}`;
  }

  decrypt(blob: string, context: string): string {
    if (!blob.startsWith(PREFIX)) throw new Error('Not an encrypted value');
    const [kid, iv, tag, data] = blob.slice(PREFIX.length).split(':');
    const key = kid ? this.keys.get(kid) : undefined;
    if (!key || !iv || !tag || data === undefined)
      throw new Error('This value was encrypted with an unknown key');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(Buffer.from(context));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  }

  /** True when the value should be re-encrypted with the current key (key rotation). */
  isStale(blob: string): boolean {
    return !blob.startsWith(`${PREFIX}${this.currentKeyId}:`);
  }
}

/** PKCE (RFC 7636) verifier and S256 challenge. */
export function pkce() {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
