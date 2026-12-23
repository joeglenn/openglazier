import {
  DESIGN_DEFAULT_RULES,
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  solveById,
} from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import { priceSummary, SAMPLE_BOOK, snapshotOf, type PriceOptions } from '@openglazier/pricing';
import { describe, expect, it } from 'vitest';

const OPTS: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 5_000n },
  minMarginBp: 2_500n,
  labourRatePerHour: Money.cents(8_500n),
};
const solve = (id: string) => {
  const t = DESIGN_MODULES.shower.templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return solveById('shower', t.input, {
    rules: SHOWER_DEFAULT_RULES,
    catalog: GENERIC_SHOWER_CATALOG,
    units: 'imperial',
  });
};

describe('priceSummary', () => {
  it.each(DESIGN_MODULES.shower.templates().map((t) => t.id))(
    'template %s: the SAMPLE book prices every line, sell = cost × 1.5, flagged CATALOG_SAMPLE',
    (id) => {
      const p = priceSummary(solve(id), null, OPTS);
      expect(p.warnings).toEqual([]);
      expect(p.diagnostics.map((d) => [d.code, d.severity])).toEqual([['CATALOG_SAMPLE', 'info']]);
      expect(Money.fromJSON(p.sell).equals(Money.fromJSON(p.cost).mulFrac(3n, 2n))).toBe(true);
      expect(p.marginBp).toBe('3333');
    },
  );

  it.each(DESIGN_MODULES.entrance.templates().map((t) => [t.id, t.input] as const))(
    'entrance template %s: the SAMPLE book prices every line (fittings, notches, holes, channel)',
    (_, input) => {
      const r = solveById('entrance', input, {
        rules: DESIGN_DEFAULT_RULES,
        catalog: GENERIC_SHOWER_CATALOG,
        units: 'imperial',
      });
      const p = priceSummary(r, null, OPTS);
      expect(p.warnings).toEqual([]);
      expect(p.diagnostics.map((d) => d.code)).toEqual(['CATALOG_SAMPLE']);
      expect(Money.fromJSON(p.sell).equals(Money.fromJSON(p.cost).mulFrac(3n, 2n))).toBe(true);
      expect(Money.fromJSON(p.cost).isZero()).toBe(false);
    },
  );

  it.each(DESIGN_MODULES.railing.templates().map((t) => [t.id, t.input] as const))(
    'railing template %s: the SAMPLE book prices every line (glass, shoe, caps, posts, gates)',
    (_, input) => {
      const r = solveById('railing', input, {
        rules: DESIGN_DEFAULT_RULES,
        catalog: GENERIC_SHOWER_CATALOG,
        units: 'imperial',
      });
      const p = priceSummary(r, null, OPTS);
      expect(p.warnings).toEqual([]);
      expect(p.diagnostics.map((d) => d.code)).toEqual(['CATALOG_SAMPLE']);
      expect(Money.fromJSON(p.sell).equals(Money.fromJSON(p.cost).mulFrac(3n, 2n))).toBe(true);
      expect(Money.fromJSON(p.cost).isZero()).toBe(false);
    },
  );

  it('an owner book without the generic hardware → MISSING_PRICE per SKU; low markup → MARGIN_BELOW_MIN', () => {
    const glassOnly = {
      ...SAMPLE_BOOK,
      lines: SAMPLE_BOOK.lines.filter((l) => l.targetKind !== 'hardware'),
    };
    const p = priceSummary(solve('door-panel'), snapshotOf([glassOnly]), {
      ...OPTS,
      strategy: { kind: 'cost-plus', markupBp: 1_000n },
    });
    expect(p.diagnostics).toEqual([]);
    expect(p.warnings).toEqual([
      { code: 'MISSING_PRICE', key: 'GENERIC-HINGE' },
      { code: 'MISSING_PRICE', key: 'GENERIC-PULL' },
      { code: 'MISSING_PRICE', key: 'GENERIC-CLAMP' },
      { code: 'MARGIN_BELOW_MIN', marginBp: '909', minBp: '2500' },
    ]);
  });

  it('a book line the design cannot use (a notch priced per lin ft) → PRICE_FAILED, not a thrown error', () => {
    const bad = {
      ...SAMPLE_BOOK,
      lines: SAMPLE_BOOK.lines.map((l) =>
        l.targetKey === 'notch:knee-wall' ? { ...l, unit: 'linft' as const } : l,
      ),
    };
    const p = priceSummary(solve('knee-wall-notched'), snapshotOf([bad]), OPTS);
    expect([p.sell, p.diagnostics.map((d) => d.code)]).toEqual([{ cents: '0' }, ['PRICE_FAILED']]);
  });
});
