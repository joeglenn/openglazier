import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chinookProfile } from '@openglazier/pricing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../../cli.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, type DbTestApp } from '../../test-app.js';
import { createImportService } from './import.service.js';

// SYNTHETIC: the fixture PDF and its profile; TODO(real-data): the owner runs it on his own sheet.
const SHEET = join(
  import.meta.dirname,
  '../../../../../fixtures/price-sheets/chinook-shower-hardware_2026-12_dealer-net.pdf',
);
const SUPPLIER = 'SYNTHETIC – CLI Shower Supply';

let db: TestDb;
let t: DbTestApp;
let dir: string;
let out: string[] = [];
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  dir = await mkdtemp(join(tmpdir(), 'og-import-cli-'));
});
afterAll(async () => {
  await t.close();
  await db.stop();
  await rm(dir, { recursive: true, force: true });
});

async function profileFile(profile: unknown): Promise<string> {
  const f = join(dir, `${String(Math.random()).slice(2)}.json`);
  await writeFile(f, typeof profile === 'string' ? profile : JSON.stringify(profile));
  return f;
}

function cli(...args: string[]): Promise<number> {
  out = [];
  const { prisma, cpu, storage, clock } = t.deps;
  return runCli(['import-price-sheet', ...args], {
    prisma,
    clock,
    print: (l) => out.push(l),
    readStdin: () => Promise.resolve(''),
    imports: createImportService(prisma, cpu, storage, clock),
  });
}

const books = () =>
  db.prisma.priceBook.findMany({
    where: { supplier: { name: SUPPLIER } },
    include: { _count: { select: { lines: true } } },
  });

describe('openglazier import-price-sheet', () => {
  it('refuses a missing argument, a bad date, bad JSON and an invalid profile', async () => {
    const good = await profileFile(chinookProfile);
    expect(await cli('--supplier', SUPPLIER, SHEET)).toBe(2);
    expect(out.join('\n')).toMatch(/usage: .*import-price-sheet/);
    expect(
      await cli('--supplier', SUPPLIER, '--profile', good, '--effective-from', '28/02/2022', SHEET),
    ).toBe(1);
    expect(out.join('\n')).toMatch(/^VALIDATION_FAILED/);
    expect(await cli('--supplier', SUPPLIER, '--profile', await profileFile('{'), SHEET)).toBe(1);
    expect(out.join('\n')).toMatch(/VALIDATION_FAILED[\s\S]*profile: Not valid JSON/);
    const bad = await profileFile({ ...chinookProfile, source: 'docx' });
    expect(await cli('--supplier', SUPPLIER, '--profile', bad, SHEET)).toBe(1);
    expect(out.join('\n')).toMatch(/VALIDATION_FAILED[\s\S]*profile\.source: /);
    expect(await db.prisma.supplier.count({ where: { name: SUPPLIER } })).toBe(0);
  });

  it("refuses a profile of that name that is another supplier's", async () => {
    const other = await db.prisma.supplier.create({
      data: { name: 'SYNTHETIC – Other', kind: 'glass' },
    });
    const name = 'SYNTHETIC – Taken';
    await db.prisma.importProfile.create({ data: { name, supplierId: other.id, profile: {} } });
    const profile = await profileFile(chinookProfile);
    expect(await cli('--supplier', name, '--profile', profile, SHEET)).toBe(1);
    expect(out.join('\n')).toMatch(/^CONFLICT: .*another supplier/);
    expect(await db.prisma.importRun.count({ where: { profile: { name } } })).toBe(0);
  });

  it('previews, then commits dated, then a re-run makes no new version', async () => {
    const profile = await profileFile(chinookProfile);
    const args = ['--supplier', SUPPLIER, '--profile', profile, '--effective-from', '2022-02-28'];

    expect(await cli(...args, SHEET)).toBe(0);
    expect(out.join('\n')).toMatch(
      /39 lines: 39 added, 0 changed, 0 removed, 0 unchanged; 0 suspicious/,
    );
    expect(out.join('\n')).toMatch(/Row errors: none/);
    expect(out.join('\n')).toMatch(/Preview only/);
    expect(await books()).toHaveLength(0);
    const run = await db.prisma.importRun.findFirstOrThrow({
      where: { profile: { name: SUPPLIER } },
    });
    expect(run.status).toBe('previewed');

    expect(await cli(...args, '--commit', SHEET)).toBe(0);
    expect(out.at(-1)).toMatch(/Committed price book v1, effective 2022-02-28/);
    const [book] = await books();
    expect([book?._count.lines, book?.effectiveFrom.toISOString()]).toEqual([
      39,
      '2022-02-28T00:00:00.000Z',
    ]);
    expect(
      await db.prisma.auditLog.count({
        where: { action: 'pricebook.commit', entityId: book?.id ?? '' },
      }),
    ).toBe(1);
    // The preview's run is the one committed: no duplicate parse of the same bytes.
    expect((await db.prisma.importRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
      'committed',
    );

    expect(await cli(...args, '--commit', SHEET)).toBe(0);
    expect(out.join('\n')).toMatch(/0 added, 0 changed, 0 removed, 39 unchanged/);
    expect(out.at(-1)).toMatch(/Nothing changed; price book v1 stays active/);
    expect(await books()).toHaveLength(1);
    const p = await db.prisma.importProfile.findUniqueOrThrow({ where: { name: SUPPLIER } });
    expect(p.version).toBe(0);
  });

  it('a changed profile is saved as a new version of the same profile', async () => {
    const changed = await profileFile({ ...chinookProfile, notAvailable: '^call$' });
    expect(await cli('--supplier', SUPPLIER, '--profile', changed, SHEET)).toBe(0);
    const p = await db.prisma.importProfile.findUniqueOrThrow({ where: { name: SUPPLIER } });
    expect([p.version, (p.profile as { notAvailable?: string }).notAvailable]).toEqual([
      1,
      '^call$',
    ]);
  });
});
