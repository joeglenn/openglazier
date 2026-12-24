import type { Customer } from '@openglazier/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { twilioSignature } from '../../shared/sms/twilio.js';
import { ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';

const BASE = 'https://glass.example.com';
const URL_SIGNED = `${BASE}/api/webhooks/twilio/sms`;

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, {
    env: { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+15550100000' },
  });
  auth = await completeSetup(t);
  await db.prisma.instanceSettings.updateMany({ data: { publicBaseUrl: BASE } });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let sid = 0;
function inbound(body: string, from: string, signature?: string) {
  const params = { MessageSid: `SM${String(++sid)}`, From: from, To: '+15550100000', Body: body };
  return {
    params,
    send: (p = params) =>
      t.app.inject({
        method: 'POST',
        url: '/api/webhooks/twilio/sms',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-twilio-signature': signature ?? twilioSignature('tok', URL_SIGNED, p),
        },
        payload: new URLSearchParams(p).toString(),
      }),
  };
}

it('a forged X-Twilio-Signature is 403 and writes nothing; a valid one pins an sms diary entry on the latest open job (Review Focus 10)', async () => {
  const c = await seedCustomer(db.prisma, { name: 'Jo Smith', phoneE164: '+15550100001' });
  await db.prisma.job.create({
    data: { number: 'J-I1', customerId: c.id, title: 'Old', closedAt: new Date() },
  });
  const job = await db.prisma.job.create({
    data: { number: 'J-I2', customerId: c.id, title: 'Shower' },
  });
  const forged = await inbound('Hi', '+15550100001', 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=').send();
  expect(forged.statusCode).toBe(403);
  // Signed for the internal address instead of the public URL.
  const msg = inbound('Hi', '+15550100001');
  const internal = await inbound(
    'Hi',
    '+15550100001',
    twilioSignature('tok', 'http://127.0.0.1:3000/api/webhooks/twilio/sms', msg.params),
  ).send();
  expect(internal.statusCode).toBe(403);
  expect(await db.prisma.message.count()).toBe(0);

  const ok = await msg.send();
  expect([ok.statusCode, ok.headers['content-type'], ok.body]).toEqual([
    200,
    'text/xml',
    '<Response/>',
  ]);
  expect((await msg.send()).statusCode).toBe(200); // Twilio's retry is applied once
  const rows = await db.prisma.message.findMany();
  expect(rows.map((r) => [r.direction, r.status, r.jobId, r.from, r.body])).toEqual([
    ['in', 'received', job.id, '+15550100001', 'Hi'],
  ]);
  const entries = await db.prisma.diaryEntry.findMany({ where: { jobId: job.id } });
  expect(entries.map((e) => [e.kind, e.pinned, e.body])).toEqual([
    ['sms', true, 'SMS from Jo Smith <+15550100001>: Hi'],
  ]);
  const stranger = await inbound('Who is this?', '+15550100999').send();
  expect(stranger.statusCode).toBe(200);
  expect(
    (await db.prisma.message.findFirst({ where: { from: '+15550100999' } }))?.jobId,
  ).toBeNull();
});

it('STOP sets reminders_opt_out; START clears it', async () => {
  const c = await seedCustomer(db.prisma, { name: 'Ann Lee', phoneE164: '+15550100002' });
  const api = ownerClient(t, auth);
  const optOut = async () => (await api.get<Customer>(`/api/customers/${c.id}`)).remindersOptOut;
  expect(await optOut()).toBe(false);
  await inbound(' stop ', '+15550100002').send();
  expect(await optOut()).toBe(true);
  await inbound('START', '+15550100002').send();
  expect(await optOut()).toBe(false);
});

it('STOP from a number two customers share opts both out (Twilio stops every text to it)', async () => {
  const a = await seedCustomer(db.prisma, { name: 'Bo Ng', phoneE164: '+15550100009' });
  const b = await seedCustomer(db.prisma, { name: 'Cy Ng', phoneE164: '+15550100009' });
  await inbound('STOP', '+15550100009').send();
  const rows = await db.prisma.customer.findMany({ where: { id: { in: [a.id, b.id] } } });
  expect(rows.map((r) => r.remindersOptOut)).toEqual([true, true]);
});
