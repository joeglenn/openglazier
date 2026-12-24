import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../../cli.js';
import { seal } from '../../shared/crypto.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';

let db: TestDb;
const key = randomBytes(32);
let out: string[] = [];
const verify = () => {
  out = [];
  return runCli(['verify-key'], {
    prisma: db.prisma,
    clock: () => new Date(),
    print: (l) => out.push(l),
    readStdin: () => Promise.resolve(''),
    encryptionKey: key,
  });
};

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await db.stop();
});

describe('openglazier verify-key (og-restore runs it after a restore)', () => {
  it('no sealed secret → 0 "Nothing is sealed yet"', async () => {
    expect(await verify()).toBe(0);
    expect(out).toEqual(['Nothing is sealed yet; any key works.']);
  });

  it('a TOTP secret sealed with the configured key → 0', async () => {
    await db.prisma.user.create({
      data: {
        email: 'a@example.com',
        passwordHash: 'x',
        totpSecretEnc: seal(key, 'JBSWY3DPEHPK3PXP'),
      },
    });
    expect(await verify()).toBe(0);
    expect(out).toEqual(['The key opens the stored TOTP secret.']);
  });

  it('a TOTP secret sealed with another key → 1 and the message, no stack trace', async () => {
    await db.prisma.user.updateMany({
      data: { totpSecretEnc: seal(randomBytes(32), 'JBSWY3DPEHPK3PXP') },
    });
    expect(await verify()).toBe(1);
    expect(out).toEqual([
      'APP_ENCRYPTION_KEY does not open the stored TOTP secret: this is not the key this database was created with.',
    ]);
  });
});
