import { Money } from '@openglazier/core/units';
import { billableSqftQuarters, TICKS_PER_FOOT } from './area.js';
import { applyStrategy, marginBp } from './strategies.js';
import type { PriceBook, PriceBookLine, PriceUnit, Strategy, TargetKind } from './types.js';

export interface GlassPiece {
  readonly glassKey: string;
  readonly widthTicks: number;
  readonly heightTicks: number;
  /** Shaped panels: the true area; width/height are the bounding box. */
  readonly areaTicks2: number;
  readonly qty: number;
  /** Per piece. `lengthTicks` is the length of one occurrence (needed for lin-ft prices). */
  readonly processes: readonly {
    readonly key: string;
    readonly qty: number;
    readonly lengthTicks?: number;
  }[];
}

export interface PricingInput {
  readonly glass: readonly GlassPiece[];
  /** `qty` counts the line's price unit (each, or lin ft for cut-to-length hardware). */
  readonly hardware: readonly { readonly sku: string; readonly qty: number }[];
  readonly labourMinutes: number;
  /** Passed through at cost: sell = cost, outside the strategy. */
  readonly extras: readonly { readonly description: string; readonly sell: Money }[];
}

export interface PriceOptions {
  readonly strategy: Strategy;
  readonly minMarginBp: bigint;
  readonly labourRatePerHour: Money;
  /** −1000n = 10% off sell. */
  readonly customerLevelBp?: bigint | undefined;
}

export interface CostingLine {
  readonly kind: TargetKind;
  readonly key: string;
  readonly qty: number;
  readonly unit: PriceUnit;
  readonly cost: Money;
}

export type PricingWarning =
  | { readonly code: 'MARGIN_BELOW_MIN'; readonly marginBp: bigint; readonly minBp: bigint }
  | { readonly code: 'MISSING_PRICE'; readonly key: string };

export interface Costing {
  readonly priceBookId: string;
  readonly priceBookVersion: number;
  /** Sum of `lines` plus extras. */
  readonly cost: Money;
  readonly sell: Money;
  readonly marginBp: bigint;
  readonly lines: readonly CostingLine[];
  readonly warnings: readonly PricingWarning[];
}

const big = BigInt;

/** Each line is rounded once (half-up), then summed; the strategy applies to the summed cost. */
export function priceDesign(input: PricingInput, book: PriceBook, opts: PriceOptions): Costing {
  const prices = new Map(book.lines.map((l) => [`${l.targetKind}:${l.targetKey}`, l]));
  const lines: CostingLine[] = [];
  const warnings: PricingWarning[] = [];
  const add = (kind: TargetKind, key: string, qty: number, extend: (l: PriceBookLine) => Money) => {
    const l = prices.get(`${kind}:${key}`);
    if (l) lines.push({ kind, key, qty, unit: l.unit, cost: extend(l) });
    else warnings.push({ code: 'MISSING_PRICE', key });
  };

  for (const g of input.glass) {
    const quarters = billableSqftQuarters(g.areaTicks2, book.minBillable);
    const extend = (l: PriceBookLine, qty: number, lengthTicks?: number): Money => {
      switch (l.unit) {
        case 'sqft':
          return l.cost.mulFrac(big(quarters * qty), 4n);
        case 'linft':
          if (lengthTicks === undefined) {
            throw new RangeError(`${l.targetKey} is priced per lin ft but has no length`);
          }
          return l.cost.mulFrac(big(lengthTicks * qty), big(TICKS_PER_FOOT));
        case 'each':
        case 'hour':
          return l.cost.mulFrac(big(qty), 1n);
      }
    };
    add('glass', g.glassKey, g.qty, (l) => extend(l, g.qty));
    for (const p of g.processes) {
      const qty = p.qty * g.qty;
      add('process', p.key, qty, (l) => extend(l, qty, p.lengthTicks));
    }
  }
  for (const h of input.hardware)
    add('hardware', h.sku, h.qty, (l) => l.cost.mulFrac(big(h.qty), 1n));
  lines.push({
    kind: 'labour',
    key: 'labour',
    qty: input.labourMinutes,
    unit: 'hour',
    cost: opts.labourRatePerHour.mulFrac(big(input.labourMinutes), 60n),
  });

  const sum = (ms: readonly Money[]) => ms.reduce((s, m) => s.add(m), Money.zero());
  const itemCost = sum(lines.map((l) => l.cost));
  const extras = sum(input.extras.map((e) => e.sell));
  const cost = itemCost.add(extras);
  const sell = applyStrategy(itemCost, opts.strategy)
    .add(extras)
    .mulFrac(10_000n + (opts.customerLevelBp ?? 0n), 10_000n);
  const margin = marginBp(cost, sell);
  if (margin < opts.minMarginBp) {
    warnings.push({ code: 'MARGIN_BELOW_MIN', marginBp: margin, minBp: opts.minMarginBp });
  }
  return {
    priceBookId: book.id,
    priceBookVersion: book.version,
    cost,
    sell,
    marginBp: margin,
    lines,
    warnings,
  };
}
