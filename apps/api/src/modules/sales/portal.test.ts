import type { Job, PortalQuote, Quote, SendResult } from '@openglazier/contracts';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { createJobQueue, createQueues } from '../../shared/jobs/job-queue.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';
import { hashToken } from './application/links.js';
import { codeOf, first, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let boss: PgBoss;
let t: DbTestApp;
let auth: Auth;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  boss = new PgBoss(db.url);
  await boss.start();
  await createQueues(boss);
  t = await buildDbTestApp(db, { jobs: createJobQueue(boss) });
  auth = await completeSetup(t);
  api = ownerClient(t, auth);
});
afterAll(async () => {
  await t.close();
  await boss.stop({ graceful: false });
  await db.stop();
});

let job: Job;
let q: Quote;
let token: string;
let optionId: string;
let ip = 0;
/** Each test is its own client, so the per-IP limits never mix tests. */
let client: string;
beforeEach(async () => {
  ip += 1;
  client = `203.0.113.${String(ip)}`;
  const c = await seedCustomer(db.prisma);
  job = await api.post<Job>('/api/jobs', { customerId: c.id, title: 'Ensuite' });
  const empty = await api.post<Quote>(`/api/jobs/${job.id}/quotes`);
  optionId = first(empty.revision.options).id;
  const withLines = await api.post<Quote>(`/api/quote-options/${optionId}/lines`, {
    version: empty.version,
    line: { kind: 'manual', description: 'Mirror', qty: 1, unitPrice: { cents: '143450' } },
  });
  const sent = await api.post<SendResult>(`/api/quotes/${empty.id}/send`, {
    version: withLines.version,
  });
  q = sent.quote;
  token = sent.portalUrl.split('/p/')[1] ?? '';
});

const portalRaw = (tok: string, headers: Record<string, string> = {}) =>
  t.app.inject({ url: `/api/portal/${tok}`, headers: { 'x-forwarded-for': client, ...headers } });
const portal = async (tok = token) => (await portalRaw(tok)).json<PortalQuote>();
const acceptRaw = (
  tok = token,
  body: object = { optionId, name: 'Jo Smith' },
  headers: Record<string, string> = {},
) =>
  t.app.inject({
    method: 'POST',
    url: `/api/portal/${tok}/accept`,
    payload: body,
    headers: { 'x-forwarded-for': client, ...headers },
  });
const status = async () =>
  (await db.prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).status;
const diaryBodies = async () =>
  (
    await db.prisma.diaryEntry.findMany({ where: { jobId: job.id }, orderBy: { createdAt: 'asc' } })
  ).map((d) => d.body);
const emailJobs = async () =>
  (
    await db.prisma.$queryRaw<
      { data: { template: string; quoteId: string } }[]
    >`SELECT data FROM pgboss.job WHERE name = 'email.send' AND data->>'quoteId' = ${q.id} ORDER BY created_on`
  ).map((r) => r.data);

describe('portal', () => {
  it('opening the link sets VIEWED once and adds one diary entry (roadmap exit)', async () => {
    const view = await portal();
    await portal();
    expect([view.status, view.canAccept, view.quote.customer.name]).toEqual([
      'VIEWED',
      true,
      'Smith & Sons <Ltd>',
    ]);
    expect(await status()).toBe('VIEWED');
    expect((await diaryBodies()).filter((b) => b === 'Quote viewed online')).toHaveLength(1);
    const tok = await db.prisma.portalToken.findFirstOrThrow({ where: { subjectId: q.id } });
    expect(tok.lastViewedAt).not.toBeNull();
  });

  it('the owner opening the link (with a session) leaves it SENT', async () => {
    const res = await t.app.inject({ url: `/api/portal/${token}`, cookies: auth.cookies });
    expect([res.statusCode, res.json<PortalQuote>().status]).toEqual([200, 'SENT']);
    expect(await status()).toBe('SENT');
  });

  it('malformed, unknown, expired and revoked tokens give the identical 404 with no customer name', async () => {
    const expired =
      (await api.post<{ url: string }>(`/api/quotes/${q.id}/links`)).url.split('/p/')[1] ?? '';
    await db.prisma.portalToken.update({
      where: { tokenHash: hashToken(expired) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const unknown43 = 'A'.repeat(43);
    const bodies = await Promise.all(
      ['x', `${token}x`, unknown43, expired].map((x) => portalRaw(x)),
    );
    await api.raw('POST', `/api/quotes/${q.id}/links/revoke`);
    bodies.push(await portalRaw(token));
    expect(new Set(bodies.map((r) => `${String(r.statusCode)} ${codeOf(r)}`))).toEqual(
      new Set(['404 NOT_FOUND']),
    );
    expect(bodies.some((r) => r.body.includes('Smith'))).toBe(false);
    expect(new Set(bodies.map((r) => r.json<{ detail: string }>().detail)).size).toBe(1);
  });

  it('the portal response has no cost or margin', async () => {
    expect(JSON.stringify(await portal())).not.toMatch(/cost|margin/i);
  });

  it('accept: ACCEPTED, acceptance with name/IP/UA, diary entry, audit and exactly one email job (roadmap exit)', async () => {
    const res = await acceptRaw(token, { optionId, name: '  Jo Smith ' }, { 'user-agent': 'UA/1' });
    expect([res.statusCode, res.json<PortalQuote>()]).toEqual([
      200,
      expect.objectContaining({
        status: 'ACCEPTED',
        canAccept: false,
        acceptedOptionId: optionId,
        acceptedName: 'Jo Smith',
      }),
    ]);
    expect(await status()).toBe('ACCEPTED');
    expect(await db.prisma.acceptance.findFirstOrThrow({ where: { optionId } })).toMatchObject({
      name: 'Jo Smith',
      ip: client,
      userAgent: 'UA/1',
    });
    expect(await diaryBodies()).toContain(
      `Accepted by Jo Smith — Option A, $1,506.23, from ${client}`,
    );
    const audit = await db.prisma.auditLog.findMany({
      where: { entityId: q.id, action: 'quote.accept' },
    });
    expect(audit.map((a) => [a.actorId, a.ip])).toEqual([[null, client]]);
    expect(await emailJobs()).toEqual([{ template: 'quote.accepted', quoteId: q.id }]);
    const owner = await api.get<Quote>(`/api/quotes/${q.id}`);
    expect(owner.acceptance).toMatchObject({ optionId, name: 'Jo Smith', ip: client });
  });

  it('two concurrent accepts: one 200, one 409, one acceptance, one diary entry, one job (Review Focus 1)', async () => {
    const res = await Promise.all([acceptRaw(), acceptRaw()]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(res.map((r) => r.json<{ code?: string }>().code)).toContain('ILLEGAL_TRANSITION');
    const accepted = (await diaryBodies()).filter((b) => b.startsWith('Accepted by'));
    expect([
      await db.prisma.acceptance.count({ where: { optionId } }),
      accepted.length,
      (await emailJobs()).length,
    ]).toEqual([1, 1, 1]);
  });

  it('a rolled-back accept (bad optionId, short name) leaves no email job', async () => {
    const bad = await acceptRaw(token, { optionId: job.id, name: 'Jo Smith' });
    expect([bad.statusCode, bad.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'optionId',
    ]);
    const short = await acceptRaw(token, { optionId, name: ' J ' });
    expect(short.statusCode).toBe(400);
    expect([await emailJobs(), await status()]).toEqual([[], 'SENT']);
  });

  it('accept after expires_at but before the sweep is 409 QUOTE_EXPIRED and writes nothing (Review Focus 2)', async () => {
    await db.prisma.quote.update({
      where: { id: q.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await acceptRaw();
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'QUOTE_EXPIRED']);
    expect((await portal()).canAccept).toBe(false);
    expect([await db.prisma.acceptance.count({ where: { optionId } }), await emailJobs()]).toEqual([
      0,
      [],
    ]);
  });

  it('accepting a quote that went back to DRAFT (owner revised) is 409', async () => {
    await api.post<Quote>(`/api/quotes/${q.id}/revise`, { version: q.version });
    const view = await portal();
    expect([view.status, view.canAccept, view.quote.revNo]).toEqual(['DRAFT', false, 1]);
    const res = await acceptRaw();
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('decline → LOST with the reason; a question is a pinned customer-question note', async () => {
    const asked = await t.app.inject({
      method: 'POST',
      url: `/api/portal/${token}/question`,
      payload: { message: 'Can it be bronze?', name: 'Jo' },
      headers: { 'x-forwarded-for': client },
    });
    expect(asked.statusCode).toBe(204);
    const note = await db.prisma.diaryEntry.findFirstOrThrow({
      where: { jobId: job.id, tags: { has: 'customer-question' } },
    });
    expect([note.kind, note.pinned, note.body]).toEqual([
      'note',
      true,
      'Jo asked: Can it be bronze?',
    ]);
    const declined = await t.app.inject({
      method: 'POST',
      url: `/api/portal/${token}/decline`,
      payload: { reason: 'Too dear' },
      headers: { 'x-forwarded-for': client },
    });
    expect([declined.statusCode, declined.json<PortalQuote>().status]).toEqual([200, 'LOST']);
    expect((await db.prisma.quote.findUniqueOrThrow({ where: { id: q.id } })).lostReason).toBe(
      'Declined online: Too dear',
    );
    expect((await emailJobs()).map((j) => j.template)).toEqual([
      'quote.question',
      'quote.declined',
    ]);
  });

  it('the portal PDF is the sent snapshot with the request’s own link', async () => {
    const res = await portalRaw(`${token}/pdf`);
    expect([res.statusCode, res.headers['content-type']]).toEqual([200, 'application/pdf']);
    expect(res.body).toContain(`/p/${token}`);
    expect(res.body).toContain('$1,506.23');
  });

  it('accept is rate-limited per client IP: the 11th in a minute is 429 with Retry-After', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 10; i++)
      codes.push((await acceptRaw(token, { optionId, name: 'x' })).statusCode);
    expect(new Set(codes)).toEqual(new Set([400]));
    const last = await acceptRaw(token, { optionId, name: 'x' });
    expect([last.statusCode, codeOf(last), Number(last.headers['retry-after']) > 0]).toEqual([
      429,
      'TOO_MANY_ATTEMPTS',
      true,
    ]);
  });
});
