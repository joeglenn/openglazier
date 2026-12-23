import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyStrategy, marginBp } from './strategies.js';

const c100 = Money.cents(10_000n);

describe('applyStrategy and marginBp', () => {
  // Hand-calculated: 100 × 1.35 = 135.00, margin 35/135 = 2592.6 → 2593 bp;
  // 100 / 0.70 = 142.857 → 142.86, margin 42.86/142.86 = 3000.1 → 3000 bp; 150/250 = 6000 bp.
  it.each([
    [{ kind: 'cost-plus', markupBp: 3_500n }, 13_500n, 2_593n],
    [{ kind: 'target-margin', marginBp: 3_000n }, 14_286n, 3_000n],
    [{ kind: 'fixed-price', sell: Money.cents(25_000n) }, 25_000n, 6_000n],
  ] as const)('%o on $100 → sell %s, margin %s bp', (s, sell, m) => {
    const out = applyStrategy(c100, s);
    expect([out.cents, marginBp(c100, out)]).toEqual([sell, m]);
  });

  it('property: cost-plus never sells below cost', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        fc.bigInt({ min: 0n, max: 50_000n }),
        (c, bp) => applyStrategy(Money.cents(c), { kind: 'cost-plus', markupBp: bp }).cents >= c,
      ),
    );
  });

  it('target margin ≥ 100% is rejected', () => {
    expect(() => applyStrategy(c100, { kind: 'target-margin', marginBp: 10_000n })).toThrow(
      RangeError,
    );
  });

  it('margin is 0 when sell is 0 and negative when selling below cost', () => {
    expect(marginBp(c100, Money.zero())).toBe(0n);
    expect(marginBp(c100, Money.cents(8_000n))).toBe(-2_500n);
  });
});
