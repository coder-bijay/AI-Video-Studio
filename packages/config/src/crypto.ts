import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for provider credentials and social tokens at rest.
 * Format: v1:<keyId>:<iv>:<tag>:<ciphertext> (base64 parts) — keyId enables rotation.
 */
export function encryptSecret(plain: string, keyB64: string, keyId = 'k1'): string {
  const key = Buffer.from(keyB64, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes (base64)');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', keyId, iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(payload: string, keys: Record<string, string>): string {
  const [v, keyId, iv, tag, data] = payload.split(':');
  if (v !== 'v1' || !keyId || !iv || !tag || !data) throw new Error('Unrecognised secret format');
  const keyB64 = keys[keyId];
  if (!keyB64) throw new Error(`Unknown key id ${keyId}`);
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
