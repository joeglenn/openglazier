import type { Job, JobDetail, Task } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { codeOf, ownerClient, seedCustomer } from './sales.test-support.js';

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
// 2026-12-10 in America/Edmonton (the default company timezone).
const NOW = new Date('2026-12-10T18:00:00.000Z');
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  api = ownerClient(t, await completeSetup(t));
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

const newJob = async () => {
  const c = await seedCustomer(db.prisma);
  return api.post<Job>('/api/jobs', { customerId: c.id, title: 'Storefront' });
};
const addTask = (jobId: string, body: object) => api.post<Task>(`/api/jobs/${jobId}/tasks`, body);
const errorPath = (res: { json: () => unknown }) =>
  (res.json() as { errors: { path: string }[] }).errors[0]?.path;

describe('tasks', () => {
  it('completing a task whose dependency is open is 409 TASK_BLOCKED; after the dependency is done it completes (Review Focus 5)', async () => {
    const job = await newJob();
    const measure = await addTask(job.id, { title: 'Measure' });
    const order = await addTask(job.id, { title: 'Order glass', dependsOn: [measure.id] });
    expect(order).toMatchObject({ status: 'OPEN', blocked: true, dependsOn: [measure.id] });
    const blocked = await api.raw('POST', `/api/tasks/${order.id}/complete`, { version: 0 });
    expect([blocked.statusCode, codeOf(blocked)]).toEqual([409, 'TASK_BLOCKED']);
    const done = await api.post<Task>(`/api/tasks/${measure.id}/complete`, { version: 0 });
    expect(done).toMatchObject({ status: 'DONE', completedAt: NOW.toISOString(), version: 1 });
    const listed = await api.get<Task[]>(`/api/jobs/${job.id}/tasks`);
    expect(listed.map((x) => [x.title, x.blocked])).toEqual([
      ['Order glass', false],
      ['Measure', false],
    ]);
    expect((await api.post<Task>(`/api/tasks/${order.id}/complete`, { version: 0 })).status).toBe(
      'DONE',
    );
    const again = await api.raw('POST', `/api/tasks/${order.id}/complete`, { version: 1 });
    expect([again.statusCode, codeOf(again)]).toEqual([409, 'ILLEGAL_TRANSITION']);
    const reopened = await api.post<Task>(`/api/tasks/${measure.id}/reopen`, { version: 1 });
    expect(reopened).toMatchObject({ status: 'OPEN', completedAt: null });
    const detail = await api.get<JobDetail>(`/api/jobs/${job.id}`);
    expect(detail.tasks.map((x) => x.title).sort()).toEqual(['Measure', 'Order glass']);
  });

  it('PUT that makes a cycle is 422 TASK_CYCLE and changes nothing', async () => {
    const job = await newJob();
    const a = await addTask(job.id, { title: 'A' });
    const b = await addTask(job.id, { title: 'B', dependsOn: [a.id] });
    const res = await api.raw('PUT', `/api/tasks/${a.id}`, {
      title: 'A renamed',
      dependsOn: [b.id],
      version: 0,
    });
    expect([res.statusCode, codeOf(res)]).toEqual([422, 'TASK_CYCLE']);
    const self = await api.raw('PUT', `/api/tasks/${a.id}`, {
      title: 'A',
      dependsOn: [a.id],
      version: 0,
    });
    expect(codeOf(self)).toBe('TASK_CYCLE');
    const after = (await api.get<Task[]>(`/api/jobs/${job.id}/tasks`)).find((x) => x.id === a.id);
    expect(after).toMatchObject({ title: 'A', dependsOn: [], version: 0 });
    const stale = await api.raw('PUT', `/api/tasks/${a.id}`, { title: 'A', version: 3 });
    expect(codeOf(stale)).toBe('CONFLICT');
  });

  it('a dependency from another job is 400 at dependsOn.0; an item of another job is 400 at jobItemId', async () => {
    const job = await newJob();
    const other = await newJob();
    const foreign = await addTask(other.id, { title: 'Theirs' });
    const res = await api.raw('POST', `/api/jobs/${job.id}/tasks`, {
      title: 'Mine',
      dependsOn: [foreign.id],
    });
    expect([res.statusCode, errorPath(res)]).toEqual([400, 'dependsOn.0']);
    const item = await api.post<{ id: string }>(`/api/jobs/${other.id}/items`, {
      description: 'x',
    });
    const bad = await api.raw('POST', `/api/jobs/${job.id}/tasks`, {
      title: 'x',
      jobItemId: item.id,
    });
    expect([bad.statusCode, errorPath(bad)]).toEqual([400, 'jobItemId']);
    const missing = await api.raw('POST', `/api/jobs/${foreign.id}/tasks`, { title: 'x' });
    expect(missing.statusCode).toBe(404);
  });

  it('deleting a task another depends on is 409 TASK_HAS_DEPENDENTS; a stale version is 409 CONFLICT', async () => {
    const job = await newJob();
    const a = await addTask(job.id, { title: 'A' });
    await addTask(job.id, { title: 'B', dependsOn: [a.id] });
    const res = await api.raw('DELETE', `/api/tasks/${a.id}?version=0`);
    expect([res.statusCode, codeOf(res)]).toEqual([409, 'TASK_HAS_DEPENDENTS']);
    const lone = await addTask(job.id, { title: 'C' });
    expect(codeOf(await api.raw('DELETE', `/api/tasks/${lone.id}?version=1`))).toBe('CONFLICT');
    expect((await api.raw('DELETE', `/api/tasks/${lone.id}?version=0`)).statusCode).toBe(204);
    expect((await api.raw('DELETE', `/api/tasks/${lone.id}?version=0`)).statusCode).toBe(404);
  });

  it('GET /tasks?due=overdue lists open tasks due before today, not done ones; due=today those due today', async () => {
    const job = await newJob();
    const late = await addTask(job.id, { title: 'Late', dueOn: '2026-12-09' });
    const doneLate = await addTask(job.id, { title: 'Done late', dueOn: '2026-12-01' });
    await api.post(`/api/tasks/${doneLate.id}/complete`, { version: 0 });
    const today = await addTask(job.id, { title: 'Today', dueOn: '2026-12-10' });
    await addTask(job.id, { title: 'Tomorrow', dueOn: '2026-12-11' });
    await addTask(job.id, { title: 'Undated' });
    const ids = async (due: string) =>
      (await api.get<Task[]>(`/api/tasks?due=${due}`)).map((x) => x.id);
    expect(await ids('overdue')).toEqual([late.id]);
    expect(await ids('today')).toEqual([today.id]);
  });
});
