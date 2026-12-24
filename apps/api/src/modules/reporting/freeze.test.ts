import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { seedSampleCatalog } from '../catalog/sample-catalog.js';
import { acceptQuote, SHOWER_BODY, seedJob } from '../procurement/procurement.test-support.js';
import { ownerClient } from '../sales/sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t, { timezone: 'America/Regina' }));
  await seedSampleCatalog(db.prisma);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('frozen for reports', () => {
  it('a priced design line keeps the combined glass + hardware costing split and its minutes', async () => {
    const { job, items } = await seedJob(api, db.prisma, [SHOWER_BODY]);
    await acceptQuote(
      api,
      db.prisma,
      job.id,
      items.map((i) => i.id),
    );
    const [r] = await db.prisma.$queryRaw<
      {
        quoted_cost_cents: bigint;
        quoted_glass_cents: bigint;
        quoted_hardware_cents: bigint;
        quoted_labour_cents: bigint;
        quoted_minutes: number;
        job_type: string;
      }[]
    >`
      SELECT quoted_cost_cents, quoted_glass_cents, quoted_hardware_cents, quoted_labour_cents,
             quoted_minutes, job_type
      FROM v_report_jobs WHERE job_id = ${job.id}::uuid`;
    const design = await api.get<{ result: { labour: { minutes: number }[] } }>(
      `/api/designs/${String(items[0]?.designId)}`,
    );
    expect(r?.job_type).toBe('shower');
    expect(r?.quoted_minutes).toBe(design.result.labour.reduce((s, l) => s + l.minutes, 0));
    // The glass comes from the glass book and the hardware from the hardware book (one costing).
    expect(r?.quoted_glass_cents).toBeGreaterThan(0n);
    expect(r?.quoted_hardware_cents).toBeGreaterThan(0n);
    expect(r?.quoted_labour_cents).toBeGreaterThan(0n);
    // A design line has no "other": its three parts are its whole cost.
    expect(
      (r?.quoted_glass_cents ?? 0n) +
        (r?.quoted_hardware_cents ?? 0n) +
        (r?.quoted_labour_cents ?? 0n),
    ).toBe(r?.quoted_cost_cents);
  });

  it('a job with two kinds of items is mixed', async () => {
    const { job } = await seedJob(api, db.prisma, [SHOWER_BODY, null]);
    const [r] = await db.prisma.$queryRaw<
      { job_type: string }[]
    >`SELECT job_type FROM v_job_facts WHERE job_id = ${job.id}::uuid`;
    expect(r?.job_type).toBe('mixed');
  });
});
