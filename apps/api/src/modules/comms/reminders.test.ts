import { REMINDERS_DEFAULTS, zonedToUtc } from '@openglazier/contracts';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrisma } from '../../shared/db/prisma.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import type { JobData } from '../../shared/jobs/queues.js';
import { createFakeMailTransport } from '../../shared/mail/mail-transport.js';
import { createFakePdfRenderer } from '../../shared/pdf/pdf-renderer.js';
import { ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type Auth,
  type DbTestApp,
  type RecordingJobQueue,
} from '../../test-app.js';
import { runCli } from '../../cli.js';
import { inSendingHours, sweepReminders } from './reminders.js';
import { createSendHandlers } from './send.js';

// A zone with stable rules, so no expectation depends on the machine's tzdata.
const TZ = 'America/Regina';
const at = (date: string, time: string) => zonedToUtc(date, time, TZ);
const DAY_MS = 86_400_000;

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
  await db.prisma.companyProfile.updateMany({ data: { timezone: TZ, name: 'Example Glass Co.' } });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let n = 0;
async function customer(extra: Parameters<typeof seedCustomer>[1] = {}) {
  const c = await seedCustomer(db.prisma, { phoneE164: '+15550100001', ...extra });
  const job = await db.prisma.job.create({
    data: { number: `J-R${String(++n)}`, customerId: c.id, title: 'Shower' },
  });
  return { c, job };
}

/** An issued, unpaid SYNTHETIC invoice due on `dueOn` ($753.11). */
async function invoiceDue(dueOn: string, extra: Parameters<typeof seedCustomer>[1] = {}) {
  const { job } = await customer(extra);
  return db.prisma.invoice.create({
    data: {
      jobId: job.id,
      customerId: job.customerId,
      kind: 'deposit',
      presentation: {},
      number: `INV-R${String(++n)}`,
      issuedOn: new Date('2027-01-30'),
      dueOn: new Date(dueOn),
      overdueAt: zonedToUtc('2027-03-02', '00:00', TZ),
      snapshot: {},
      subtotalCents: 71725n,
      taxCents: 3586n,
      totalCents: 75311n,
      issuedAt: new Date('2027-01-30T18:00:00Z'),
    },
  });
}

/** What one sweep at `now` queued for `subjectId`. */
async function sweep(now: Date, subjectId: string, prisma = db.prisma, smsConfigured = false) {
  const jobs = createRecordingJobQueue();
  const count = await sweepReminders({ prisma, jobs, smsConfigured, now });
  return { count, sent: mine(jobs, subjectId) };
}
const mine = (jobs: RecordingJobQueue, id: string) =>
  jobs.sent
    .filter((s) => Object.values(s.data).includes(id))
    .map((s) => [s.queue, (s.data as { reminderKey?: string }).reminderKey]);
const keys = async (subjectId: string, prisma = db.prisma) =>
  (await prisma.reminderSent.findMany({ where: { subjectId }, orderBy: { key: 'asc' } })).map(
    (r) => r.key,
  );

describe('reminder sweep', () => {
  it('sending hours run from quietEndHour to quietStartHour, also across midnight', () => {
    expect([7, 8, 19, 20].map((h) => inSendingHours(h, REMINDERS_DEFAULTS))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const night = { ...REMINDERS_DEFAULTS, quietStartHour: 2, quietEndHour: 22 };
    expect([21, 22, 1, 2].map((h) => inSendingHours(h, night))).toEqual([false, true, true, false]);
  });

  it('an invoice due 2027-03-01 gets invoice.reminder:1 on local 2027-03-02 after 08:00 and :7 on 2027-03-08; nothing at 07:45 (Review Focus 9)', async () => {
    const inv = await invoiceDue('2027-03-01');
    expect((await sweep(at('2027-03-01', '19:00'), inv.id)).sent).toEqual([]);
    expect((await sweep(at('2027-03-02', '07:45'), inv.id)).sent).toEqual([]);
    expect((await sweep(at('2027-03-02', '08:00'), inv.id)).sent).toEqual([
      ['email.send', 'invoice.reminder:1'],
    ]);
    expect((await sweep(at('2027-03-07', '19:59'), inv.id)).sent).toEqual([]);
    expect((await sweep(at('2027-03-08', '08:00'), inv.id, db.prisma, true)).sent).toEqual([
      ['email.send', 'invoice.reminder:7'],
      ['sms.send', 'invoice.reminder:7'],
    ]);
    expect((await sweep(at('2027-03-08', '09:00'), inv.id)).sent).toEqual([]);
    expect(await keys(inv.id)).toEqual(['invoice.reminder:1', 'invoice.reminder:7']);
  });

  it('two sweeps at the same instant queue one job (Review Focus 6)', async () => {
    const inv = await invoiceDue('2027-03-01');
    const now = at('2027-03-02', '10:00');
    const [a, b] = await Promise.all([sweep(now, inv.id), sweep(now, inv.id)]);
    expect([...a.sent, ...b.sent]).toEqual([['email.send', 'invoice.reminder:1']]);
  });

  it('paid between the sweep and the send → the handler skips it', async () => {
    const inv = await invoiceDue('2027-03-01');
    const jobs = createRecordingJobQueue();
    await sweepReminders({
      prisma: db.prisma,
      jobs,
      smsConfigured: false,
      now: at('2027-03-02', '10:00'),
    });
    const queued = jobs.sent.find((s) => Object.values(s.data).includes(inv.id));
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
    const mail = createFakeMailTransport();
    const send = createSendHandlers({
      prisma: db.prisma,
      mail,
      sms: null,
      pdf: createFakePdfRenderer(),
      storage: t.deps.storage,
      jobs,
      clock: () => new Date(),
      log: pino({ level: 'silent' }),
    });
    await send.email(queued?.data as JobData['email.send'], { jobId: crypto.randomUUID() });
    expect(mail.sent).toEqual([]);
    expect(await db.prisma.message.count({ where: { jobId: inv.jobId } })).toBe(0);
  });

  it('after pg_dump + restore of a swept database the next sweep queues nothing; from a dump before the sweep it is sent once', async () => {
    const inv = await invoiceDue('2027-03-01');
    const now = at('2027-03-02', '11:00');
    const { container } = db;
    const sh = async (cmd: string) => {
      const r = await container.exec(['sh', '-c', cmd]);
      if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.output}`);
    };
    const u = container.getUsername();
    const name = container.getDatabase();
    await sh(`pg_dump -U ${u} -d ${name} -Fc -f /tmp/before.dump`);
    expect((await sweep(now, inv.id)).sent).toEqual([['email.send', 'invoice.reminder:1']]);
    await sh(`pg_dump -U ${u} -d ${name} -Fc -f /tmp/after.dump`);
    for (const [dump, expected] of [
      ['after', []],
      ['before', [['email.send', 'invoice.reminder:1']]],
    ] as const) {
      await sh(
        `createdb -U ${u} restored_${dump} && pg_restore -U ${u} --no-owner -d restored_${dump} /tmp/${dump}.dump`,
      );
      const url = new URL(db.url);
      url.pathname = `/restored_${dump}`;
      const restored = createPrisma(url.toString());
      try {
        expect((await sweep(new Date(now.getTime() + 60_000), inv.id, restored)).sent).toEqual(
          expected,
        );
        expect((await sweep(new Date(now.getTime() + 120_000), inv.id, restored)).sent).toEqual([]);
      } finally {
        await restored.$disconnect();
      }
    }
  });

  it('down for 8 days: due+1 and due+7 both due → only :7 is queued, both rows written', async () => {
    const inv = await invoiceDue('2027-03-01');
    expect((await sweep(at('2027-03-09', '08:30'), inv.id)).sent).toEqual([
      ['email.send', 'invoice.reminder:7'],
    ]);
    expect(await keys(inv.id)).toEqual(['invoice.reminder:1', 'invoice.reminder:7']);
  });

  it('quote follow-ups at 3 and 7 days; an accepted quote gets none', async () => {
    const sentAt = at('2027-02-01', '09:00');
    const quote = async (status: string) => {
      const { job } = await customer();
      return db.prisma.quote.create({
        data: {
          jobId: job.id,
          number: `Q-R${String(++n)}`,
          status,
          sentAt,
          expiresAt: new Date(sentAt.getTime() + 30 * DAY_MS),
        },
      });
    };
    const open = await quote('SENT');
    const won = await quote('ACCEPTED');
    const when = (days: number) => new Date(sentAt.getTime() + days * DAY_MS);
    expect((await sweep(when(2.9), open.id)).sent).toEqual([]);
    expect((await sweep(when(3), open.id)).sent).toEqual([['email.send', 'quote.follow-up:3']]);
    expect((await sweep(when(7), open.id)).sent).toEqual([['email.send', 'quote.follow-up:7']]);
    expect((await sweep(when(7), won.id)).sent).toEqual([]);
    expect(await keys(won.id)).toEqual([]);
  });

  it('reminders_opt_out customers get none; PUT /settings/reminders is audited', async () => {
    const inv = await invoiceDue('2027-03-01', { remindersOptOut: true });
    expect((await sweep(at('2027-03-02', '12:00'), inv.id)).sent).toEqual([]);
    const api = ownerClient(t, auth);
    expect(await api.get('/api/settings/reminders')).toEqual(REMINDERS_DEFAULTS);
    const off = {
      ...REMINDERS_DEFAULTS,
      paymentDue: { ...REMINDERS_DEFAULTS.paymentDue, enabled: false },
    };
    expect(await api.put('/api/settings/reminders', off)).toEqual(off);
    const audits = await db.prisma.auditLog.findMany({
      where: { action: 'settings.reminders.update' },
    });
    expect(audits).toHaveLength(1);
    const later = await invoiceDue('2027-03-01');
    expect((await sweep(at('2027-03-02', '12:00'), later.id)).sent).toEqual([]);
    await api.put('/api/settings/reminders', REMINDERS_DEFAULTS);
  });

  it('`openglazier sweep-reminders` runs one sweep now and says how many documents it queued', async () => {
    const out: string[] = [];
    const io = {
      prisma: db.prisma,
      clock: () => new Date(),
      print: (l: string) => out.push(l),
      readStdin: () => Promise.resolve(''),
    };
    expect(await runCli(['sweep-reminders'], { ...io, sweep: () => Promise.resolve(2) })).toBe(0);
    expect(out).toEqual(['Queued reminders for 2 document(s).']);
    expect(await runCli(['sweep-reminders'], io)).toBe(2); // no sweep wired: usage
  });

  it('saving and resetting a message template are both audited', async () => {
    const api = ownerClient(t, auth);
    const url = '/api/settings/message-templates/email/invoice.reminder';
    await api.put(url, { subject: 'Overdue {{number}}', body: 'Hi {{customer}}. {{link}}' });
    expect((await api.raw('DELETE', url)).statusCode).toBe(204);
    const audits = await db.prisma.auditLog.findMany({
      where: { action: 'settings.templates.update' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((a) => a.diff)).toEqual([
      {
        channel: 'email',
        key: 'invoice.reminder',
        subject: 'Overdue {{number}}',
        body: 'Hi {{customer}}. {{link}}',
      },
      { channel: 'email', key: 'invoice.reminder', reset: true },
    ]);
  });
});
