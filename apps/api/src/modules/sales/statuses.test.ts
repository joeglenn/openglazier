import type { CustomStatus, Job, JobDetail, Quote } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { codeOf, first, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const newJob = async (title = 'Ensuite') => {
  const c = await seedCustomer(db.prisma);
  return api.post<Job>('/api/jobs', { customerId: c.id, title });
};
const sendQuote = async (jobId: string) => {
  const q = await api.post<Quote>(`/api/jobs/${jobId}/quotes`);
  const withLine = await api.post<Quote>(
    `/api/quote-options/${first(q.revision.options).id}/lines`,
    {
      version: q.version,
      line: { kind: 'manual', description: 'Mirror', qty: 1, unitPrice: { cents: '10000' } },
    },
  );
  await api.post(`/api/quotes/${q.id}/send`, { version: withLine.version });
};
let colour = 0;
const newStatus = (name: string) =>
  api.post<CustomStatus>('/api/custom-statuses', {
    name,
    color: `#aa55${String(colour++).padStart(2, '0')}`,
  });
const setCustom = (j: Job, customStatusId: string | null) =>
  api.put<Job>(`/api/jobs/${j.id}`, {
    customerId: j.customerId,
    title: j.title,
    version: j.version,
    customStatusId,
  });

describe('custom statuses and the job status', () => {
  it('a new job shows status NEW since its creation, no custom status', async () => {
    const j = await newJob();
    const detail = await api.get<JobDetail>(`/api/jobs/${j.id}`);
    expect(detail.status).toEqual({ auto: 'NEW', since: j.createdAt, custom: null });
    expect(detail.customStatusId).toBeNull();
    expect(detail.progress.createdAt).toBe(j.createdAt);
  });

  it('a custom status overrides the display only: auto stays QUOTED', async () => {
    const s = await newStatus('Waiting on builder');
    const j = await setCustom(await newJob(), s.id);
    await sendQuote(j.id);
    const detail = await api.get<JobDetail>(`/api/jobs/${j.id}`);
    expect(detail.status).toMatchObject({
      auto: 'QUOTED',
      custom: { id: s.id, name: 'Waiting on builder', color: s.color },
    });
    expect(detail.customStatusId).toBe(s.id);
  });

  it('an unknown customStatusId is 400 on customStatusId and changes nothing', async () => {
    const j = await newJob();
    const res = await api.raw('PUT', `/api/jobs/${j.id}`, {
      customerId: j.customerId,
      title: 'Renamed',
      version: j.version,
      customStatusId: '00000000-0000-7000-8000-000000000000',
    });
    expect([res.statusCode, res.json<{ errors: { path: string }[] }>().errors[0]?.path]).toEqual([
      400,
      'customStatusId',
    ]);
    expect((await api.get<Job>(`/api/jobs/${j.id}`)).title).toBe('Ensuite');
  });

  it('deleting a custom status clears it from its jobs (204)', async () => {
    const s = await newStatus('On hold');
    const j = await setCustom(await newJob(), s.id);
    expect((await api.raw('DELETE', `/api/custom-statuses/${s.id}`)).statusCode).toBe(204);
    expect((await api.get<Job>(`/api/jobs/${j.id}`)).status.custom).toBeNull();
    expect((await api.raw('DELETE', `/api/custom-statuses/${s.id}`)).statusCode).toBe(404);
  });

  it('a duplicate name is 400 on name; a stale update is 409 CONFLICT', async () => {
    const s = await newStatus('Permit');
    const dup = await api.raw('POST', '/api/custom-statuses', { name: 'Permit', color: '#000000' });
    expect(dup.statusCode).toBe(400);
    const body = { name: 'Permit pending', color: '#112233', version: 0 };
    expect((await api.put<CustomStatus>(`/api/custom-statuses/${s.id}`, body)).version).toBe(1);
    expect(codeOf(await api.raw('PUT', `/api/custom-statuses/${s.id}`, body))).toBe('CONFLICT');
    const names = (await api.get<CustomStatus[]>('/api/custom-statuses')).map((x) => x.name);
    expect(names).toContain('Permit pending');
  });

  it('GET /jobs?status=QUOTED lists only the quoted job', async () => {
    const quoted = await newJob('Status filter A');
    await newJob('Status filter B');
    await sendQuote(quoted.id);
    expect(await api.get<Job[]>('/api/jobs?q=status%20filter')).toHaveLength(2);
    const list = await api.get<Job[]>('/api/jobs?q=status%20filter&status=QUOTED');
    expect(list.map((j) => j.id)).toEqual([quoted.id]);
    expect(first(list).status.auto).toBe('QUOTED');
  });
});
