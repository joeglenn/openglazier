import { readFileSync } from 'node:fs';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addEntry } from '../../modules/diary/index.js';
import { next } from '../../modules/account/numbering.js';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
const MIGRATION = new URL('../../../prisma/migrations/0009_field/migration.sql', import.meta.url);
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

  it('a visit status outside the list or an arrival window over 480 is refused', async () => {
    const workOrderId = await seedWorkOrder();
    const t = {
      startsAt: new Date('2026-12-24T15:00:00Z'),
      endsAt: new Date('2026-12-24T16:00:00Z'),
    };
    await expect(
      db.prisma.visit.create({ data: { workOrderId, ...t, status: 'FINISHED' } }),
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

describe('schema 0009_field', () => {
  const t = {
    startsAt: new Date('2026-12-24T15:00:00Z'),
    endsAt: new Date('2026-12-24T16:00:00Z'),
  };
  async function seedVisit(kind = 'install', jobItemIds: string[] = []) {
    const jobId = await seedJob(db.prisma);
    const items = await Promise.all(
      ['Door', 'Return panel', 'Mirror'].map((description, sort) =>
        db.prisma.jobItem.create({ data: { jobId, description, sort } }),
      ),
    );
    const wo = await db.prisma.workOrder.create({
      data: {
        jobId,
        number: `WO-F${String(seq)}`,
        kind,
        jobItemIds: jobItemIds.length ? [items[1]?.id ?? ''] : [],
      },
    });
    const visit = await db.prisma.visit.create({ data: { workOrderId: wo.id, ...t } });
    return { visit, items };
  }
  const clock = (visitId: string, crewMemberId: string | null, clockOut: Date | null = null) =>
    db.prisma.timeLog.create({
      data: { visitId, crewMemberId, clockIn: t.startsAt, clockOut },
    });

  it('an unsuccessful visit task without a note violates visit_tasks_outcome_note_check', async () => {
    const { visit } = await seedVisit();
    const task = (outcome: string, outcomeNote = '') =>
      db.prisma.visitTask.create({
        data: { visitId: visit.id, title: 'Door', outcome, outcomeNote },
      });
    await expect(task('unsuccessful')).rejects.toThrow(/visit_tasks_outcome_note_check/);
    await expect(task('partial')).rejects.toThrow(/visit_tasks_outcome_note_check/);
    await expect(task('skipped', 'x')).rejects.toThrow(/visit_tasks_outcome_check/);
    expect((await task('complete')).outcome).toBe('complete');
    expect((await task('unsuccessful', 'No power on site')).outcomeNote).toBe('No power on site');
    expect(
      (await db.prisma.visitTask.create({ data: { visitId: visit.id, title: 'x' } })).outcome,
    ).toBe('pending');
  });

  it('two open time logs for the same person on one visit violate time_logs_one_open; the owner and a crew member may both be open', async () => {
    const { visit } = await seedVisit();
    const crew = await db.prisma.crewMember.create({ data: { name: 'Field 1', color: '#1c7ed6' } });
    await clock(visit.id, null);
    await clock(visit.id, crew.id);
    await expect(clock(visit.id, null)).rejects.toThrow(/Unique constraint/);
    await expect(clock(visit.id, crew.id)).rejects.toThrow(/Unique constraint/);
    // A closed log does not count.
    await clock(visit.id, crew.id, t.endsAt);
    await expect(db.prisma.crewMember.delete({ where: { id: crew.id } })).rejects.toThrow(
      /foreign key/i,
    );
  });

  it('a 16 h 1 min time log violates the check; 16 h is allowed; clock-out must follow clock-in', async () => {
    const { visit } = await seedVisit();
    await expect(clock(visit.id, null, new Date('2026-12-25T07:01:00Z'))).rejects.toThrow(
      /time_logs_time_check/,
    );
    await expect(clock(visit.id, null, t.startsAt)).rejects.toThrow(/time_logs_time_check/);
    const log = await clock(visit.id, null, new Date('2026-12-25T07:00:00Z'));
    expect(log.source).toBe('field');
    await expect(
      db.prisma.timeLog.update({ where: { id: log.id }, data: { source: 'phone' } }),
    ).rejects.toThrow(/time_logs_source_check/);
  });

  it('visits accept status DONE; a signature without signed_by is refused', async () => {
    const { visit } = await seedVisit();
    const done = await db.prisma.visit.update({
      where: { id: visit.id },
      data: {
        status: 'DONE',
        doneAt: t.endsAt,
        signedBy: 'A. Customer',
        signatureKey: 'k',
        signedAt: t.endsAt,
      },
    });
    expect(done.status).toBe('DONE');
    await expect(
      db.prisma.visit.update({ where: { id: visit.id }, data: { signedBy: null } }),
    ).rejects.toThrow(/visits_signature_check/);
    await expect(
      db.prisma.visit.update({ where: { id: visit.id }, data: { status: 'FINISHED' } }),
    ).rejects.toThrow(/visits_status_check/);
  });

  it('field devices keep a unique token hash; instance_settings.field defaults to {}', async () => {
    const crew = await db.prisma.crewMember.create({ data: { name: 'Field 2', color: '#1c7ed6' } });
    const device = { crewMemberId: crew.id, tokenHash: 'h1', label: 'Phone', expiresAt: t.endsAt };
    await db.prisma.fieldDevice.create({ data: device });
    await expect(db.prisma.fieldDevice.create({ data: device })).rejects.toThrow(
      /Unique constraint/,
    );
    const settings = await db.prisma.instanceSettings.create({ data: { setupTokenHash: '' } });
    expect(settings.field).toEqual({});
  });

  it('the backfill gives an existing visit one task per WO item (empty jobItemIds = every item)', async () => {
    const all = await seedVisit('install');
    const one = await seedVisit('install', ['second']);
    const measure = await db.prisma.visit.create({
      data: {
        workOrderId: (
          await db.prisma.workOrder.create({
            data: {
              jobId: await seedJob(db.prisma),
              number: `WO-F${String(seq)}`,
              kind: 'measure',
            },
          })
        ).id,
        ...t,
      },
    });
    // The backfill is the migration's INSERTs, re-run on rows added after migrating.
    const sql = readFileSync(MIGRATION, 'utf8');
    const backfill = async () => {
      const inserts = sql.slice(sql.indexOf('INSERT INTO "visit_tasks"')).split(';');
      for (const st of inserts.filter((x) => x.includes('INSERT'))) {
        await db.prisma.$executeRawUnsafe(st);
      }
    };
    await backfill();
    const tasks = (visitId: string) =>
      db.prisma.visitTask.findMany({ where: { visitId }, orderBy: { sort: 'asc' } });
    expect((await tasks(all.visit.id)).map((x) => [x.title, x.jobItemId])).toEqual(
      all.items.map((i) => [i.description, i.id]),
    );
    expect((await tasks(one.visit.id)).map((x) => x.title)).toEqual(['Return panel']);
    expect((await tasks(measure.id)).map((x) => [x.title, x.jobItemId, x.outcome])).toEqual([
      ['Measure', null, 'pending'],
    ]);
    // Idempotent: a second run adds nothing.
    const before = await db.prisma.visitTask.count();
    await backfill();
    expect(await db.prisma.visitTask.count()).toBe(before);
  });
});

describe('schema 0010_billing_comms', () => {
  let n = 0;
  async function draft(kind = 'deposit', extra: Record<string, unknown> = {}) {
    const jobId = await seedJob(db.prisma);
    const { customerId } = await db.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    return db.prisma.invoice.create({
      data: { jobId, customerId, kind, presentation: {}, ...extra },
    });
  }
  // The issue flow: lines and tax rows first, `issued_at` last.
  const issue = (id: string) =>
    db.prisma.invoice.update({
      where: { id },
      data: {
        number: `INV-T${String(++n)}`,
        issuedOn: new Date('2027-03-01'),
        dueOn: new Date('2027-03-31'),
        overdueAt: new Date('2027-04-01T06:00:00Z'),
        snapshot: {},
        issuedAt: new Date(),
      },
    });
  const line = (invoiceId: string) =>
    db.prisma.invoiceLine.create({
      data: { invoiceId, description: 'Deposit', qty: 1, unitPriceCents: 100n, amountCents: 100n },
    });
  const payment = (invoiceId: string, extra: Record<string, unknown> = {}) =>
    db.prisma.payment.create({
      data: {
        invoiceId,
        provider: 'manual',
        method: 'cash',
        amountCents: 75311n,
        receivedAt: new Date(),
        receivedOn: new Date('2027-03-02'),
        ...extra,
      },
    });

  it('an issued invoice refuses UPDATE of its total and DELETE; a draft allows both', async () => {
    const a = await draft();
    await db.prisma
      .$executeRaw`UPDATE invoices SET subtotal_cents = 1, total_cents = 1 WHERE id = ${a.id}::uuid`;
    await db.prisma.invoice.delete({ where: { id: a.id } });
    const b = await draft('deposit', {
      subtotalCents: 71725n,
      taxCents: 3586n,
      totalCents: 75311n,
    });
    await issue(b.id);
    await expect(
      db.prisma
        .$executeRaw`UPDATE invoices SET subtotal_cents = 1, tax_cents = 0, total_cents = 1 WHERE id = ${b.id}::uuid`,
    ).rejects.toThrow(/issued and immutable/);
    await expect(
      db.prisma.invoice.update({ where: { id: b.id }, data: { notes: 'edited' } }),
    ).rejects.toThrow(/issued and immutable/);
    await expect(db.prisma.invoice.delete({ where: { id: b.id } })).rejects.toThrow(
      /issued and immutable/,
    );
    // Row bookkeeping is not part of the document.
    await db.prisma.invoice.update({ where: { id: b.id }, data: { version: { increment: 1 } } });
  });

  it('adding, changing or removing a line or tax row of an issued invoice raises', async () => {
    const inv = await draft();
    const l = await line(inv.id);
    const gst = await db.prisma.taxCode.upsert({
      where: { code: 'GST' },
      update: {},
      create: { code: 'GST', name: 'GST', rateBp: 500 },
    });
    await db.prisma.invoiceTaxLine.create({
      data: {
        invoiceId: inv.id,
        taxCodeId: gst.id,
        code: 'GST',
        name: 'GST',
        rateBp: 500,
        taxableCents: 100n,
        taxCents: 5n,
      },
    });
    await issue(inv.id);
    await expect(line(inv.id)).rejects.toThrow(/issued and immutable/);
    await expect(
      db.prisma.invoiceLine.update({ where: { id: l.id }, data: { description: 'x' } }),
    ).rejects.toThrow(/issued and immutable/);
    await expect(db.prisma.invoiceLine.delete({ where: { id: l.id } })).rejects.toThrow(
      /issued and immutable/,
    );
    await expect(
      db.prisma.invoiceTaxLine.updateMany({ where: { invoiceId: inv.id }, data: { taxCents: 6n } }),
    ).rejects.toThrow(/issued and immutable/);
  });

  it('a line amount must equal unit price × qty', async () => {
    const inv = await draft();
    await expect(
      db.prisma.invoiceLine.create({
        data: {
          invoiceId: inv.id,
          description: 'x',
          qty: 2,
          unitPriceCents: 100n,
          amountCents: 100n,
        },
      }),
    ).rejects.toThrow(/invoice_lines_amount_check/);
  });

  it('payments and refunds are append-only', async () => {
    const inv = await draft();
    const p = await payment(inv.id);
    const r = await db.prisma.refund.create({
      data: {
        paymentId: p.id,
        amountCents: 100n,
        refundedAt: new Date(),
        refundedOn: new Date('2027-03-03'),
      },
    });
    await expect(
      db.prisma.payment.update({ where: { id: p.id }, data: { amountCents: 1n } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.prisma.payment.delete({ where: { id: p.id } })).rejects.toThrow(/append-only/);
    await expect(
      db.prisma.refund.update({ where: { id: r.id }, data: { reason: 'x' } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.prisma.refund.delete({ where: { id: r.id } })).rejects.toThrow(/append-only/);
  });

  it('two payments with the same provider_ref violate the unique index; stripe needs one', async () => {
    const inv = await draft();
    const card = { provider: 'stripe', method: 'card', cardFunding: 'credit' };
    await payment(inv.id, { ...card, providerRef: 'pi_test_1' });
    await expect(payment(inv.id, { ...card, providerRef: 'pi_test_1' })).rejects.toThrow(
      /Unique constraint/,
    );
    await expect(payment(inv.id, card)).rejects.toThrow(/payments_provider_ref_check/);
  });

  it('a surcharge on a debit payment violates payments_surcharge_check; zero amounts are refused', async () => {
    const inv = await draft();
    const card = { provider: 'stripe', method: 'card', surchargeCents: 1807n };
    await expect(
      payment(inv.id, { ...card, providerRef: 'pi_debit', cardFunding: 'debit' }),
    ).rejects.toThrow(/payments_surcharge_check/);
    await payment(inv.id, { ...card, providerRef: 'pi_credit', cardFunding: 'credit' });
    await expect(payment(inv.id, { amountCents: 0n })).rejects.toThrow(/payments_amount_check/);
  });

  it('a credit note without credited_invoice_id, or with a positive total, is refused', async () => {
    const inv = await draft();
    await expect(draft('credit')).rejects.toThrow(/invoices_credit_check/);
    await expect(draft('deposit', { creditedInvoiceId: inv.id })).rejects.toThrow(
      /invoices_credit_check/,
    );
    await expect(
      draft('credit', { creditedInvoiceId: inv.id, subtotalCents: 100n, totalCents: 100n }),
    ).rejects.toThrow(/invoices_credit_total_check/);
    await expect(draft('deposit', { subtotalCents: 100n, totalCents: 105n })).rejects.toThrow(
      /invoices_total_check/,
    );
    await draft('credit', { creditedInvoiceId: inv.id, subtotalCents: -100n, totalCents: -100n });
  });

  it('an issued invoice needs its number, dates and snapshot', async () => {
    const inv = await draft();
    await expect(
      db.prisma.invoice.update({
        where: { id: inv.id },
        data: { issuedAt: new Date(), dueOn: new Date('2027-03-31'), overdueAt: new Date() },
      }),
    ).rejects.toThrow(/invoices_issued_check/);
  });

  it("numbering has a CREDIT row with prefix 'CN-'", async () => {
    const rows = await db.prisma.$queryRaw<
      { prefix: string }[]
    >`SELECT prefix FROM numbering_sequences WHERE kind = 'CREDIT'`;
    expect(rows).toEqual([{ prefix: 'CN-' }]);
  });

  it('reminders_sent and webhook_events are unique per subject + key / provider + event', async () => {
    const subjectId = (await draft()).id;
    const insert = () =>
      db.prisma.$executeRaw`INSERT INTO reminders_sent (id, subject_kind, subject_id, key, sent_at)
        VALUES (gen_random_uuid(), 'invoice', ${subjectId}::uuid, 'due+1', now()) ON CONFLICT DO NOTHING`;
    expect([await insert(), await insert()]).toEqual([1, 0]);
    await db.prisma.webhookEvent.create({
      data: { provider: 'stripe', eventId: 'evt_1', type: 'payment_intent.succeeded' },
    });
    await expect(
      db.prisma.webhookEvent.create({
        data: { provider: 'stripe', eventId: 'evt_1', type: 'payment_intent.succeeded' },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('settings and customers get their billing columns; the unused surcharge column is gone', async () => {
    const cols = await db.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'instance_settings' AND column_name IN ('billing', 'surcharge')`;
    expect(cols.map((c) => c.column_name)).toEqual(['billing']);
    const c = await db.prisma.customer.create({ data: { name: 'Lee', type: 'residential' } });
    expect(c).toMatchObject({ stripeCustomerId: null, remindersOptOut: false });
  });

  it('the payments ledger view signs refunds negative, so a payment and its refunds sum', async () => {
    const inv = await issue(
      (await draft('deposit', { subtotalCents: 75311n, totalCents: 75311n })).id,
    );
    const p = await payment(inv.id, {
      provider: 'stripe',
      method: 'card',
      cardFunding: 'credit',
      providerRef: 'pi_ledger',
      surchargeCents: 1807n,
    });
    await db.prisma.refund.create({
      data: {
        paymentId: p.id,
        providerRef: 're_ledger',
        amountCents: 30000n,
        surchargeCents: 720n,
        refundedAt: new Date(),
        refundedOn: new Date('2027-03-04'),
      },
    });
    const rows = await db.prisma.$queryRaw<{ amount: bigint; surcharge: bigint }[]>`
      SELECT sum(amount_cents)::bigint AS amount, sum(surcharge_cents)::bigint AS surcharge
      FROM v_billing_payments WHERE invoice_number = ${inv.number}`;
    expect(rows).toEqual([{ amount: 45311n, surcharge: 1087n }]);
    const docs = await db.prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM v_billing_documents WHERE id = ${inv.id}::uuid`;
    expect(docs[0]?.n).toBe(1n);
  });
});
