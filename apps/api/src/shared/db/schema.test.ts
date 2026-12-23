import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addEntry } from '../../modules/diary/index.js';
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
