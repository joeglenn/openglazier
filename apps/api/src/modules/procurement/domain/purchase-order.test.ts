import { describe, expect, it } from 'vitest';
import { transition } from '../../../shared/domain/state-machine.js';
import { toProblemDetails } from '../../../shared/errors.js';
import {
  ApproximateMeasureError,
  isOverdue,
  PO_FLOW,
  selfCheckComplete,
  stockMoves,
  type StockLine,
} from './purchase-order.js';

describe('PO_FLOW', () => {
  it('receive from DRAFT and send from RECEIVED are illegal', () => {
    expect(() => transition(PO_FLOW, 'DRAFT', 'receive-part')).toThrow(/Cannot receive-part/);
    expect(() => transition(PO_FLOW, 'RECEIVED', 'send')).toThrow(/Cannot send/);
    expect(() => transition(PO_FLOW, 'PARTIAL', 'cancel')).toThrow();
  });

  it('SENT may go straight to RECEIVED; a draft cancels', () => {
    expect(transition(PO_FLOW, 'SENT', 'receive-all')).toBe('RECEIVED');
    expect(transition(PO_FLOW, 'DRAFT', 'cancel')).toBe('CANCELLED');
  });
});

describe('rules', () => {
  it('the self-check is complete only with every box ticked', () => {
    const all = { drawingsConfirmed: true, noApproximateMeasures: true, quantitiesChecked: true };
    expect(selfCheckComplete(all)).toBe(true);
    expect(selfCheckComplete({ ...all, quantitiesChecked: false })).toBe(false);
    expect(selfCheckComplete(null)).toBe(false);
  });

  it('overdue: open and expected before today only', () => {
    expect(isOverdue({ status: 'SENT', expectedAt: '2026-12-10' }, '2026-12-11')).toBe(true);
    expect(isOverdue({ status: 'SENT', expectedAt: '2026-12-11' }, '2026-12-11')).toBe(false);
    expect(isOverdue({ status: 'RECEIVED', expectedAt: '2026-12-01' }, '2026-12-11')).toBe(false);
    expect(isOverdue({ status: 'DRAFT', expectedAt: '2026-12-01' }, '2026-12-11')).toBe(false);
    expect(isOverdue({ status: 'PARTIAL', expectedAt: null }, '2026-12-11')).toBe(false);
  });

  it('an approximate measure is a 422 with errors at lines.<i>', () => {
    const p = toProblemDetails(new ApproximateMeasureError([0, 2]), 't');
    expect([p.status, p.code, p.errors.map((e) => e.path)]).toEqual([
      422,
      'PO_APPROXIMATE_MEASURE',
      ['lines.0', 'lines.2'],
    ]);
  });
});

describe('stockMoves', () => {
  const line = (id: string, over: Partial<StockLine> = {}): StockLine => ({
    id,
    kind: 'hardware',
    sku: `SYN-${id}`,
    lengthTicks: null,
    receivedQty: 1,
    ...over,
  });
  it('only hardware lines with a SKU and no cut length move, by the change, sorted by SKU', () => {
    const lines = [
      line('b'),
      line('a'),
      line('g', { kind: 'glass' }),
      line('n', { sku: null }),
      line('l', { lengthTicks: 609_600 }),
      line('r'),
    ];
    const next = new Map([
      ['b', 4],
      ['a', 0],
      ['g', 2],
      ['n', 2],
      ['l', 2],
      ['r', 1],
    ]);
    expect(stockMoves(lines, next)).toEqual([
      { sku: 'SYN-a', delta: -1 },
      { sku: 'SYN-b', delta: 3 },
    ]);
  });
  it('a replay moves nothing', () => {
    expect(stockMoves([line('a')], new Map([['a', 1]]))).toEqual([]);
  });
});
