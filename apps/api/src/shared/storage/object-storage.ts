import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NotFoundError } from '../errors.js';

export interface ObjectStorage {
  /** `key` is the sha256 hex of the bytes, so the same content is stored once. */
  put(bytes: Uint8Array, mime: string): Promise<{ readonly key: string; readonly bytes: number }>;
  get(key: string): Promise<NodeJS.ReadableStream>;
  head(key: string): Promise<{ readonly bytes: number; readonly mime: string } | null>;
  delete(key: string): Promise<void>;
  /** `/api/files/<key>?exp=<unix seconds>&sig=<hex>` */
  signedUrl(key: string, ttlSeconds: number, now?: Date): string;
  verify(key: string, exp: number, sig: string, now?: Date): boolean;
}

const KEY = /^[0-9a-f]{64}$/;

function isMissing(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
}

/** Write beside the target, then rename: readers never see a half-written file. */
async function writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

// shortcut: fs only, add an s3 adapter if files outgrow the droplet disk (160 GB)
export function createFsStorage(root: string, hmacKey: Buffer): ObjectStorage {
  /** The only way a key becomes a path, so `../` can never reach the filesystem. */
  const pathFor = (key: string): string => {
    if (!KEY.test(key)) throw new NotFoundError('File', key);
    return join(root, key.slice(0, 2), key.slice(2, 4), key);
  };
  const sign = (key: string, exp: number): Buffer =>
    createHmac('sha256', hmacKey).update(`${key}.${exp}`).digest();
  const nowSeconds = (now: Date): number => Math.floor(now.getTime() / 1000);

  return {
    async put(bytes, mime) {
      const key = createHash('sha256').update(bytes).digest('hex');
      const path = pathFor(key);
      await mkdir(join(path, '..'), { recursive: true });
      // Meta first: a visible content file always has its MIME type.
      await writeAtomic(`${path}.meta`, JSON.stringify({ mime }));
      await writeAtomic(path, bytes);
      return { key, bytes: bytes.byteLength };
    },

    async get(key) {
      const path = pathFor(key);
      try {
        await stat(path);
      } catch (err) {
        if (isMissing(err)) throw new NotFoundError('File', key);
        throw err;
      }
      return createReadStream(path);
    },

    async head(key) {
      const path = pathFor(key);
      try {
        const [info, meta] = await Promise.all([stat(path), readFile(`${path}.meta`, 'utf8')]);
        const { mime } = JSON.parse(meta) as { mime: string };
        return { bytes: info.size, mime };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },

    async delete(key) {
      const path = pathFor(key);
      await rm(path, { force: true });
      await rm(`${path}.meta`, { force: true });
    },

    signedUrl(key, ttlSeconds, now = new Date()) {
      const exp = nowSeconds(now) + ttlSeconds;
      return `/api/files/${key}?exp=${exp}&sig=${sign(key, exp).toString('hex')}`;
    },

    verify(key, exp, sig, now = new Date()) {
      if (!Number.isSafeInteger(exp) || exp < nowSeconds(now) || !/^[0-9a-f]{64}$/.test(sig)) {
        return false;
      }
      return timingSafeEqual(Buffer.from(sig, 'hex'), sign(key, exp));
    },
  };
}
