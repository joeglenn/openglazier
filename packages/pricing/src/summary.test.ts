import type { DesignResult } from '@openglazier/core/design-engine';
import { rect } from '@openglazier/core/geometry';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { OPTS } from './fixtures.test-support.js';
import { SAMPLE_BOOK } from './sample-book.js';
import { priceSummary, snapshotOf } from './summary.js';
import type { PriceBook } from './types.js';

const IN = 8128;
// SYNTHETIC: one 20"×30" 3/8" clear lite with flat polish all round and one corner notch.
const LITE: DesignResult = {
  panels: [
    {
      id: 'p1',
      role: 'fixed',
      shape: rect(20 * IN, 30 * IN),
      glass: { type: 'clear', thicknessTicks: 3048 },
      edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
      features: [
        {
          kind: 'notch',
          id: 'knee-wall-1',
          edge: 0,
          offsetTicks: 0,
          widthTicks: 4 * IN,
          depthTicks: 6 * IN,
          radiusTicks: 0,
        },
      ],
      cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
    },
  ],
  hardware: [{ sku: 'GENERIC-CLAMP', qty: 4, panelId: 'p1' }],
  labour: [{ code: 'install', minutes: 45 }],
  diagnostics: [],
  scene: { panels: [] },
  plan: { segments: [] },
};

describe('priceSummary', () => {
  // SAMPLE: glass 576 in² = 4 sq ft × $18.60 = $74.40; polish 100" = 8 1/3 ft × $2.45 = $20.42;
  // notch $24.00; clamps 4 × $18.00 = $72.00; labour ¾ h × $85 = $63.75. Cost $254.57.
  // OPTS: cost-plus 35% → $343.67, less 10% → $309.30; margin 5473/30930 → 1769 bp.
  it('no snapshot: priced from the SAMPLE book with a CATALOG_SAMPLE info', () => {
    expect(priceSummary(LITE, null, OPTS)).toEqual({
      cost: { cents: '25457' },
      sell: { cents: '30930' },
      marginBp: '1769',
      warnings: [{ code: 'MARGIN_BELOW_MIN', marginBp: '1769', minBp: '2000' }],
      diagnostics: [expect.objectContaining({ severity: 'info', code: 'CATALOG_SAMPLE' })],
    });
  });

  it("the owner's books: no CATALOG_SAMPLE; keys they lack are MISSING_PRICE", () => {
    const glassOnly = {
      ...SAMPLE_BOOK,
      lines: SAMPLE_BOOK.lines.filter((l) => l.targetKind === 'glass'),
    };
    const p = priceSummary(LITE, snapshotOf([glassOnly]), OPTS);
    expect([p.diagnostics, p.warnings.filter((w) => w.code === 'MISSING_PRICE')]).toEqual([
      [],
      [
        { code: 'MISSING_PRICE', key: 'edge:flat-polish' },
        { code: 'MISSING_PRICE', key: 'notch:knee-wall' },
        { code: 'MISSING_PRICE', key: 'GENERIC-CLAMP' },
      ],
    ]);
  });

  it('a price from a SAMPLE book (one the real books lack) warns SAMPLE_PRICE', () => {
    const real = {
      ...SAMPLE_BOOK,
      id: 'real',
      lines: SAMPLE_BOOK.lines.filter((l) => l.targetKind !== 'hardware'),
    };
    const sample = { ...SAMPLE_BOOK, id: 'sample', sample: true } as const;
    const codes = (books: PriceBook[]) =>
      priceSummary(LITE, snapshotOf(books), OPTS).diagnostics.map((d) => [d.severity, d.code]);
    expect(codes([sample, real])).toEqual([['warning', 'SAMPLE_PRICE']]);
    expect(codes([sample, SAMPLE_BOOK])).toEqual([]);
  });

  it('a line priced in a unit the design cannot give (a notch per lin ft) → PRICE_FAILED at 0', () => {
    const bad = {
      ...SAMPLE_BOOK,
      lines: [
        {
          targetKind: 'process',
          targetKey: 'notch:knee-wall',
          unit: 'linft',
          cost: Money.cents(1n),
        },
      ] as const,
    };
    const p = priceSummary(LITE, snapshotOf([bad]), OPTS);
    expect([p.cost, p.sell, p.diagnostics.map((d) => d.code)]).toEqual([
      { cents: '0' },
      { cents: '0' },
      ['PRICE_FAILED'],
    ]);
  });
});
