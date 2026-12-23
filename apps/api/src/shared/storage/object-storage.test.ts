import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { afterAll, describe, expect, it } from 'vitest';
import { NotFoundError } from '../errors.js';
import { createFsStorage } from './object-storage.js';

const root = mkdtempSync(join(tmpdir(), 'og-storage-'));
const s = createFsStorage(root, Buffer.alloc(32, 7));
afterAll(() => {
  rmSync(root, { recursive: true });
});

describe('fs ObjectStorage', () => {
  it('stores content-addressed and sharded', async () => {
    const { key } = await s.put(new TextEncoder().encode('abc'), 'text/plain');
    expect(key).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(existsSync(join(root, 'ba', '78', key))).toBe(true);
  });

  it('reads back bytes and MIME type, then deletes', async () => {
    const { key, bytes } = await s.put(new TextEncoder().encode('hello'), 'text/plain');
    expect(await text(await s.get(key))).toBe('hello');
    expect(await s.head(key)).toEqual({ bytes, mime: 'text/plain' });
    await s.delete(key);
    expect(await s.head(key)).toBeNull();
    await expect(s.get(key)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a signed URL verifies until it expires, and not after tampering', () => {
    const now = new Date('2026-12-23T00:00:00Z');
    const url = new URL(s.signedUrl('k', 60, now), 'http://x');
    const exp = Number(url.searchParams.get('exp'));
    const sig = url.searchParams.get('sig') ?? '';
    expect(s.verify('k', exp, sig, now)).toBe(true);
    expect(s.verify('k', exp, sig, new Date(now.getTime() + 61_000))).toBe(false);
    expect(s.verify('other', exp, sig, now)).toBe(false);
    expect(s.verify('k', exp + 1, sig, now)).toBe(false);
    expect(s.verify('k', exp, 'zz', now)).toBe(false);
  });

  it('rejects a key with path traversal', async () => {
    await expect(s.get('../../etc/passwd')).rejects.toBeInstanceOf(NotFoundError);
  });
});
