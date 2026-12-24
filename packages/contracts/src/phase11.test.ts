import { describe, expect, it } from 'vitest';
import {
  AccountantFileParamsSchema,
  AccountantQuerySchema,
  DASHBOARD_CARDS,
  DashboardSettingsSchema,
  PoLineInputSchema,
  StockUseSchema,
} from './index.js';

describe('phase 11 contracts', () => {
  it('the export query: both dates or neither, to on or after from', () => {
    expect(AccountantQuerySchema.parse({})).toEqual({});
    expect(AccountantQuerySchema.safeParse({ from: '2027-01-01', to: '2027-03-31' }).success).toBe(
      true,
    );
    expect(AccountantQuerySchema.safeParse({ from: '2027-01-01', to: '2027-01-01' }).success).toBe(
      true,
    );
    for (const bad of [
      { from: '2027-01-01' },
      { from: '2027-03-31', to: '2027-01-01' },
      { from: 'soon', to: '2027-01-01' },
    ]) {
      expect(AccountantQuerySchema.safeParse(bad).success).toBe(false);
    }
    expect(AccountantFileParamsSchema.safeParse({ file: 'ledger.csv' }).success).toBe(false);
  });

  it('stock use: non-zero, at most 10 000 either way; a PO line sku is optional', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(StockUseSchema.safeParse({ hardwareItemId: id, qty: -3 }).success).toBe(true);
    for (const qty of [0, 10_001, 1.5])
      expect(StockUseSchema.safeParse({ hardwareItemId: id, qty }).success).toBe(false);
    const line = {
      kind: 'hardware',
      description: 'SYNTHETIC hinge',
      qty: 4,
      unitCost: { cents: '1250' },
    };
    expect(PoLineInputSchema.parse(line)).not.toHaveProperty('sku');
    expect(PoLineInputSchema.parse({ ...line, sku: 'SYN-HINGE' }).sku).toBe('SYN-HINGE');
  });

  it('low-stock is appended: an old saved order keeps its order and gains it last', () => {
    expect(DASHBOARD_CARDS.at(-1)).toBe('low-stock');
    expect(DashboardSettingsSchema.parse({ order: ['tasks-due'], hidden: [] }).order.at(-1)).toBe(
      'low-stock',
    );
  });
});
