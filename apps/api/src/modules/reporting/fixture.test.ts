import { jobStatus, REPORT_FIXTURE_IDS as ID } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../../cli.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { jobProgress } from '../sales/index.js';
import { seedReportFixture } from './fixture.js';
import { periodOf } from './period.js';

let db: TestDb;
let t: DbTestApp;
// Local 2025-03-31 12:00 in Regina (UTC−6 all year): the fixture's "today".
const NOW = new Date('2025-03-31T18:00:00.000Z');
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  await completeSetup(t, { timezone: 'America/Regina' });
  expect(await seedReportFixture(db.prisma)).toBe(true);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('SYNTHETIC report fixture', () => {
  it('loads once', async () => {
    expect(await seedReportFixture(db.prisma)).toBe(false);
    expect(await db.prisma.job.count({ where: { number: { startsWith: 'SYN-' } } })).toBe(5);
  });

  it('gives the planned job statuses', async () => {
    const ids = [ID.j1, ID.j2, ID.j3];
    const p = await jobProgress(db.prisma, ids);
    const status = (id: string) => {
      const row = p.get(id);
      if (row === undefined) throw new Error(`no progress for ${id}`);
      return jobStatus(row).status;
    };
    // J3: the refund reopened its deposit, which is past due.
    expect(ids.map(status)).toEqual(['PAID', 'PAID', 'INVOICE_OVERDUE']);
  });

  it('puts the raw numbers in the views', async () => {
    const [j1] = await db.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT quoted_sell_cents, quoted_glass_cents, quoted_minutes, invoiced_cents, actual_glass_cents,
             actual_hardware_cents, received_any, labour_minutes, job_type, source
      FROM v_report_jobs WHERE job_id = ${ID.j1}::uuid`;
    expect(j1).toEqual({
      quoted_sell_cents: 200000n,
      quoted_glass_cents: 63000n,
      quoted_minutes: 120,
      invoiced_cents: 200000n,
      actual_glass_cents: 65000n,
      actual_hardware_cents: 30000n,
      received_any: true,
      labour_minutes: 375,
      job_type: 'SYNTHETIC Shower',
      source: 'phone',
    });
    const visits = await db.prisma.$queryRaw<
      { visit_id: string }[]
    >`SELECT visit_id FROM v_report_visits`;
    expect(visits.map((v) => v.visit_id).sort()).toEqual([ID.v1, ID.v2].sort()); // V3 is cancelled
  });

  it('writes local wall times: SYN-Q4 sent at 23:30 on Jan 31 is still January in the period', async () => {
    const jan = await periodOf(db.prisma, '2025-01-01', '2025-01-31');
    expect(jan.tz).toBe('America/Regina');
    const [q4] = await db.prisma.$queryRaw<{ in_jan: boolean }[]>`
      SELECT sent_at >= ${jan.start} AND sent_at < ${jan.end} AS in_jan
      FROM v_report_quotes WHERE quote_id = ${ID.q4}::uuid`;
    expect(q4).toEqual({ in_jan: true });
  });

  it('the CLI refuses without OG_ALLOW_SYNTHETIC and is idempotent with it', async () => {
    const lines: string[] = [];
    const io: CliIo = {
      prisma: db.prisma,
      clock: () => NOW,
      print: (s) => lines.push(s),
      readStdin: () => Promise.resolve(''),
    };
    expect(await runCli(['seed-report-fixture'], io)).toBe(1);
    expect(await runCli(['seed-report-fixture'], { ...io, allowSynthetic: true })).toBe(0);
    expect(lines).toEqual([
      'Refused: set OG_ALLOW_SYNTHETIC=1 (test instances only).',
      'SYNTHETIC report fixture already loaded.',
    ]);
  });
});
