import { describe, expect, it } from 'vitest';
import type { PriceBookLine } from '../types.js';
import { table } from './csv.test-support.js';
import { ImportProfile, type ImportResult } from './profile.js';
import { runImport } from './run-import.js';

// SYNTHETIC rows typed inline, shaped like a two-page PDF sheet as the api's reader returns it
// (the merged thickness cell already spread onto each row it spans).
const line = (r: ImportResult, kind: PriceBookLine['targetKind'], key: string) =>
  r.lines.find((l) => l.targetKind === kind && l.targetKey === key);
const base = {
  id: 'p',
  supplierId: 's',
  version: 1,
  source: 'pdf',
  unitMap: {},
  thicknessUnit: 'mm',
  notAvailable: '^(n/?a|ask)$',
} as const;

describe('runImport matrix layout', () => {
  const glass = table([
    ['Thickness', 'Glass Type', 'Annealed', 'Tempered'],
    ['3mm', 'Clear', '1.00', '2.00'],
    ['3mm', 'Mirror', '3.00', ''],
    ['6mm', 'Clear', 'Ask', '4.50'],
    ['6mm', '', 'Per sq ft', ''],
    ['A note across the table', '', '', ''],
  ]);
  const r = runImport(
    [glass],
    ImportProfile.parse({
      ...base,
      tables: [
        {
          layout: 'matrix',
          headerMatch: ['Thickness', 'Glass Type'],
          kind: 'glass',
          rowKey: 'Glass Type',
          thicknessColumn: 'Thickness',
          valueColumns: { Annealed: '-annealed', Tempered: '-tempered' },
          priceUnit: 'per_sqft',
        },
      ],
    }),
  );

  it('glass rows × temper columns: <type><suffix>|<thickness>, per sq ft', () => {
    expect(r.lines.map((l) => [l.targetKind, l.targetKey, l.unit, l.cost.cents])).toEqual([
      ['glass', 'clear-annealed|960', 'sqft', 100n],
      ['glass', 'clear-tempered|960', 'sqft', 200n],
      ['glass', 'mirror-annealed|960', 'sqft', 300n],
      ['glass', 'clear-tempered|1920', 'sqft', 450n],
    ]);
  });

  it('a blank cell is not offered (no line, no error); "Ask" is NOT_AVAILABLE, never $0', () => {
    expect(line(r, 'glass', 'mirror-tempered|960')).toBeUndefined();
    expect(line(r, 'glass', 'clear-annealed|1920')).toBeUndefined();
    expect(r.errors.map((e) => [e.code, e.sourceRow])).toEqual([
      ['NOT_AVAILABLE', 4],
      ['MISSING_KEY', 5],
    ]);
  });

  it('thickness-band columns key each price on the band’s upper bound; per inch → per lin ft', () => {
    const edges = table([
      ['Per Inch', '3-6mm', '10mm'],
      ['Pencil', '0.50', '0.75'],
      ['Bullnose', '', '1.25'],
      ['Bevel:', '', ''],
      ['Bevel 2"', 'Ask', 'Ask'],
    ]);
    const e = runImport(
      [edges],
      ImportProfile.parse({
        ...base,
        tables: [
          {
            layout: 'matrix',
            headerMatch: ['Per Inch', '3-6mm'],
            kind: 'process',
            rowKey: 'Per Inch',
            valueColumns: { '3-6mm': '', '10mm': '' },
            keyMap: { Pencil: 'edge:pencil', Bullnose: 'edge:bullnose' },
            priceUnit: 'per_linin',
          },
        ],
      }),
    );
    expect(e.lines.map((l) => [l.targetKey, l.unit, l.cost.cents])).toEqual([
      ['edge:pencil|1920', 'linft', 600n],
      ['edge:pencil|3200', 'linft', 900n],
      ['edge:bullnose|3200', 'linft', 1_500n],
    ]);
    expect(e.errors.map((x) => x.code)).toEqual(['NOT_AVAILABLE', 'NOT_AVAILABLE']);
  });

  it('a band header that is not a thickness is BAD_THICKNESS on the row', () => {
    const e = runImport(
      [
        table([
          ['Item', 'Wide'],
          ['Pencil', '0.50'],
        ]),
      ],
      ImportProfile.parse({
        ...base,
        tables: [
          {
            layout: 'matrix',
            headerMatch: ['Item'],
            kind: 'process',
            rowKey: 'Item',
            valueColumns: { Wide: '' },
          },
        ],
      }),
    );
    expect(e.errors.map((x) => x.code)).toEqual(['BAD_THICKNESS']);
  });
});

describe('runImport list: positional columns, a price inside text, a table’s own unit', () => {
  it('#n names a cell by position; pricePattern takes the price out of a sentence', () => {
    const t = table([
      ['Each'],
      ['Hole up to 1"', '', '9.00'],
      ['Notch', '', 'Ask'],
      ['Coating', '', '', '2.10 per sq ft per side'],
      ['Coating', '', '', 'call us'],
    ]);
    const r = runImport(
      [t],
      ImportProfile.parse({
        ...base,
        tables: [
          {
            layout: 'list',
            headerMatch: ['Each'],
            kind: 'process',
            columns: { key: 'Each', price: '#2' },
            keyMap: { 'Hole up to 1"': 'hole|8128', Notch: 'notch' },
            priceUnit: 'each',
            stopAt: '^Coating',
          },
          {
            layout: 'list',
            headerMatch: ['Notch'],
            kind: 'process',
            columns: { key: '#0', price: '#3' },
            keyMap: { Coating: 'coating:shield' },
            pricePattern: '^(\\S+) per sq ft',
            priceUnit: 'per_sqft',
          },
        ],
      }),
    );
    expect(r.lines.map((l) => [l.targetKey, l.unit, l.cost.cents])).toEqual([
      ['hole|8128', 'each', 900n],
      ['coating:shield', 'sqft', 210n],
    ]);
    expect(r.errors.map((e) => [e.code, e.sourceRow])).toEqual([
      ['NOT_AVAILABLE', 3],
      ['BAD_PRICE', 5],
    ]);
  });
});
