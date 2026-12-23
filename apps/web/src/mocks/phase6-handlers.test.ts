import { DESIGN_MODULES } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import { JobCostingSchema, SupplierSchema, type DesignCreate } from '@openglazier/contracts';
import { apiFetch } from '../api/client.js';
import { crmApi } from '../features/crm/api.js';
import { dashboardApi } from '../features/dashboard/api.js';
import { designApi } from '../features/design/api.js';
import { jobsApi, tasksApi, workOrdersApi } from '../features/jobs/api.js';
import { procurementApi } from '../features/procurement/api.js';
import { resetMockDb, seededOwner } from './db.js';

const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );
const doorPanel = () =>
  DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel')
    ?.input as unknown as DesignCreate['input'];
const TICKED = { drawingsConfirmed: true, noApproximateMeasures: true, quantitiesChecked: true };

/** A job with one shower design item, and a draft PO for it from the SAMPLE glass supplier. */
async function draftPo(input = doorPanel()) {
  resetMockDb(seededOwner());
  const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
  const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
  const design = await designApi.create({ moduleId: 'shower', name: 'Smith ensuite', input });
  await jobsApi.addItem(job.id, { description: 'Smith ensuite', designId: design.id });
  const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
  const supplierId = supplier?.id ?? '';
  const po = await procurementApi.createFromJob(job.id, { supplierId });
  return { job, design, po };
}

describe('phase 6 mock refuses what the api refuses', () => {
  it('mock: draft → self-check → send → receive all → the job is AWAITING_INSTALL', async () => {
    const { job, po } = await draftPo();
    expect(po).toMatchObject({ number: 'PO-000001', status: 'DRAFT', selfCheck: null });
    expect(po.lines[0]?.kind).toBe('glass');
    expect(po.lines.some((l) => l.kind === 'hardware')).toBe(true);
    expect(await rejected(procurementApi.send(po.id, po.version))).toMatchObject({
      status: 422,
      code: 'PO_SELF_CHECK_INCOMPLETE',
    });
    // Any line edit after the tick clears it (Review Focus 1).
    let p = await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
    const [first] = p.lines;
    if (!first) throw new Error('a glass line');
    p = await procurementApi.updateLine(first.id, { ...first, version: p.version, qty: 2 });
    expect(p.selfCheck).toBeNull();
    p = await procurementApi.setSelfCheck(po.id, { version: p.version, ...TICKED });
    const { po: sent } = await procurementApi.send(po.id, p.version);
    expect(sent.status).toBe('SENT');
    expect((await jobsApi.get(job.id)).status.auto).toBe('ORDERED');
    expect(
      await rejected(procurementApi.updateLine(first.id, { ...first, version: sent.version })),
    ).toMatchObject({ status: 409, code: 'PO_LOCKED' });
    const all = sent.lines.map((l) => ({ lineId: l.id, receivedQty: l.qty }));
    expect(
      await rejected(
        procurementApi.receive(po.id, {
          version: sent.version,
          lines: [{ lineId: first.id, receivedQty: 3 }],
        }),
      ),
    ).toMatchObject({ status: 422, code: 'OVER_RECEIVED' });
    const received = await procurementApi.receive(po.id, { version: sent.version, lines: all });
    expect(received.status).toBe('RECEIVED');
    // A replay changes nothing, not even the version.
    const replay = await procurementApi.receive(po.id, { version: received.version, lines: all });
    expect(replay.version).toBe(received.version);
    expect((await jobsApi.get(job.id)).status.auto).toBe('AWAITING_INSTALL');
    // No accepted quote: nothing quoted; ordered and actual are the received PO's total.
    expect(await apiFetch(`/jobs/${job.id}/costing`, { schema: JobCostingSchema })).toEqual({
      quoted: null,
      ordered: received.total,
      actual: received.total,
      actualMarginBp: null,
      labour: { minutes: 0, cost: { cents: '0' } },
    });
    const install = (await dashboardApi.get()).cards.find((c) => c.id === 'install-ready');
    expect(install?.items.map((i) => i.label)).toEqual(['J-000001 · Ensuite shower']);
  });

  it('mock: an approximate measure blocks send even with every box ticked', async () => {
    const approx = JSON.parse(
      JSON.stringify(doorPanel()).replaceAll('"accurate"', '"approximate"'),
    ) as DesignCreate['input'];
    const { po } = await draftPo(approx);
    const p = await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
    expect(await rejected(procurementApi.send(po.id, p.version))).toMatchObject({
      status: 422,
      code: 'PO_APPROXIMATE_MEASURE',
      errors: p.lines.map((_, i) => ({ path: `lines.${String(i)}` })),
    });
    expect((await procurementApi.get(po.id)).status).toBe('DRAFT');
  });

  it('mock: a design edited after the line was added is PO_LINE_STALE until refreshed', async () => {
    const { design, po } = await draftPo();
    const other = DESIGN_MODULES.shower.templates().find((t) => t.id === 'door-panel-return-90');
    await designApi.update(design.id, {
      version: design.version,
      input: other?.input as unknown as DesignCreate['input'],
    });
    let p = await procurementApi.setSelfCheck(po.id, { version: po.version, ...TICKED });
    const line = p.lines[0];
    expect(line?.stale).toBe(true);
    expect(await rejected(procurementApi.send(po.id, p.version))).toMatchObject({
      code: 'PO_LINE_STALE',
    });
    p = await procurementApi.refreshLine(line?.id ?? '', p.version);
    expect([p.lines[0]?.stale, p.selfCheck]).toEqual([false, null]);
  });

  it('mock: a task cycle is 422 TASK_CYCLE; completing a blocked task is 409 TASK_BLOCKED', async () => {
    resetMockDb(seededOwner());
    const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
    const a = await tasksApi.create(job.id, { title: 'Measure' });
    const b = await tasksApi.create(job.id, { title: 'Order glass', dependsOn: [a.id] });
    expect(b.blocked).toBe(true);
    expect(
      await rejected(tasksApi.update(a.id, { ...a, version: a.version, dependsOn: [b.id] })),
    ).toMatchObject({ status: 422, code: 'TASK_CYCLE' });
    expect(await rejected(tasksApi.complete(b.id, b.version))).toMatchObject({
      status: 409,
      code: 'TASK_BLOCKED',
    });
    expect(await rejected(tasksApi.remove(a.id, a.version))).toMatchObject({
      code: 'TASK_HAS_DEPENDENTS',
    });
    await tasksApi.complete(a.id, a.version);
    expect((await tasksApi.complete(b.id, b.version)).status).toBe('DONE');
  });

  it('mock: completing a measure work order makes the job MEASURED; DRAFT → complete is illegal', async () => {
    resetMockDb(seededOwner());
    const c = await crmApi.createCustomer({ name: 'Jo Smith', type: 'residential' });
    const job = await jobsApi.create({ customerId: c.id, title: 'Ensuite shower' });
    const wo = await workOrdersApi.create(job.id, { kind: 'measure' });
    expect(wo).toMatchObject({ number: 'WO-000001', status: 'DRAFT' });
    expect(await rejected(workOrdersApi.complete(wo.id, wo.version))).toMatchObject({
      code: 'ILLEGAL_TRANSITION',
    });
    const issued = await workOrdersApi.issue(wo.id, wo.version);
    expect(
      await rejected(workOrdersApi.update(wo.id, { kind: 'measure', version: issued.version })),
    ).toMatchObject({ status: 409, code: 'WO_LOCKED' });
    await workOrdersApi.complete(wo.id, issued.version);
    expect((await jobsApi.get(job.id)).status.auto).toBe('MEASURED');
  });
});
