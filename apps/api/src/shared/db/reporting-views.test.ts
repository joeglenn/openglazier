import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await db.stop();
});

describe('0011_reporting', () => {
  it('creates the report views', async () => {
    const rows = await db.prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.views WHERE table_name LIKE 'v_%' ORDER BY 1`;
    expect(rows.map((r) => r.table_name)).toEqual(
      expect.arrayContaining([
        'v_job_facts',
        'v_report_jobs',
        'v_report_pos',
        'v_report_quotes',
        'v_report_visits',
      ]),
    );
  });

  it('visits.reschedule_count defaults to 0 and refuses negatives', async () => {
    const cols = await db.prisma.$queryRaw<{ column_default: string }[]>`
      SELECT column_default FROM information_schema.columns
      WHERE table_name = 'visits' AND column_name = 'reschedule_count'`;
    expect(cols).toEqual([{ column_default: '0' }]);
    const check = await db.prisma.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE conname = 'visits_reschedule_count_check'`;
    expect(check).toHaveLength(1);
  });

  it('every report view answers on an empty database', async () => {
    for (const v of ['v_report_jobs', 'v_report_quotes', 'v_report_pos', 'v_report_visits']) {
      await expect(db.prisma.$queryRawUnsafe(`SELECT * FROM ${v}`)).resolves.toEqual([]);
    }
  });
});
