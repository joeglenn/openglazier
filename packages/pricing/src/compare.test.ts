import type { DesignResult } from '@openglazier/core/design-engine';
import { rect } from '@openglazier/core/geometry';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { compareVendors, usesSample } from './compare.js';
import { OPTS, SYNTHETIC_BOOK } from './fixtures.test-support.js';
import type { PriceBook } from './types.js';

const IN = 8128;
const notch = (id: string, offsetTicks: number) =>
  ({
    kind: 'notch',
    id,
    edge: 3,
    offsetTicks,
    widthTicks: 2 * IN,
    depthTicks: IN,
    radiusTicks: 0,
  }) as const;
/** SYNTHETIC: a 20"×30" 3/8" clear door, flat polish all round, two hinge notches, one pull. */
const DOOR: DesignResult = {
  panels: [
    {
      id: 'p1',
      role: 'door',
      shape: rect(20 * IN, 30 * IN),
      glass: { type: 'clear', thicknessTicks: 3048 },
      edgework: ['flat-polish', 'flat-polish', 'flat-polish', 'flat-polish'],
      features: [notch('hinge-1', 5 * IN), notch('hinge-2', 23 * IN)],
      cutSize: { widthTicks: 20 * IN, heightTicks: 30 * IN },
    },
  ],
  hardware: [{ sku: 'NH-PUL-08-BN', qty: 1, panelId: 'p1' }],
  labour: [{ code: 'install', minutes: 90 }],
  diagnostics: [],
  scene: { panels: [] },
  plan: { segments: [] },
};

const repriceGlass = (id: string, cents: bigint): PriceBook => ({
  ...SYNTHETIC_BOOK,
  id,
  lines: SYNTHETIC_BOOK.lines.map((l) =>
    l.targetKind === 'glass' ? { ...l, cost: Money.cents(cents) } : l,
  ),
});
const B_HIGH = repriceGlass('high', 2_500n);
const B_LOW = repriceGlass('low', 1_500n);
const ids = (cs: readonly { priceBookId: string }[]) => cs.map((c) => c.priceBookId);
const missing = (c: { warnings: readonly { code: string }[] } | undefined) =>
  c?.warnings.filter((w) => w.code === 'MISSING_PRICE');

/** The SYNTHETIC book split by supplier: glass and processes from one, the pull from another. */
const glassOnly = (id: string, cents: bigint, extra: Partial<PriceBook> = {}): PriceBook => ({
  ...repriceGlass(id, cents),
  supplierId: id,
  supplierKind: 'glass',
  lines: repriceGlass(id, cents).lines.filter((l) => l.targetKind !== 'hardware'),
  ...extra,
});
const HARDWARE: PriceBook = {
  id: 'hw',
  supplierId: 'hw',
  version: 2,
  supplierKind: 'hardware',
  lines: SYNTHETIC_BOOK.lines.filter((l) => l.targetKind === 'hardware'),
};

describe('compareVendors', () => {
  it('sorts by sell, cheapest first', () => {
    expect(ids(compareVendors(DOOR, [B_HIGH, B_LOW], OPTS))).toEqual(['low', 'high']);
  });

  it('a book missing a price ranks after complete books, even though it looks cheaper', () => {
    const noGlass: PriceBook = {
      ...SYNTHETIC_BOOK,
      id: 'no-glass',
      lines: SYNTHETIC_BOOK.lines.filter((l) => l.targetKind !== 'glass'),
    };
    expect(ids(compareVendors(DOOR, [noGlass, B_HIGH], OPTS))).toEqual(['high', 'no-glass']);
  });

  it('on equal sell, the complete book comes first', () => {
    // Labour-only design: every book sells the same, the empty book misses the hardware price.
    const bare = { ...DOOR, panels: [], hardware: [{ sku: 'NH-PUL-08-BN', qty: 0 }] };
    const empty: PriceBook = { ...SYNTHETIC_BOOK, id: 'empty', lines: [] };
    expect(ids(compareVendors(bare, [empty, B_LOW], OPTS))).toEqual(['low', 'empty']);
  });

  it('a glass book plus a separate hardware book price the door fully, named by the glass book', () => {
    const [c, ...rest] = compareVendors(DOOR, [glassOnly('glass', 1_860n), HARDWARE], OPTS);
    expect([missing(c), c?.priceBookId, c?.books.map((b) => b.id), rest]).toEqual([
      [],
      'glass',
      ['glass', 'hw'],
      [],
    ]);
    // The same costing as the one book that holds every price.
    expect(c?.sell).toEqual(compareVendors(DOOR, [SYNTHETIC_BOOK], OPTS)[0]?.sell);
  });

  it('compares glass suppliers, each with the hardware books: cheapest complete first', () => {
    const cs = compareVendors(
      DOOR,
      [glassOnly('dear', 2_500n), HARDWARE, glassOnly('cheap', 1_500n)],
      OPTS,
    );
    expect([ids(cs), cs.map(missing)]).toEqual([
      ['cheap', 'dear'],
      [[], []],
    ]);
  });

  it('a SAMPLE glass book never competes with a real one, even when cheaper or older', () => {
    const sample = glassOnly('sample', 100n, { sample: true });
    const cs = compareVendors(DOOR, [sample, HARDWARE, glassOnly('real', 2_500n)], OPTS);
    expect(ids(cs)).toEqual(['real']);
    expect(cs.map((c) => usesSample(c, c.books))).toEqual([false]);
  });

  it('a SAMPLE book fills only what no real book prices, and usesSample says so', () => {
    const sampleHw: PriceBook = { ...HARDWARE, id: 'sample-hw', sample: true };
    const cs = compareVendors(DOOR, [sampleHw, glassOnly('real', 1_860n)], OPTS);
    expect([ids(cs), cs.map(missing), cs.map((c) => usesSample(c, c.books))]).toEqual([
      ['real'],
      [[]],
      [true],
    ]);
  });

  it('a key nobody prices stays MISSING_PRICE, never $0', () => {
    const [c] = compareVendors(DOOR, [glassOnly('glass', 1_860n)], OPTS);
    expect(missing(c)).toEqual([{ code: 'MISSING_PRICE', key: 'NH-PUL-08-BN' }]);
    expect(compareVendors(DOOR, [], OPTS)).toEqual([]);
  });

  it('hardware books only: one costing each, the glass MISSING_PRICE', () => {
    const cs = compareVendors(DOOR, [HARDWARE], OPTS);
    expect([ids(cs), missing(cs[0])?.length]).toEqual([['hw'], 3]);
  });
});
