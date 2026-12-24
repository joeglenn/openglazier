import type { Message, OnMyWayResult, Visit } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createFakeLlmDrafter } from '../../shared/llm/llm-drafter.js';
import { MailRejectedError, createFakeMailTransport } from '../../shared/mail/mail-transport.js';
import { codeOf, ownerClient, seedCustomer } from '../sales/sales.test-support.js';
import type { RoutingService } from '../scheduling/index.js';
import {
  buildDbTestApp,
  completeSetup,
  createRecordingJobQueue,
  type Auth,
  type DbTestApp,
} from '../../test-app.js';

const HOUR = 3_600_000;
const TWILIO = {
  TWILIO_ACCOUNT_SID: 'AC1',
  TWILIO_AUTH_TOKEN: 'tok',
  TWILIO_FROM: '+15550100000',
};
const routing: RoutingService = {
  minutes: () => Promise.resolve({ minutes: 23, source: 'straight-line' }),
};

let db: TestDb;
let plain: DbTestApp;
let wired: DbTestApp;
const plainJobs = createRecordingJobQueue();
const wiredJobs = createRecordingJobQueue();
const llm = createFakeLlmDrafter('Hi Jo, we will be there Tuesday.');
const mail = createFakeMailTransport();
let auth: Auth;
beforeAll(async () => {
  db = await startTestDb();
  plain = await buildDbTestApp(db, { jobs: plainJobs, routing, llm: null });
  wired = await buildDbTestApp(db, { jobs: wiredJobs, routing, llm, mail, env: TWILIO });
  auth = await completeSetup(plain);
  await db.prisma.companyProfile.updateMany({ data: { name: 'Example Glass Co.' } });
});
afterAll(async () => {
  await plain.close();
  await wired.close();
  await db.stop();
});

let n = 0;
async function seedJob(customer: Parameters<typeof seedCustomer>[1] = {}) {
  const c = await seedCustomer(db.prisma, {
    name: 'Jo Smith',
    email: 'jo@example.com',
    phoneE164: '+15550100001',
    ...customer,
  });
  const site = await db.prisma.site.create({
    data: { customerId: c.id, address: '1 Example St', lat: 51.05, lng: -114.07 },
  });
  return db.prisma.job.create({
    data: { number: `J-M${String(++n)}`, customerId: c.id, siteId: site.id, title: 'Shower' },
  });
}

describe('job messages', () => {
  it('POST /jobs/:id/messages queues one message.custom job and a queued row; SMS without Twilio → 422 SMS_NOT_CONFIGURED', async () => {
    const api = ownerClient(plain, auth);
    const job = await seedJob();
    plainJobs.sent.length = 0;
    const m = await api.post<Message>(`/api/jobs/${job.id}/messages`, {
      channel: 'email',
      subject: 'Your shower',
      body: '  Glass arrives Monday.  ',
    });
    expect(m).toMatchObject({
      status: 'queued',
      to: 'jo@example.com',
      body: 'Glass arrives Monday.',
    });
    expect(plainJobs.sent).toEqual([
      { queue: 'email.send', data: { template: 'message.custom', messageId: m.id }, opts: {} },
    ]);
    expect(await api.get<Message[]>(`/api/jobs/${job.id}/messages`)).toEqual([m]);
    const sms = await api.raw('POST', `/api/jobs/${job.id}/messages`, {
      channel: 'sms',
      subject: null,
      body: 'Hi',
    });
    expect([sms.statusCode, codeOf(sms)]).toEqual([422, 'SMS_NOT_CONFIGURED']);
    const noSubject = await api.raw('POST', `/api/jobs/${job.id}/messages`, {
      channel: 'email',
      subject: null,
      body: 'Hi',
    });
    expect(noSubject.statusCode).toBe(400);
    const nobody = await seedJob({ email: null });
    const none = await api.raw('POST', `/api/jobs/${nobody.id}/messages`, {
      channel: 'email',
      subject: 'S',
      body: 'Hi',
    });
    expect([none.statusCode, codeOf(none)]).toEqual([422, 'NO_ADDRESS']);
    const sent = await ownerClient(wired, auth).post<Message>(`/api/jobs/${job.id}/messages`, {
      channel: 'sms',
      subject: null,
      body: 'Hi',
    });
    expect(wiredJobs.sent.at(-1)).toMatchObject({
      queue: 'sms.send',
      data: { template: 'message.custom', messageId: sent.id },
    });
  });

  it('message-drafts is 404 without LLM config and returns the fake drafter text with it', async () => {
    const job = await seedJob();
    await db.prisma.diaryEntry.create({
      data: { jobId: job.id, kind: 'note', body: 'Accepted at $1,434.50, glass ordered' },
    });
    const body = { channel: 'sms', intent: 'say the glass is in' };
    const off = await ownerClient(plain, auth).raw(
      'POST',
      `/api/jobs/${job.id}/message-drafts`,
      body,
    );
    expect(off.statusCode).toBe(404);
    const draft = await ownerClient(wired, auth).post<{ body: string }>(
      `/api/jobs/${job.id}/message-drafts`,
      body,
    );
    expect(draft).toEqual({ body: 'Hi Jo, we will be there Tuesday.' });
    const { prompt } = llm.calls.at(-1) ?? { prompt: '' };
    expect(prompt).toContain('Customer first name: Jo\n');
    expect(prompt).toContain('Job: Shower');
    expect(prompt).toContain('Accepted at [amount], glass ordered');
    expect(prompt).toContain('say the glass is in');
    expect(prompt).not.toContain('1 Example St');
  });
});

describe('integrations', () => {
  it('shows what is configured; the test email reports the SMTP reply text', async () => {
    const api = ownerClient(wired, auth);
    expect(await api.get('/api/settings/integrations')).toEqual({
      mail: 'smtp',
      stripe: null,
      sms: true,
      llm: true,
    });
    const test = () =>
      api.post('/api/settings/integrations/test-email', { to: 'owner@example.com' });
    expect(await test()).toEqual({ ok: true, error: null });
    expect(mail.sent.at(-1)?.to).toBe('owner@example.com');
    mail.failNext(new MailRejectedError('550 5.7.1 relay denied'));
    expect(await test()).toEqual({ ok: false, error: '550 5.7.1 relay denied' });
  });
});

describe('visits', () => {
  async function visit(customer: Parameters<typeof seedCustomer>[1] = {}) {
    const job = await seedJob(customer);
    const wo = await db.prisma.workOrder.create({
      data: { jobId: job.id, number: `WO-M${String(++n)}`, kind: 'install', status: 'ISSUED' },
    });
    const start = new Date(Date.now() + 72 * HOUR);
    return ownerClient(plain, auth).post<Visit>(`/api/work-orders/${wo.id}/visits`, {
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 4 * HOUR).toISOString(),
    });
  }

  it('on-my-way without Twilio returns an sms: link with the ETA text; with Twilio queues sms.send', async () => {
    const v = await visit();
    const here = { lat: 51.0, lng: -114.0 };
    const off = await ownerClient(plain, auth).post<OnMyWayResult>(
      `/api/visits/${v.id}/on-my-way`,
      here,
    );
    expect(off).toEqual({
      sent: false,
      etaMinutes: 23,
      smsUri: `sms:+15550100001?&body=${encodeURIComponent('Hi Jo Smith, Example Glass Co. is on the way, about 23 minutes out.')}`,
    });
    const on = await ownerClient(wired, auth).post<OnMyWayResult>(
      `/api/visits/${v.id}/on-my-way`,
      {},
    );
    expect(on).toEqual({ sent: true, etaMinutes: null, smsUri: null });
    expect(wiredJobs.sent.at(-1)).toEqual({
      queue: 'sms.send',
      data: { template: 'visit.on-my-way', visitId: v.id, etaMinutes: null },
      opts: {},
    });
    const noPhone = await visit({ phoneE164: null });
    const res = await ownerClient(plain, auth).raw(
      'POST',
      `/api/visits/${noPhone.id}/on-my-way`,
      {},
    );
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'NO_PHONE']);
  });

  it('rescheduling a visit that has an appointment link queues visit.changed once per new start', async () => {
    const api = ownerClient(plain, auth);
    const v = await visit();
    const changed = () =>
      plainJobs.sent.filter((s) => 'template' in s.data && s.data.template === 'visit.changed');
    const moved = (x: Visit, hours: number) =>
      api.put<Visit>(`/api/visits/${x.id}`, {
        ...x,
        startsAt: new Date(Date.parse(x.startsAt) + hours * HOUR).toISOString(),
        endsAt: new Date(Date.parse(x.endsAt) + hours * HOUR).toISOString(),
      });
    const before = await moved(v, 1);
    expect(changed()).toEqual([]); // no link sent yet
    await api.post(`/api/visits/${v.id}/appointment-link`, {});
    const after = await moved(before, 1);
    const notes = await api.put<Visit>(`/api/visits/${v.id}`, {
      ...after,
      notes: 'Bring the ladder',
    });
    expect(notes.notes).toBe('Bring the ladder');
    expect(changed()).toEqual([
      {
        queue: 'email.send',
        data: { template: 'visit.changed', visitId: v.id },
        opts: { singletonKey: `visit.changed:${v.id}:${after.startsAt}` },
      },
    ]);
  });
});
