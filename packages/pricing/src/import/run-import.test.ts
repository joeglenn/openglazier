/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PriceBookLine } from '../types.js';
import { csvTable, northlineProfile, prairieProfile, table } from './csv.test-support.js';
import { ImportFormatError, ImportProfile, type ImportResult } from './profile.js';
import { runImport } from './run-import.js';

const fixture = (f: string) =>
  csvTable(
    readFileSync(new URL(`../../../../fixtures/price-sheets/${f}`, import.meta.url), 'utf8'),
  );
const NORTHLINE = fixture('northline-hardware_2026_price-list.csv');
const PRAIRIE = fixture('prairie-glass-supply_2026-q4_glass-grid.csv');

const line = (r: ImportResult, kind: PriceBookLine['targetKind'], key: string) =>
  r.lines.find((l) => l.targetKind === kind && l.targetKey === key);
const HEADER = ['SKU', 'Description', 'Finish', 'UOM', 'List Price', 'Your Price (CAD)'];
const row = (sku: string, price: string, uom = 'EA') => [sku, 'd', 'f', uom, '$2.00', price];

describe('runImport on the SYNTHETIC Northline CSV', () => {
  const r = runImport([NORTHLINE], northlineProfile);

  it('imports the net price, not the list price, including $1,245.00-style cells', () => {
    expect(line(r, 'hardware', 'NH-PUL-08-BN')?.cost.cents).toBe(4_495n);
    expect(line(r, 'hardware', 'NH-SLD-BARN-72')?.cost.cents).toBe(82_900n);
  });

  it('maps EA / PC / KIT / LIN FT / L/F units', () => {
    expect(line(r, 'hardware', 'NH-UCH-38-BN-95')?.unit).toBe('each');
    expect(line(r, 'hardware', 'NH-SLD-BARN-72')?.unit).toBe('each');
    expect(line(r, 'hardware', 'NH-UCH-38-CH-LF')).toMatchObject({ unit: 'linft' });
    expect(line(r, 'hardware', 'NH-HDR-38-BN-LF')).toMatchObject({ unit: 'linft' });
  });

  it('reports the DISC row (source row 18) and skips the blank row', () => {
    expect(r.errors).toEqual([
      expect.objectContaining({ table: 0, sourceRow: 18, code: 'DISCONTINUED' }),
    ]);
    expect(r.lines).toHaveLength(15);
    expect(line(r, 'hardware', 'NH-WMH-135-BN')).toBeUndefined();
    expect(r.minBillable).toBeUndefined();
  });
});

describe('runImport on the SYNTHETIC Prairie grid CSV', () => {
  const r = runImport([PRAIRIE], prairieProfile);

  it('3/8" clear is $18.60/sq ft under key clear|3048', () => {
    expect(line(r, 'glass', 'clear|3048')).toMatchObject({ unit: 'sqft' });
    expect(line(r, 'glass', 'clear|3048')?.cost.cents).toBe(1_860n);
    expect(line(r, 'glass', 'acid-etch|4064')?.cost.cents).toBe(4_125n);
    expect(line(r, 'glass', 'low-iron|2032')?.cost.cents).toBe(1_340n);
  });

  it('the two 1/2" N/A cells are NOT_AVAILABLE, not $0', () => {
    expect(r.errors.map((e) => [e.code, e.sourceRow])).toEqual([
      ['NOT_AVAILABLE', 7],
      ['NOT_AVAILABLE', 7],
    ]);
    expect(line(r, 'glass', 'bronze|4064')).toBeUndefined();
    expect(r.lines.filter((l) => l.targetKind === 'glass')).toHaveLength(13);
  });

  it('reads the FABRICATION table with mapped process keys and units', () => {
    expect(line(r, 'process', 'notch:hinge')?.cost.cents).toBe(2_400n);
    expect(line(r, 'process', 'edge:flat-polish')).toMatchObject({ unit: 'linft' });
    expect(line(r, 'process', 'hole:upto-1in')?.cost.cents).toBe(850n);
    expect(r.lines.filter((l) => l.targetKind === 'process')).toHaveLength(8);
  });

  it('passes the minimum billable area through', () => {
    expect(r.minBillable).toEqual({ minSqftQuarters: 12, roundUpToQuarter: true });
  });
});

describe('runImport whole-sheet failures', () => {
  it('a renamed price header fails the whole import with COLUMN_NOT_FOUND', () => {
    const t = table([
      ['SKU', 'Description', 'UOM', 'Net Price'],
      ['NH-1', 'x', 'EA', '$1.00'],
    ]);
    expect(() => runImport([t], northlineProfile)).toThrow(ImportFormatError);
    expect(() => runImport([t], northlineProfile)).toThrow(
      expect.objectContaining({
        code: 'COLUMN_NOT_FOUND',
        detail: 'table 0: column "Your Price (CAD)" is not in the header row',
      }),
    );
  });

  it('a sheet without the header fails with HEADER_NOT_FOUND', () => {
    expect(() => runImport([table([['nothing', 'here']])], northlineProfile)).toThrow(
      expect.objectContaining({ code: 'HEADER_NOT_FOUND' }),
    );
  });

  it('a missing grid value column fails with COLUMN_NOT_FOUND', () => {
    const t = table([['Thickness', 'Clear', 'Bronze']]);
    expect(() =>
      runImport([t], { ...prairieProfile, tables: prairieProfile.tables.slice(0, 1) }),
    ).toThrow(
      expect.objectContaining({
        code: 'COLUMN_NOT_FOUND',
        detail: 'table 0: column "Low-Iron" is not in the header row',
      }),
    );
  });
});

describe('runImport row errors', () => {
  it('a duplicate SKU: the second is DUPLICATE_KEY, the first wins', () => {
    const r = runImport(
      [table([HEADER, row('NH-1', '$1.00'), row('NH-1', '$9.00')])],
      northlineProfile,
    );
    expect([
      r.lines.length,
      r.lines[0]?.cost.cents,
      r.errors[0]?.code,
      r.errors[0]?.sourceRow,
    ]).toEqual([1, 100n, 'DUPLICATE_KEY', 3]);
  });

  it.each(['(12.00)', '—', '$0.00', '0', ''])('price %j is BAD_PRICE, never $0', (price) => {
    const r = runImport([table([HEADER, row('NH-1', price)])], northlineProfile);
    expect([r.lines, r.errors.map((e) => e.code)]).toEqual([[], ['BAD_PRICE']]);
  });

  it('a trailing NBSP price parses exactly; header matching ignores case and spacing', () => {
    const header = ['sku', 'Description', 'uom', 'YOUR  PRICE\u00a0(CAD)'];
    const r = runImport(
      [table([header, ['NH-1', 'x', 'EA', '$1,245.00\u00a0']])],
      northlineProfile,
    );
    expect(r.lines[0]?.cost.cents).toBe(124_500n);
  });

  it('an unknown unit is UNKNOWN_UNIT; a row without a key is MISSING_KEY', () => {
    const r = runImport(
      [table([HEADER, row('NH-1', '$1.00', 'BOX'), row(' ', '$1.00')])],
      northlineProfile,
    );
    expect(r.errors.map((e) => e.code)).toEqual(['UNKNOWN_UNIT', 'MISSING_KEY']);
  });

  it('a repeated header row is skipped; skipRows and stopAt end or drop rows', () => {
    const profile = { ...northlineProfile, skipRows: ['^Page \\d+'] };
    const tables = [
      table([HEADER, row('NH-1', '$1.00'), HEADER, ['Page 1 of 2']]),
      table([HEADER, row('NH-2', '$2.00')], { page: 2 }),
    ];
    const r = runImport(tables, profile);
    expect([r.lines.map((l) => l.targetKey), r.errors]).toEqual([['NH-1', 'NH-2'], []]);
    const stopped = runImport(
      [table([HEADER, row('NH-1', '$1.00'), ['END'], row('NH-2', '$2.00')])],
      {
        ...northlineProfile,
        tables: northlineProfile.tables.map((t) => ({ ...t, stopAt: '^END$' })),
      },
    );
    expect(stopped.lines.map((l) => l.targetKey)).toEqual(['NH-1']);
  });

  it('a PDF page without a repeated header continues the previous page’s table', () => {
    const pdf = { ...northlineProfile, source: 'pdf' as const };
    const page2 = table([row('NH-2', '$2.00'), row('NH-3', 'oops')], { page: 2 });
    const r = runImport(
      [table([['Title'], HEADER, row('NH-1', '$1.00')], { page: 1 }), page2],
      pdf,
    );
    expect(r.lines.map((l) => l.targetKey)).toEqual(['NH-1', 'NH-2']);
    expect(r.errors).toEqual([
      expect.objectContaining({ table: 1, sourceRow: 2, code: 'BAD_PRICE' }),
    ]);
    // stopAt ends the table, so nothing carries onto the next page.
    const stopped = runImport([table([HEADER, row('NH-1', '$1.00'), ['END']]), page2], {
      ...pdf,
      tables: pdf.tables.map((t) => ({ ...t, stopAt: '^END$' })),
    });
    expect(stopped.lines.map((l) => l.targetKey)).toEqual(['NH-1']);
  });

  it('a CSV/XLSX table without the header is never read with another table’s header', () => {
    const r = runImport(
      [table([HEADER, row('NH-1', '$1.00')]), table([row('NH-2', '$2.00')], { sheet: 'B' })],
      northlineProfile,
    );
    expect(r.lines.map((l) => l.targetKey)).toEqual(['NH-1']);
  });

  it('a grid row with an unreadable thickness is BAD_THICKNESS', () => {
    const grid = prairieProfile.tables.slice(0, 1);
    const t = table([
      ['Thickness', 'Clear', 'Low-Iron', 'Bronze', 'Grey', 'Acid Etch'],
      ['thick', '$1', '$1', '$1', '$1', '$1'],
      ['3/7"', '$1', '$1', '$1', '$1', '$1'],
    ]);
    const r = runImport([t], { ...prairieProfile, tables: grid });
    expect(r.errors.map((e) => [e.code, e.sourceRow])).toEqual([
      ['BAD_THICKNESS', 2],
      ['BAD_THICKNESS', 3],
    ]);
  });
});

describe('runImport metric list (Bow River shape, rows typed inline; the XLSX reader is Task 7)', () => {
  // SYNTHETIC rows copied from the Bow River fixture's two sheets.
  const profile = ImportProfile.parse({
    id: 'bow-river-test',
    supplierId: 'bow-river',
    version: 1,
    source: 'xlsx',
    tables: [
      {
        layout: 'list',
        headerMatch: ['Code', 'Thickness (mm)'],
        kind: 'glass',
        columns: {
          key: 'Code',
          price: 'Price / m2',
          thickness: 'Thickness (mm)',
          glassType: 'Product',
        },
        keyMap: { 'Clear toughened': 'clear', 'Laminated 10.38 clear': 'laminated-clear' },
      },
      {
        layout: 'list',
        headerMatch: ['Code', 'Operation'],
        kind: 'process',
        columns: { key: 'Code', price: 'Price', unit: 'Unit' },
        keyMap: { 'FAB-POL': 'edge:flat-polish', 'FAB-NOT': 'notch:hinge' },
      },
    ],
    priceUnit: 'per_m2',
    thicknessUnit: 'mm',
    unitMap: { each: 'each' },
    unitConvert: { 'per metre': 'm_to_linft' },
  });
  const r = runImport(
    [
      table(
        [
          ['Bow River Glass & Mirror - Price Book 2026 (SYNTHETIC)'],
          ['All prices CAD per m2, toughened'],
          [],
          ['Code', 'Product', 'Thickness (mm)', 'Price / m2', 'Notes'],
          ['BR-CLR-10T', 'Clear toughened', '10', '198', ''],
          ['BR-LAM-1010', 'Laminated 10.38 clear', '10.38', '228.9', 'Min area 0.3 m2'],
          ['BR-CLR-X', 'Clear toughened', '', '1', ''],
        ],
        { sheet: 'Glass' },
      ),
      table(
        [
          ['Code', 'Operation', 'Unit', 'Price'],
          ['FAB-POL', 'Flat polish', 'per metre', '7.95'],
          ['FAB-NOT', 'Notch / hinge cut', 'each', '23.5'],
        ],
        { sheet: 'Fabrication' },
      ),
    ],
    profile,
  );

  it('BR-CLR-10T $198.00/m² → clear|3200 at $18.39/sq ft (19800 × 0.09290304 = 1839.48)', () => {
    expect(line(r, 'glass', 'clear|3200')).toMatchObject({ unit: 'sqft' });
    expect(line(r, 'glass', 'clear|3200')?.cost.cents).toBe(1_839n);
  });

  it('10.38 mm laminated → 3322 ticks, $228.90/m² → $21.27/sq ft (2126.55 → 2127)', () => {
    expect(line(r, 'glass', 'laminated-clear|3322')?.cost.cents).toBe(2_127n);
  });

  it('FAB-POL $7.95/m → $2.42/lin ft; each stays each', () => {
    expect(line(r, 'process', 'edge:flat-polish')).toMatchObject({ unit: 'linft' });
    expect(line(r, 'process', 'edge:flat-polish')?.cost.cents).toBe(242n);
    expect(line(r, 'process', 'notch:hinge')?.cost.cents).toBe(2_350n);
  });

  it('an empty thickness is BAD_THICKNESS on its sheet row', () => {
    expect(r.errors).toEqual([
      expect.objectContaining({ table: 0, sourceRow: 7, code: 'BAD_THICKNESS' }),
    ]);
  });
});

describe('ImportProfile schema', () => {
  it('rejects a profile with an invalid regex', () => {
    const bad = { ...northlineProfile, skipRows: ['('] };
    expect(ImportProfile.safeParse(bad).success).toBe(false);
  });

  it('defaults priceUnit, thicknessUnit, unitConvert and skipRows', () => {
    const p = ImportProfile.parse({
      ...northlineProfile,
      priceUnit: undefined,
      unitConvert: undefined,
      skipRows: undefined,
      thicknessUnit: undefined,
    });
    expect([p.priceUnit, p.thicknessUnit, p.unitConvert, p.skipRows]).toEqual([
      'each',
      'in',
      {},
      [],
    ]);
  });
});
