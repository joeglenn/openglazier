import { describe, expect, it } from 'vitest';
import { DesignModuleIdSchema } from './design.js';
import { EMPTY_PROGRESS } from './fixtures.test-support.js';
import { PoReceiveSchema } from './procurement.js';
import { DashboardSettingsSchema } from './reporting.js';
import { JOB_AUTO_STATUSES, jobStatus, type JobProgress } from './sales.js';

const UUID = '0190a6b2-7c3e-7d41-9a51-1b2c3d4e5f60';
const T0 = EMPTY_PROGRESS.createdAt;
const at = (k: keyof JobProgress, when = '2026-12-05T00:00:00.000Z'): Partial<JobProgress> => ({
  [k]: when,
});

const CASES = [
  ['closedAt', 'CLOSED'],
  ['invoiceOverdueSince', 'INVOICE_OVERDUE'],
  ['paidAt', 'PAID'],
  ['invoicedAt', 'INVOICED'],
  ['installedAt', 'AWAITING_INVOICE'],
  ['materialsReadyAt', 'AWAITING_INSTALL'],
  ['allAcknowledgedAt', 'AWAITING_DELIVERY'],
  ['orderedAt', 'ORDERED'],
  ['measuredAt', 'MEASURED'],
  ['acceptedAt', 'ACCEPTED'],
  ['quoteSentAt', 'QUOTED'],
] as const;

describe('phase 6 contracts', () => {
  it.each(CASES)('fixture: only %s set → %s since that date', (k, s) => {
    expect(jobStatus({ ...EMPTY_PROGRESS, ...at(k) })).toEqual({
      status: s,
      since: '2026-12-05T00:00:00.000Z',
    });
  });

  it('nothing set → NEW since createdAt', () => {
    expect(jobStatus(EMPTY_PROGRESS)).toEqual({ status: 'NEW', since: T0 });
  });

  it('the most advanced flag wins: accepted + ordered + materials ready → AWAITING_INSTALL', () => {
    const p = {
      ...EMPTY_PROGRESS,
      ...at('acceptedAt', '2026-12-02T00:00:00.000Z'),
      ...at('orderedAt', '2026-12-03T00:00:00.000Z'),
      ...at('materialsReadyAt', '2026-12-04T00:00:00.000Z'),
    };
    expect(jobStatus(p)).toEqual({ status: 'AWAITING_INSTALL', since: '2026-12-04T00:00:00.000Z' });
  });

  it('JOB_AUTO_STATUSES lists each status of jobStatus exactly once, most advanced first', () => {
    expect(new Set(JOB_AUTO_STATUSES).size).toBe(JOB_AUTO_STATUSES.length);
    // Every milestone set; clearing them one by one in list order steps down the list.
    let p: JobProgress = { ...EMPTY_PROGRESS };
    for (const [k] of CASES) p = { ...p, ...at(k) };
    const seen = CASES.map(([k]) => {
      const { status } = jobStatus(p);
      p = { ...p, [k]: null };
      return status;
    });
    expect([...seen, jobStatus(p).status]).toEqual([...JOB_AUTO_STATUSES]);
  });

  it('a PO receive needs at least one line and a non-negative integer quantity', () => {
    expect(PoReceiveSchema.safeParse({ version: 0, lines: [] }).success).toBe(false);
    expect(
      PoReceiveSchema.safeParse({ version: 0, lines: [{ lineId: UUID, receivedQty: 1.5 }] })
        .success,
    ).toBe(false);
    expect(
      PoReceiveSchema.safeParse({ version: 0, lines: [{ lineId: UUID, receivedQty: -1 }] }).success,
    ).toBe(false);
    expect(
      PoReceiveSchema.safeParse({ version: 0, lines: [{ lineId: UUID, receivedQty: 0 }] }).success,
    ).toBe(true);
  });

  it('DashboardSettings rejects an unknown card id and appends the missing ones', () => {
    expect(DashboardSettingsSchema.safeParse({ order: ['nope'], hidden: [] }).success).toBe(false);
    const s = DashboardSettingsSchema.parse({
      order: ['tasks-due', 'overdue-pos', 'tasks-due'],
      hidden: [],
    });
    expect(s.order).toEqual([
      'tasks-due',
      'overdue-pos',
      'quotes-follow-up',
      'install-ready',
      'awaiting-delivery',
      'ready-to-invoice',
      'overdue-invoices',
      'low-stock',
    ]);
  });

  it('design moduleId accepts "entrance"', () => {
    expect(DesignModuleIdSchema.parse('entrance')).toBe('entrance');
  });
});
