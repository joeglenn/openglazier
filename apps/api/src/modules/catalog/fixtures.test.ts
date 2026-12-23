import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bowRiverProfile,
  chinookProfile,
  northlineProfile,
  prairieProfile,
  runImport,
  type ImportResult,
  type PriceBookLine,
} from '@openglazier/pricing';
import { afterAll, describe, expect, it } from 'vitest';
import { createCpuPool } from '../../shared/cpu/cpu-pool.js';
import { DomainError } from '../../shared/errors.js';
import { pdfLayout } from './readers.js';

// SYNTHETIC fixtures; spot-check values come from fixtures/price-sheets/README.md.
const FIXTURES = join(import.meta.dirname, '../../../../../fixtures/price-sheets');
const load = (f: string) => readFileSync(join(FIXTURES, f));
const line = (r: ImportResult, kind: PriceBookLine['targetKind'], key: string) =>
  r.lines.find((l) => l.targetKind === kind && l.targetKey === key);

// The worker loads tasks.ts from source, so the threads need the tsx loader.
const pool = createCpuPool({ maxThreads: 2, execArgv: ['--import', import.meta.resolve('tsx')] });
afterAll(() => pool.destroy());
const TIMEOUT = { timeoutMs: 20_000 }; // a cold worker imports pdfjs under tsx

describe('sheet.parse + SYNTHETIC profiles on the fixture sheets', () => {
  it('Prairie grid: 3/8" clear $18.60/sq ft, hinge notch $24.00, min 3 sq ft', async () => {
    const tables = await pool.run(
      'sheet.parse',
      { source: 'csv', bytes: load('prairie-glass-supply_2026-q4_glass-grid.csv') },
      TIMEOUT,
    );
    const r = runImport(tables, prairieProfile);
    expect(line(r, 'glass', 'clear|3048')?.cost.cents).toBe(1_860n);
    expect(line(r, 'process', 'notch:hinge')?.cost.cents).toBe(2_400n);
    expect(r.errors).toEqual([
      expect.objectContaining({ sourceRow: 7, code: 'NOT_AVAILABLE' }),
      expect.objectContaining({ sourceRow: 7, code: 'NOT_AVAILABLE' }),
    ]);
    expect(r.lines).toHaveLength(15 - 2 + 8);
    expect(r.minBillable).toEqual({ minSqftQuarters: 12, roundUpToQuarter: true });
  });

  it('Northline: net prices, $1,245 list ignored, DISC reported', async () => {
    const tables = await pool.run(
      'sheet.parse',
      { source: 'csv', bytes: load('northline-hardware_2026_price-list.csv') },
      TIMEOUT,
    );
    const r = runImport(tables, northlineProfile);
    expect(line(r, 'hardware', 'NH-PUL-08-BN')?.cost.cents).toBe(4_495n);
    expect(line(r, 'hardware', 'NH-SLD-BARN-72')?.cost.cents).toBe(82_900n);
    expect(line(r, 'hardware', 'NH-HDR-38-BN-LF')).toMatchObject({ unit: 'linft' });
    expect(r.lines).toHaveLength(15);
    expect(r.errors).toEqual([expect.objectContaining({ sourceRow: 18, code: 'DISCONTINUED' })]);
  });

  it('Bow River XLSX (metric): BR-CLR-10T $18.39/sq ft, FAB-POL $2.42/lin ft', async () => {
    const tables = await pool.run(
      'sheet.parse',
      { source: 'xlsx', bytes: load('bow-river-glass_2026_price-book.xlsx') },
      TIMEOUT,
    );
    expect(tables.map((t) => t.origin.sheet)).toEqual(['Glass', 'Fabrication']);
    const r = runImport(tables, bowRiverProfile);
    expect(line(r, 'glass', 'clear|3200')).toMatchObject({ unit: 'sqft' });
    expect(line(r, 'glass', 'clear|3200')?.cost.cents).toBe(1_839n);
    expect(line(r, 'glass', 'laminated-clear|3322')?.cost.cents).toBe(2_127n);
    expect(line(r, 'process', 'edge:flat-polish')).toMatchObject({ unit: 'linft' });
    expect(line(r, 'process', 'edge:flat-polish')?.cost.cents).toBe(242n);
    expect(r.lines).toHaveLength(7 + 6);
    expect(r.errors).toEqual([]);
  });

  it('Chinook PDF: 39 data rows over 2 pages, CSH-6002 $745.50 per kit', async () => {
    const tables = await pool.run(
      'sheet.parse',
      {
        source: 'pdf',
        bytes: load('chinook-shower-hardware_2026-12_dealer-net.pdf'),
        pdf: pdfLayout(chinookProfile),
      },
      TIMEOUT,
    );
    expect(tables.map((t) => t.origin.page)).toEqual([1, 2]);
    const r = runImport(tables, chinookProfile);
    expect(r.lines.length + r.errors.length).toBe(39);
    expect(r.errors).toEqual([]);
    expect(line(r, 'hardware', 'CSH-6002')).toMatchObject({ unit: 'each' });
    expect(line(r, 'hardware', 'CSH-6002')?.cost.cents).toBe(74_550n);
    expect(line(r, 'hardware', 'CSH-6002-2')?.cost.cents).toBe(74_550n);
  });
});

describe('sheet.parse on corrupt files', () => {
  const chinook = load('chinook-shower-hardware_2026-12_dealer-net.pdf');
  const xlsx = Buffer.from(load('bow-river-glass_2026_price-book.xlsx')).fill(0, 40, 400);
  it.each([
    ['csv', Buffer.from('a,"unclosed\nb,c\n')],
    ['xlsx', xlsx],
    ['pdf', chinook.subarray(0, 400)],
  ] as const)(
    'a corrupt %s is a typed SHEET_UNREADABLE and the pool keeps serving',
    async (source, bytes) => {
      const run = pool.run('sheet.parse', { source, bytes }, TIMEOUT);
      await expect(run).rejects.toBeInstanceOf(DomainError);
      await expect(run).rejects.toMatchObject({ code: 'SHEET_UNREADABLE' });
      expect(await pool.run('selftest.echo', 'still up')).toBe('still up');
    },
  );
});
