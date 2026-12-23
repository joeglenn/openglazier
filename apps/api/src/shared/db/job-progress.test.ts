import { jobStatus, type JobAutoStatus } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobProgress } from '../../modules/sales/infrastructure/progress.repo.js';
import { startTestDb, type TestDb } from './test-db.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

let seq = 0;
const day = (d: number) => new Date(Date.UTC(2026, 11, d));

async function seedJob(): Promise<string> {
  seq += 1;
  const customer = await db.prisma.customer.create({
    data: { name: 'Smith', type: 'residential' },
  });
  const job = await db.prisma.job.create({
    data: { number: `J-P${String(seq)}`, customerId: customer.id, title: 'Entrance' },
  });
  return job.id;
}

async function status(jobId: string): Promise<{ status: JobAutoStatus; since: string }> {
  const p = (await jobProgress(db.prisma, [jobId])).get(jobId);
  if (p === undefined) throw new Error(`no progress for ${jobId}`);
  return jobStatus(p);
}

async function sendQuote(jobId: string, sentAt: Date) {
  const quote = await db.prisma.quote.create({
    data: { jobId, number: `Q-P${String(seq)}`, status: 'SENT', sentAt },
  });
  const revision = await db.prisma.quoteRevision.create({
    data: { quoteId: quote.id, revNo: 1, presentation: {}, validDays: 30 },
  });
  const option = await db.prisma.quoteOption.create({
    data: { revisionId: revision.id, label: 'Option A' },
  });
  return { quote, revision, option };
}

const supplier = () =>
  db.prisma.supplier.create({ data: { name: `Glass Co ${String(++seq)}`, kind: 'glass' } });

async function po(
  jobId: string,
  data: { status: string; sentAt?: Date; acknowledgedAt?: Date; receivedAt?: Date },
) {
  const s = await supplier();
  return db.prisma.purchaseOrder.create({
    data: { jobId, supplierId: s.id, number: `PO-P${String(++seq)}`, ...data },
  });
}

const workOrder = (jobId: string, kind: string, completedAt: Date) =>
  db.prisma.workOrder.create({
    data: { jobId, kind, number: `WO-P${String(++seq)}`, status: 'COMPLETED', completedAt },
  });

describe('v_job_progress + jobStatus', () => {
  it('a new job is NEW; a sent quote → QUOTED; an accepted one → ACCEPTED', async () => {
    const job = await seedJob();
    expect((await status(job)).status).toBe('NEW');
    const { quote, revision, option } = await sendQuote(job, day(2));
    expect(await status(job)).toEqual({ status: 'QUOTED', since: day(2).toISOString() });
    await db.prisma.acceptance.create({
      data: {
        quoteRevisionId: revision.id,
        optionId: option.id,
        name: 'Jo Smith',
        ip: '192.0.2.1',
        userAgent: 'test',
        acceptedAt: day(3),
      },
    });
    // The acceptance only counts while the quote is ACCEPTED (a revised quote is a draft again).
    expect((await status(job)).status).toBe('QUOTED');
    await db.prisma.quote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED' } });
    expect(await status(job)).toEqual({ status: 'ACCEPTED', since: day(3).toISOString() });
  });

  it('measure WO → MEASURED; sent PO → ORDERED; acknowledged → AWAITING_DELIVERY; received → AWAITING_INSTALL; install WO → AWAITING_INVOICE; closed → CLOSED', async () => {
    const job = await seedJob();
    await workOrder(job, 'measure', day(4));
    expect(await status(job)).toEqual({ status: 'MEASURED', since: day(4).toISOString() });
    const p = await po(job, { status: 'SENT', sentAt: day(5) });
    expect(await status(job)).toEqual({ status: 'ORDERED', since: day(5).toISOString() });
    await db.prisma.purchaseOrder.update({
      where: { id: p.id },
      data: { status: 'ACKNOWLEDGED', acknowledgedAt: day(6) },
    });
    expect(await status(job)).toEqual({ status: 'AWAITING_DELIVERY', since: day(6).toISOString() });
    await db.prisma.purchaseOrder.update({
      where: { id: p.id },
      data: { status: 'RECEIVED', receivedAt: day(7) },
    });
    expect(await status(job)).toEqual({ status: 'AWAITING_INSTALL', since: day(7).toISOString() });
    await workOrder(job, 'install', day(8));
    expect(await status(job)).toEqual({ status: 'AWAITING_INVOICE', since: day(8).toISOString() });
    await db.prisma.job.update({ where: { id: job }, data: { closedAt: day(9) } });
    expect(await status(job)).toEqual({ status: 'CLOSED', since: day(9).toISOString() });
  });

  it('a draft or cancelled PO is invisible: the only PO cancelled → back to MEASURED (Review Focus 4)', async () => {
    const job = await seedJob();
    await workOrder(job, 'measure', day(4));
    await po(job, { status: 'DRAFT' });
    await po(job, { status: 'CANCELLED', sentAt: day(5), acknowledgedAt: day(6) });
    expect(await status(job)).toEqual({ status: 'MEASURED', since: day(4).toISOString() });
  });

  it('a rework PO still in draft leaves the job AWAITING_INSTALL', async () => {
    const job = await seedJob();
    await po(job, {
      status: 'RECEIVED',
      sentAt: day(5),
      acknowledgedAt: day(6),
      receivedAt: day(7),
    });
    await po(job, { status: 'DRAFT' });
    expect((await status(job)).status).toBe('AWAITING_INSTALL');
  });

  it('two sent POs: one acknowledged → ORDERED; one received → AWAITING_DELIVERY; both → AWAITING_INSTALL since the later received_at', async () => {
    const job = await seedJob();
    const a = await po(job, { status: 'ACKNOWLEDGED', sentAt: day(5), acknowledgedAt: day(6) });
    const b = await po(job, { status: 'SENT', sentAt: day(5) });
    expect((await status(job)).status).toBe('ORDERED');
    await db.prisma.purchaseOrder.update({
      where: { id: b.id },
      data: { status: 'RECEIVED', acknowledgedAt: day(8), receivedAt: day(8) },
    });
    expect(await status(job)).toEqual({ status: 'AWAITING_DELIVERY', since: day(8).toISOString() });
    await db.prisma.purchaseOrder.update({
      where: { id: a.id },
      data: { status: 'RECEIVED', receivedAt: day(10) },
    });
    expect(await status(job)).toEqual({ status: 'AWAITING_INSTALL', since: day(10).toISOString() });
  });

  it('jobProgress without ids returns every job', async () => {
    const job = await seedJob();
    const all = await jobProgress(db.prisma);
    expect(all.get(job)?.createdAt).toMatch(/Z$/);
    expect(all.size).toBe(await db.prisma.job.count());
  });
});

describe('v_job_progress billing milestones (0010)', () => {
  async function invoice(
    jobId: string,
    kind: string,
    totalCents: bigint,
    issuedAt: Date,
    overdueAt: Date,
  ) {
    const { customerId } = await db.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    return db.prisma.invoice.create({
      data: {
        jobId,
        customerId,
        kind,
        presentation: {},
        subtotalCents: totalCents,
        totalCents,
        number: `INV-P${String(++seq)}`,
        issuedOn: issuedAt,
        dueOn: issuedAt,
        overdueAt,
        snapshot: {},
        issuedAt,
      },
    });
  }
  const pay = (invoiceId: string, amountCents: bigint, receivedAt: Date) =>
    db.prisma.payment.create({
      data: {
        invoiceId,
        provider: 'manual',
        method: 'cash',
        amountCents,
        receivedAt,
        receivedOn: receivedAt,
      },
    });
  const later = new Date('2999-01-01T00:00:00Z');

  it('INVOICED after a deposit is issued; PAID only when a final invoice exists and the job balance is ≤ 0', async () => {
    const job = await seedJob();
    await workOrder(job, 'install', day(8));
    const deposit = await invoice(job, 'deposit', 75311n, day(10), later);
    expect(await status(job)).toEqual({ status: 'INVOICED', since: day(10).toISOString() });
    await pay(deposit.id, 75311n, day(11));
    expect((await status(job)).status).toBe('INVOICED'); // a paid deposit alone is not "paid"
    const final = await invoice(job, 'final', 75311n, day(12), later);
    expect((await status(job)).status).toBe('INVOICED');
    await pay(final.id, 75310n, day(13));
    expect((await status(job)).status).toBe('INVOICED');
    await pay(final.id, 1n, day(14));
    expect(await status(job)).toEqual({ status: 'PAID', since: day(14).toISOString() });
  });

  it('a draft invoice or a credit note alone does not make a job INVOICED', async () => {
    const job = await seedJob();
    const { customerId } = await db.prisma.job.findUniqueOrThrow({ where: { id: job } });
    await db.prisma.invoice.create({
      data: { jobId: job, customerId, kind: 'deposit', presentation: {} },
    });
    expect((await status(job)).status).toBe('NEW');
  });

  it('INVOICE_OVERDUE once overdue_at has passed and a balance remains; not before', async () => {
    const past = await seedJob();
    const overdueAt = new Date(Date.now() - 60_000);
    const inv = await invoice(past, 'deposit', 75311n, day(10), overdueAt);
    expect(await status(past)).toEqual({
      status: 'INVOICE_OVERDUE',
      since: overdueAt.toISOString(),
    });
    await pay(inv.id, 75311n, day(11));
    expect((await status(past)).status).toBe('INVOICED');
    const future = await seedJob();
    await invoice(future, 'deposit', 75311n, day(10), new Date(Date.now() + 60_000));
    expect((await status(future)).status).toBe('INVOICED');
  });

  it('a refund reopens the balance; an issued credit note closes it', async () => {
    const job = await seedJob();
    const final = await invoice(job, 'final', 30125n, day(10), later);
    const p = await pay(final.id, 30125n, day(11));
    expect((await status(job)).status).toBe('PAID');
    await db.prisma.refund.create({
      data: { paymentId: p.id, amountCents: 125n, refundedAt: day(12), refundedOn: day(12) },
    });
    expect((await status(job)).status).toBe('INVOICED');
    const { customerId } = await db.prisma.job.findUniqueOrThrow({ where: { id: job } });
    await db.prisma.invoice.create({
      data: {
        jobId: job,
        customerId,
        kind: 'credit',
        creditedInvoiceId: final.id,
        presentation: {},
        subtotalCents: -125n,
        totalCents: -125n,
        number: `CN-P${String(++seq)}`,
        issuedOn: day(13),
        snapshot: {},
        issuedAt: day(13),
      },
    });
    expect((await status(job)).status).toBe('PAID');
  });
});
