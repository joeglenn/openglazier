import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addEntry } from '../../modules/diary/index.js';
import { next } from '../../modules/account/numbering.js';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

describe('schema v1', () => {
  it('migrates an empty database', async () => {
    const rows = await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*)::bigint AS n FROM information_schema.tables WHERE table_name IN ('users','sessions','instance_settings')`;
    expect(rows[0]?.n).toBe(3n);
  });

  it('refuses a second owner', async () => {
    await db.prisma.user.create({ data: { email: 'a@x.ca', passwordHash: 'h' } });
    await expect(
      db.prisma.user.create({ data: { email: 'b@x.ca', passwordHash: 'h' } }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('refuses an owner row with singleton = false', async () => {
    await expect(
      db.prisma
        .$executeRaw`INSERT INTO users (id, email, password_hash, singleton, updated_at) VALUES (gen_random_uuid(), 'c@x.ca', 'h', false, now())`,
    ).rejects.toThrow(/check constraint/);
  });
});

let seq = 0;
async function seedJob(prisma: PrismaClient): Promise<string> {
  seq += 1;
  const customer = await prisma.customer.create({ data: { name: 'Smith', type: 'residential' } });
  const job = await prisma.job.create({
    data: { number: `J-T${String(seq)}`, customerId: customer.id, title: 'Shower' },
  });
  return job.id;
}

async function seedDraftRevision(prisma: PrismaClient): Promise<{ id: string }> {
  const jobId = await seedJob(prisma);
  const quote = await prisma.quote.create({
    data: { jobId, number: `Q-T${String(seq)}`, status: 'DRAFT' },
  });
  return prisma.quoteRevision.create({
    data: { quoteId: quote.id, revNo: 1, presentation: {}, validDays: 30 },
  });
}

describe('schema 0005_crm_sales', () => {
  it('a draft revision can be sent; once sent it cannot be updated or deleted', async () => {
    const rev = await seedDraftRevision(db.prisma);
    await db.prisma.quoteRevision.update({
      where: { id: rev.id },
      data: { sentAt: new Date(), snapshot: { number: 'Q-T' } },
    });
    await expect(
      db.prisma.quoteRevision.update({ where: { id: rev.id }, data: { coverNote: 'x' } }),
    ).rejects.toThrow(/immutable/);
    await expect(db.prisma.quoteRevision.delete({ where: { id: rev.id } })).rejects.toThrow(
      /immutable/,
    );
  });

  it('a quote status outside the seven is refused', async () => {
    const jobId = await seedJob(db.prisma);
    await expect(
      db.prisma.quote.create({ data: { jobId, number: 'Q-BAD', status: 'WON' } }),
    ).rejects.toThrow(/check constraint/);
  });

  it('a diary entry keeps its body; only pinned changes; it cannot be deleted', async () => {
    const jobId = await seedJob(db.prisma);
    const id = await db.prisma.$transaction((tx) =>
      addEntry(tx, { jobId, kind: 'note', body: 'Tempered glass arrived', tags: ['glass'] }),
    );
    await db.prisma.diaryEntry.update({ where: { id }, data: { pinned: true } });
    await expect(
      db.prisma.diaryEntry.update({ where: { id }, data: { body: 'edited' } }),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.prisma.diaryEntry.update({ where: { id }, data: { tags: ['other'] } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.prisma.diaryEntry.delete({ where: { id } })).rejects.toThrow(/append-only/);
    expect(await db.prisma.diaryEntry.findUnique({ where: { id } })).toMatchObject({
      pinned: true,
      body: 'Tempered glass arrived',
    });
  });

  it('addEntry stores the attachments with the entry', async () => {
    const jobId = await seedJob(db.prisma);
    const id = await db.prisma.$transaction((tx) =>
      addEntry(tx, {
        jobId,
        kind: 'photo',
        body: 'Enquiry photos',
        attachments: [{ key: 'k1', mime: 'image/jpeg', bytes: 10, tags: ['before'] }],
      }),
    );
    expect(await db.prisma.attachment.findMany({ where: { diaryEntryId: id } })).toMatchObject([
      { objectKey: 'k1', mime: 'image/jpeg', bytes: 10, tags: ['before'] },
    ]);
  });

  it('full-text search finds "tempered" in "Tempered glass arrived"', async () => {
    const rows = await db.prisma.$queryRaw<
      { n: bigint }[]
    >`SELECT count(*) n FROM diary_entries WHERE tsv @@ websearch_to_tsquery('english', 'tempered')`;
    expect(rows[0]?.n).toBe(1n);
  });

  it('seeds 5 item categories and an empty quoting setting', async () => {
    expect(await db.prisma.itemCategory.count()).toBe(5);
    const settings = await db.prisma.instanceSettings.create({ data: { setupTokenHash: '' } });
    expect(settings.quoting).toEqual({});
  });
});

describe('schema 0007_jobs_procurement', () => {
  async function seedPoLine(qty: number) {
    const supplier = await db.prisma.supplier.create({
      data: { name: `Glass Co ${String(++seq)}`, kind: 'glass' },
    });
    const po = await db.prisma.purchaseOrder.create({
      data: { supplierId: supplier.id, number: `PO-T${String(seq)}` },
    });
    return db.prisma.poLine.create({
      data: { poId: po.id, kind: 'glass', description: 'Door', qty, unitCostCents: 10_000n },
    });
  }

  it('received_qty above qty violates the CHECK; equal to qty is fine', async () => {
    const line = await seedPoLine(2);
    await db.prisma.poLine.update({ where: { id: line.id }, data: { receivedQty: 2 } });
    await expect(
      db.prisma.poLine.update({ where: { id: line.id }, data: { receivedQty: 3 } }),
    ).rejects.toThrow(/check constraint/);
    await expect(seedPoLine(0)).rejects.toThrow(/check constraint/);
  });

  it('a task, work order or PO status outside its list is refused', async () => {
    const jobId = await seedJob(db.prisma);
    await expect(
      db.prisma.task.create({ data: { jobId, title: 'Call', status: 'MAYBE' } }),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.prisma.workOrder.create({ data: { jobId, number: 'WO-T1', kind: 'paint' } }),
    ).rejects.toThrow(/check constraint/);
    const supplier = await db.prisma.supplier.create({
      data: { name: `Glass Co ${String(++seq)}`, kind: 'glass' },
    });
    await expect(
      db.prisma.purchaseOrder.create({
        data: { supplierId: supplier.id, number: 'PO-T-LOST', status: 'LOST' },
      }),
    ).rejects.toThrow(/check constraint/);
  });

  it('deleting a custom status clears it from its jobs', async () => {
    const jobId = await seedJob(db.prisma);
    const cs = await db.prisma.customStatus.create({
      data: { name: 'Waiting on strata', color: '#1c7ed6' },
    });
    await db.prisma.job.update({ where: { id: jobId }, data: { customStatusId: cs.id } });
    await db.prisma.customStatus.delete({ where: { id: cs.id } });
    expect(
      (await db.prisma.job.findUniqueOrThrow({ where: { id: jobId } })).customStatusId,
    ).toBeNull();
  });

  it('next(tx, "WO") gives WO-000001', async () => {
    expect(await db.prisma.$transaction((tx) => next(tx, 'WO'))).toBe('WO-000001');
  });
});

describe('schema 0008_scheduling', () => {
  async function seedWorkOrder(): Promise<string> {
    const jobId = await seedJob(db.prisma);
    const wo = await db.prisma.workOrder.create({
      data: { jobId, number: `WO-S${String(seq)}`, kind: 'install' },
    });
    return wo.id;
  }
  const insertVisit = (woId: string, startsAt: string, endsAt: string) =>
    db.prisma.$executeRaw`INSERT INTO visits (id, work_order_id, starts_at, ends_at, updated_at)
      VALUES (gen_random_uuid(), ${woId}::uuid, ${startsAt}::timestamptz, ${endsAt}::timestamptz, now())`;

  it('a visit ending before it starts violates visits_time_check', async () => {
    const wo = await seedWorkOrder();
    await expect(insertVisit(wo, '2026-12-24T15:00:00Z', '2026-12-24T14:00:00Z')).rejects.toThrow(
      /visits_time_check/,
    );
    await expect(insertVisit(wo, '2026-12-24T15:00:00Z', '2026-12-24T15:00:00Z')).rejects.toThrow(
      /visits_time_check/,
    );
  });

  it('a 16 h 1 min visit violates the check; 16 h is allowed', async () => {
    const wo = await seedWorkOrder();
    await expect(insertVisit(wo, '2026-12-24T15:00:00Z', '2026-12-25T07:01:00Z')).rejects.toThrow(
      /visits_time_check/,
    );
    expect(await insertVisit(wo, '2026-12-24T15:00:00Z', '2026-12-25T07:00:00Z')).toBe(1);
    const v = await db.prisma.visit.findFirstOrThrow({ where: { workOrderId: wo } });
    expect(v).toMatchObject({
      status: 'SCHEDULED',
      arrivalWindowMinutes: 120,
      crewMemberIds: [],
      highlight: '',
      version: 0,
    });
  });

  it('a visit status outside the four or an arrival window over 480 is refused', async () => {
    const workOrderId = await seedWorkOrder();
    const t = {
      startsAt: new Date('2026-12-24T15:00:00Z'),
      endsAt: new Date('2026-12-24T16:00:00Z'),
    };
    await expect(
      db.prisma.visit.create({ data: { workOrderId, ...t, status: 'DONE' } }),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.prisma.visit.create({ data: { workOrderId, ...t, arrivalWindowMinutes: 481 } }),
    ).rejects.toThrow(/check constraint/);
  });

  it('deleting a work order with a visit is refused (RESTRICT)', async () => {
    const workOrderId = await seedWorkOrder();
    await db.prisma.visit.create({
      data: {
        workOrderId,
        startsAt: new Date('2026-12-24T15:00:00Z'),
        endsAt: new Date('2026-12-24T16:00:00Z'),
      },
    });
    await expect(db.prisma.workOrder.delete({ where: { id: workOrderId } })).rejects.toThrow(
      /foreign key/i,
    );
  });

  it('blocked time must end after it starts; a crew member in use cannot be deleted', async () => {
    const crew = await db.prisma.crewMember.create({ data: { name: 'Truck 2', color: '#1c7ed6' } });
    expect(crew.active).toBe(true);
    const at = new Date('2026-12-24T15:00:00Z');
    await expect(
      db.prisma.blockedTime.create({ data: { crewMemberId: crew.id, startsAt: at, endsAt: at } }),
    ).rejects.toThrow(/check constraint/);
    await db.prisma.blockedTime.create({
      data: { crewMemberId: crew.id, startsAt: at, endsAt: new Date('2026-12-24T16:00:00Z') },
    });
    await expect(db.prisma.crewMember.delete({ where: { id: crew.id } })).rejects.toThrow(
      /foreign key/i,
    );
    await expect(
      db.prisma.crewMember.create({ data: { name: 'Truck 2', color: '#000000' } }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('instance_settings.scheduling defaults to {}', async () => {
    const settings = await db.prisma.instanceSettings.create({ data: { setupTokenHash: '' } });
    expect(settings.scheduling).toEqual({});
  });
});
