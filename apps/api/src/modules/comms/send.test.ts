import type { Visit } from '@openglazier/contracts';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_SNAPSHOT } from '../../../../../packages/contracts/src/fixtures.test-support.js';
import { SYNTHETIC_INVOICE } from '../../../../../packages/documents/src/fixtures.test-support.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createJobQueue, createQueues, type JobQueue } from '../../shared/jobs/job-queue.js';
import { startWorkers } from '../../shared/jobs/workers.js';
import {
  MailRejectedError,
  createFakeMailTransport,
  type MailMessage,
} from '../../shared/mail/mail-transport.js';
import { createFakePdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import { createFakeSmsGateway } from '../../shared/sms/sms-gateway.js';
import { ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type Auth,
  type DbTestApp,
  type RecordingJobQueue,
} from '../../test-app.js';
import { createSendHandlers, type SendDeps } from './send.js';

const HOUR = 3_600_000;
const silent = pino({ level: 'silent' });

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  await db.prisma.companyProfile.updateMany({
    data: { name: 'Example Glass Co.', email: 'office@example.com', phone: '+15550100000' },
  });
  await db.prisma.instanceSettings.updateMany({
    data: { publicBaseUrl: 'https://glass.example.com' },
  });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

function harness(o: { sms?: boolean; jobs?: JobQueue } = {}) {
  const fake = createFakeMailTransport();
  // Mail to dead@example.com never gets through (a refused connection, so pg-boss retries).
  const mail = {
    ...fake,
    send: (m: MailMessage) =>
      m.to === 'dead@example.com' ? Promise.reject(new Error('Connection refused')) : fake.send(m),
  };
  const sms = o.sms ? createFakeSmsGateway() : null;
  const jobs = o.jobs ?? createRecordingJobQueue();
  const deps: SendDeps = {
    prisma: db.prisma,
    mail,
    sms,
    pdf: createFakePdfRenderer(),
    storage: t.deps.storage,
    jobs,
    clock: () => new Date(),
    log: silent,
  };
  return { mail, sms, jobs, deps, send: createSendHandlers(deps) };
}

let n = 0;
async function seedJob(customer: Parameters<typeof seedCustomer>[1] = {}) {
  const c = await seedCustomer(db.prisma, {
    name: 'Jo Smith',
    email: 'jo@example.com',
    ...customer,
  });
  const job = await db.prisma.job.create({
    data: { number: `J-S${String(++n)}`, customerId: c.id, title: 'Shower' },
  });
  return { customer: c, job };
}

/** An issued SYNTHETIC invoice (the documents fixture), written straight to the database. */
async function issuedInvoice(customer: Parameters<typeof seedCustomer>[1] = {}) {
  const { job } = await seedJob(customer);
  const number = `INV-S${String(++n)}`;
  const inv = await db.prisma.invoice.create({
    data: {
      jobId: job.id,
      customerId: job.customerId,
      kind: 'deposit',
      presentation: {},
      number,
      issuedOn: new Date('2027-03-01'),
      dueOn: new Date('2027-03-31'),
      overdueAt: new Date('2027-04-01T06:00:00Z'),
      snapshot: { ...SYNTHETIC_INVOICE, number, kind: 'deposit', totalInvoicedOnJob: null },
      subtotalCents: 71725n,
      taxCents: 3586n,
      totalCents: 75311n,
      issuedAt: new Date(),
    },
  });
  return { job, inv };
}

const diary = (jobId: string) =>
  db.prisma.diaryEntry.findMany({ where: { jobId }, orderBy: { createdAt: 'asc' } });
const ctx = (jobId = crypto.randomUUID()) => ({ jobId });

describe('send handlers', () => {
  it('quote.accepted is mailed to the company email; no customer diary entry', async () => {
    const { job } = await seedJob();
    const quote = await db.prisma.quote.create({
      data: { jobId: job.id, number: 'Q-0001', status: 'ACCEPTED' },
    });
    const [option] = SYNTHETIC_SNAPSHOT.options;
    const rev = await db.prisma.quoteRevision.create({
      data: {
        quoteId: quote.id,
        revNo: 1,
        presentation: SYNTHETIC_SNAPSHOT.presentation,
        validDays: 30,
        snapshot: SYNTHETIC_SNAPSHOT,
        sentAt: new Date(),
        options: { create: [{ id: option?.id ?? '', label: option?.label ?? '' }] },
      },
    });
    await db.prisma.acceptance.create({
      data: {
        quoteRevisionId: rev.id,
        optionId: option?.id ?? '',
        name: 'Jo Smith',
        ip: '192.0.2.1',
        userAgent: 'test',
        acceptedAt: new Date(),
      },
    });
    const h = harness();
    await h.send.email({ template: 'quote.accepted', quoteId: quote.id }, ctx());
    expect(h.mail.sent).toHaveLength(1);
    expect(h.mail.sent[0]).toMatchObject({
      to: 'office@example.com',
      subject: 'Quote Q-0001 accepted',
      text: `Jo Smith accepted ${option?.label ?? ''} on quote Q-0001 for Jo Smith.`,
      attachments: [],
    });
    expect(await diary(job.id)).toEqual([]);
    const [msg] = await db.prisma.message.findMany({ where: { jobId: job.id } });
    expect(msg).toMatchObject({ status: 'sent', template: 'quote.accepted', customerId: null });
    // With no SMTP_URL the notice is only a skipped row: no pinned note in the owner's own diary.
    const logged = createSendHandlers({ ...h.deps, mail: { ...h.mail, kind: 'log' } });
    await logged.email({ template: 'quote.accepted', quoteId: quote.id }, ctx());
    expect(await diary(job.id)).toEqual([]);
  });

  it('invoice.issued mails the customer with the PDF attached and adds an email diary entry; SMS twin when configured', async () => {
    const { job, inv } = await issuedInvoice({ phoneE164: '+15550100001' });
    const h = harness({ sms: true });
    await h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, ctx());
    const [m] = h.mail.sent;
    expect(m?.to).toBe('jo@example.com');
    expect(m?.subject).toBe(`Invoice ${inv.number ?? ''} from Example Glass Co.`);
    expect(m?.text).toMatch(/for \$753\.11 is attached, due March 31, 2027/);
    expect(m?.text).toMatch(/https:\/\/glass\.example\.com\/i\/[A-Za-z0-9_-]{43}/);
    expect(m?.text).toMatch(/--\nExample Glass Co\.\n\+15550100000 · office@example\.com$/);
    expect(m?.html).toContain('<a href="https://glass.example.com/i/');
    expect(m?.attachments.map((a) => [a.filename, a.contentType])).toEqual([
      [`${inv.number ?? ''}.pdf`, 'application/pdf'],
    ]);
    expect(new TextDecoder().decode(m?.attachments[0]?.content).startsWith('%PDF-FAKE')).toBe(true);
    const entries = await diary(job.id);
    expect(entries.map((e) => [e.kind, e.pinned])).toEqual([['email', false]]);
    expect(entries[0]?.body).toMatch(/^Email to Jo Smith <jo@example\.com>: Invoice INV-S\d+ from/);
    expect((h.jobs as RecordingJobQueue).sent).toEqual([
      { queue: 'sms.send', data: { template: 'invoice.issued', invoiceId: inv.id }, opts: {} },
    ]);
    await h.send.sms({ template: 'invoice.issued', invoiceId: inv.id }, ctx());
    expect(h.sms?.sent).toEqual([
      {
        to: '+15550100001',
        body: expect.stringMatching(
          /^Hi Jo Smith, invoice INV-S\d+ .* Example Glass Co\.$/,
        ) as string,
      },
    ]);
  });

  it('payment.receipt says the balance right after that payment, as the receipt PDF does, even once a later payment is in', async () => {
    const { inv } = await issuedInvoice();
    const pay = (cents: bigint, at: string) =>
      db.prisma.payment.create({
        data: {
          invoiceId: inv.id,
          provider: 'manual',
          method: 'cash',
          amountCents: cents,
          receivedAt: new Date(at),
          receivedOn: new Date(at.slice(0, 10)),
        },
      });
    const first = await pay(30000n, '2027-03-02T18:00:00Z');
    await pay(45311n, '2027-03-03T18:00:00Z');
    const h = harness();
    await h.send.email({ template: 'payment.receipt', paymentId: first.id }, ctx());
    const [m] = h.mail.sent;
    expect(m?.text).toMatch(
      /we received \$300\.00 on March 2, 2027 .* Balance remaining: \$453\.11\./,
    );
    expect(m?.attachments.map((a) => a.filename)).toEqual([
      `Receipt-${inv.number ?? ''}-2027-03-02.pdf`,
    ]);
  });

  it('a retried job with the same pg-boss id sends once', async () => {
    const { inv } = await issuedInvoice();
    const h = harness();
    const c = ctx();
    await h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, c);
    await h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, c);
    expect(h.mail.sent).toHaveLength(1);
  });

  it('a 550 is permanent: status failed, pinned diary entry, the handler resolves (Review Focus 7)', async () => {
    const { job, inv } = await issuedInvoice();
    const h = harness();
    h.mail.failNext(new MailRejectedError('550 5.1.1 no such user'));
    await h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, ctx());
    const [msg] = await db.prisma.message.findMany({ where: { jobId: job.id } });
    expect(msg).toMatchObject({ status: 'failed', error: '550 5.1.1 no such user' });
    expect((await diary(job.id)).map((e) => [e.body, e.pinned])).toEqual([
      ['Email to Jo Smith <jo@example.com> failed: 550 5.1.1 no such user', true],
    ]);
  });

  it('a timeout rethrows; the dead-letter handler pins "failed after 5 retries"', async () => {
    const { job, inv } = await issuedInvoice();
    const h = harness();
    h.mail.failNext(new Error('Connection timeout'));
    const c = ctx();
    await expect(
      h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, c),
    ).rejects.toThrow(/timeout/);
    expect((await db.prisma.message.findFirst({ where: { jobId: job.id } }))?.status).toBe(
      'queued',
    );
    await h.send.emailDead(
      { template: 'invoice.issued', invoiceId: inv.id },
      {
        jobId: crypto.randomUUID(),
        sourceId: c.jobId,
        sourceOutput: { message: 'Connection timeout' },
      },
    );
    expect((await db.prisma.message.findFirst({ where: { jobId: job.id } }))?.status).toBe(
      'failed',
    );
    expect((await diary(job.id)).map((e) => [e.body, e.pinned])).toEqual([
      ['Email to Jo Smith <jo@example.com> failed after 5 retries: Connection timeout', true],
    ]);
  });

  it('a customer with no email: skipped and a pinned "Not emailed" entry', async () => {
    const { job, inv } = await issuedInvoice({ email: null });
    const h = harness();
    await h.send.email({ template: 'invoice.issued', invoiceId: inv.id }, ctx());
    expect(h.mail.sent).toEqual([]);
    expect((await db.prisma.message.findFirst({ where: { jobId: job.id } }))?.status).toBe(
      'skipped',
    );
    expect((await diary(job.id)).map((e) => [e.body, e.pinned])).toEqual([
      ['Not emailed: Jo Smith has no email address (invoice.issued)', true],
    ]);
  });

  it('SMTP_URL unset (the log transport): nothing is sent, the message is skipped with the reason and the diary is pinned', async () => {
    const { job, inv } = await issuedInvoice();
    const h = harness();
    const logged = { ...h.mail, kind: 'log' as const };
    const send = createSendHandlers({ ...h.deps, mail: logged });
    await send.email({ template: 'invoice.issued', invoiceId: inv.id }, ctx());
    expect(h.mail.sent).toEqual([]);
    expect(await db.prisma.message.findFirst({ where: { jobId: job.id } })).toMatchObject({
      status: 'skipped',
      error: 'Email is not set up: SMTP_URL is not set',
    });
    expect((await diary(job.id)).map((e) => [e.body, e.pinned])).toEqual([
      ['Not emailed: email is not set up, SMTP_URL is not set (invoice.issued)', true],
    ]);
  });

  it('an invoice reminder for a paid invoice is dropped with no message row', async () => {
    const { job, inv } = await issuedInvoice();
    await db.prisma.payment.create({
      data: {
        invoiceId: inv.id,
        provider: 'manual',
        method: 'cash',
        amountCents: 75311n,
        receivedAt: new Date(),
        receivedOn: new Date('2027-03-02'),
      },
    });
    const h = harness();
    await h.send.email(
      { template: 'invoice.reminder', invoiceId: inv.id, reminderKey: 'x' },
      ctx(),
    );
    expect(h.mail.sent).toEqual([]);
    expect(await db.prisma.message.count({ where: { jobId: job.id } })).toBe(0);
  });
});

describe('real pg-boss', () => {
  let boss: PgBoss;
  let app: DbTestApp;
  beforeAll(async () => {
    boss = new PgBoss(db.url);
    await boss.start();
    await createQueues(boss);
    app = await buildDbTestApp(db, { jobs: createJobQueue(boss) });
  });
  afterAll(async () => {
    await boss.stop({ graceful: false });
    await app.close();
  });

  const settled = async () =>
    (
      await db.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint n FROM pgboss.job
        WHERE name IN ('email.send', 'email.dead') AND state NOT IN ('completed', 'failed')`
    )[0]?.n;

  it('a due visit reminder is mailed once, the one for the start a moved visit left is dropped, and a job out of retries is pinned', async () => {
    const api = ownerClient(app, auth);
    const { job } = await seedJob();
    const wo = await db.prisma.workOrder.create({
      data: { jobId: job.id, number: `WO-S${String(++n)}`, kind: 'install', status: 'ISSUED' },
    });
    // Both under 24 h away, so each reminder is due at once (startAfter = now).
    const start = new Date(Date.now() + 3 * HOUR);
    const v = await api.post<Visit>(`/api/work-orders/${wo.id}/visits`, {
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 4 * HOUR).toISOString(),
    });
    await api.put<Visit>(`/api/visits/${v.id}`, {
      ...v,
      startsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
      endsAt: new Date(start.getTime() + 6 * HOUR).toISOString(),
    });
    const dead = await issuedInvoice({ email: 'dead@example.com' });
    const jobs = createJobQueue(boss);
    await db.prisma.$transaction((tx) =>
      jobs.send(
        tx,
        'email.send',
        { template: 'invoice.issued', invoiceId: dead.inv.id },
        { retryLimit: 0 },
      ),
    );

    const h = harness({ jobs });
    await startWorkers(boss, {
      'email.send': { concurrency: 1, handler: h.send.email },
      'email.dead': { concurrency: 1, handler: h.send.emailDead },
    });
    await vi.waitFor(async () => {
      expect(await settled()).toBe(0n);
      expect((await db.prisma.message.findFirst({ where: { jobId: dead.job.id } }))?.status).toBe(
        'failed',
      );
    }, 30_000);
    expect(h.mail.sent.map((m) => m.subject)).toEqual([
      expect.stringMatching(/^Reminder: your install on /) as string,
    ]);
    expect((await diary(dead.job.id)).map((e) => [e.body, e.pinned])).toEqual([
      ['Email to Jo Smith <dead@example.com> failed after 5 retries: Connection refused', true],
    ]);
  });
});
