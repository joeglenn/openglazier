import { HardwareItemSchema, SupplierSchema, type HardwareItem } from '@openglazier/contracts';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, apiFetch } from '../api/client.js';
import { accountantQuery } from '../features/accountant/api.js';
import { crmApi } from '../features/crm/api.js';
import { dashboardApi } from '../features/dashboard/api.js';
import { uuid } from '../features/field/uuid.js';
import { jobsApi } from '../features/jobs/api.js';
import { procurementApi } from '../features/procurement/api.js';
import { MOCK_CATALOG_KEY } from './catalog-db.js';
import { resetMockDb, seededOwner } from './db.js';

const fetchQuery: QueryClient['query'] = (o) =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } }).query(o);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof ApiError ? [e.status, e.errors.map((x) => x.path)] : e),
  );
const hardware = async (sku: string) =>
  (await apiFetch('/catalog/hardware', { schema: HardwareItemSchema.array() })).find(
    (h) => h.sku === sku,
  );
/** SYNTHETIC hinge: on hand 1, reorder at 2 (plan Review Focus 7). */
const hinge = () =>
  apiFetch('/catalog/hardware', {
    method: 'POST',
    body: { sku: 'SYN-HINGE', name: 'SYNTHETIC hinge', finish: '', onHand: 1, reorderPoint: 2 },
    schema: HardwareItemSchema,
  });

describe('accountant export mock (SYNTHETIC ledger, the real accountantExport)', () => {
  it('the default period ties, with the hand-computed Q1 totals', async () => {
    resetMockDb(seededOwner());
    const e = await fetchQuery(accountantQuery({}));
    expect([e.from, e.to]).toEqual(['2027-01-01', '2027-03-31']);
    expect(e.ties).toMatchObject({
      openingAr: { cents: '75311' },
      documents: { cents: '64812' },
      payments: { cents: '90498' },
      closingAr: { cents: '49625' },
      rollForward: true,
      documentTotals: true,
      taxLines: true,
      aging: true,
    });
    expect(e.gst.line101).toEqual({ cents: '62812' });
  });

  it('refuses what the api refuses: to before from, one date alone, a bad file', async () => {
    resetMockDb(seededOwner());
    expect(
      await refusal(fetchQuery(accountantQuery({ from: '2027-03-31', to: '2027-01-01' }))),
    ).toEqual([400, ['to']]);
    expect(await refusal(fetchQuery(accountantQuery({ from: '2027-01-01' })))).toEqual([
      400,
      ['to'],
    ]);
    const res = await fetch(new URL('/api/accountant-export/ledger.csv', location.origin));
    expect(res.status).toBe(400);
  });
});

describe('stock mock', () => {
  beforeEach(() => {
    localStorage.removeItem(MOCK_CATALOG_KEY);
  });

  it('a use replayed with one key lowers on hand once and answers the same item', async () => {
    resetMockDb(seededOwner());
    const item = await hinge();
    const job = await jobsApi.create({
      customerId: (await crmApi.createCustomer({ name: 'SYNTHETIC Jo', type: 'residential' })).id,
      title: 'Stock',
    });
    const key = uuid();
    const once = await procurementApi.stockUse(job.id, { hardwareItemId: item.id, qty: 1 }, key);
    const again = await procurementApi.stockUse(job.id, { hardwareItemId: item.id, qty: 1 }, key);
    expect(again).toEqual(once);
    expect((await hardware('SYN-HINGE'))?.onHand).toBe(0);
    expect(
      await refusal(procurementApi.stockUse(job.id, { hardwareItemId: item.id, qty: 2 }, key)),
    ).toEqual([422, []]);
    expect(
      await refusal(procurementApi.stockUse(job.id, { hardwareItemId: item.id, qty: 0 }, uuid())),
    ).toEqual([400, ['qty']]);
  });

  it('receiving adds the change once; a SKU must be catalogue hardware on a hardware line', async () => {
    resetMockDb(seededOwner());
    await hinge();
    const [supplier] = await apiFetch('/catalog/suppliers', { schema: SupplierSchema.array() });
    let po = await procurementApi.create(supplier?.id ?? '');
    const line = { qty: 4, unitCost: { cents: '1000' }, jobItemId: null };
    expect(
      await refusal(
        procurementApi.addLine(po.id, {
          ...line,
          kind: 'glass',
          description: 'x',
          sku: 'SYN-HINGE',
          version: po.version,
        }),
      ),
    ).toEqual([400, ['sku']]);
    po = await procurementApi.addLine(po.id, {
      ...line,
      kind: 'hardware',
      description: 'SYNTHETIC hinges',
      sku: 'SYN-HINGE',
      version: po.version,
    });
    expect(po.lines[0]?.sku).toBe('SYN-HINGE');
    po = await procurementApi.setSelfCheck(po.id, {
      drawingsConfirmed: true,
      noApproximateMeasures: true,
      quantitiesChecked: true,
      version: po.version,
    });
    po = (await procurementApi.send(po.id, po.version)).po;
    const receive = (n: number, version: number) =>
      procurementApi.receive(po.id, {
        version,
        lines: [{ lineId: po.lines[0]?.id ?? '', receivedQty: n }],
      });
    const r3 = await receive(3, po.version);
    await receive(3, po.version); // a replay, even with the old version
    expect((await hardware('SYN-HINGE'))?.onHand).toBe(4);
    await receive(2, r3.version);
    expect((await hardware('SYN-HINGE'))?.onHand).toBe(3);
  });

  it('the dashboard lists an item at or below its reorder point', async () => {
    resetMockDb(seededOwner());
    const item: HardwareItem = await hinge();
    const card = (await dashboardApi.get()).cards.find((x) => x.id === 'low-stock');
    expect(card?.items).toEqual([
      {
        kind: 'hardware',
        id: item.id,
        label: 'SYN-HINGE · SYNTHETIC hinge',
        sub: 'On hand 1 · reorder at 2',
        since: null,
        href: '/catalog',
      },
    ]);
  });
});
