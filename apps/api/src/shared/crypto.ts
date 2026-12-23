import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const IV = 12;
const TAG = 16;

/** AES-256-GCM: `iv | tag | ciphertext`. Stored as bytes (e.g. `users.totp_secret_enc`). */
export function seal(key: Buffer, plain: string): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  // A plain Uint8Array (not a pooled Buffer) is what Prisma's Bytes columns accept.
  return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
}

/** Throws when the bytes were changed or sealed with another key. */
export function open(key: Buffer, sealed: Uint8Array): string {
  const buf = Buffer.from(sealed);
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, IV));
  decipher.setAuthTag(buf.subarray(IV, IV + TAG));
  return Buffer.concat([decipher.update(buf.subarray(IV + TAG)), decipher.final()]).toString(
    'utf8',
  );
}

/** A separate 32-byte key per purpose, so one leaked derived key exposes nothing else. */
export const deriveKey = (key: Buffer, purpose: string): Buffer =>
  Buffer.from(hkdfSync('sha256', key, '', `openglazier:${purpose}`, 32));
