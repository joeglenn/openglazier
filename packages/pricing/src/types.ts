import type { Money } from '@openglazier/core/units';

export type PriceUnit = 'sqft' | 'linft' | 'each' | 'hour';
export type TargetKind = 'glass' | 'process' | 'hardware' | 'labour';

/**
 * Glass key: `<glassType>|<thicknessTicks>`, e.g. `clear|3048`. Process key, e.g. `edge:flat-polish`,
 * `notch:hinge`, `hole:upto-1in`, `cutout:outlet`, `clip:corner`. Hardware key: the SKU.
 */
export interface PriceBookLine {
  readonly targetKind: TargetKind;
  readonly targetKey: string;
  readonly unit: PriceUnit;
  readonly cost: Money;
}

export interface MinBillableArea {
  /** Whole quarter square feet: 12 = 3 sq ft. */
  readonly minSqftQuarters: number;
  /** true: round up to the next ¼ sq ft; false: round half-up to the nearest ¼ sq ft. */
  readonly roundUpToQuarter: boolean;
}

export interface PriceBook {
  readonly id: string;
  readonly supplierId: string;
  readonly version: number;
  readonly lines: readonly PriceBookLine[];
  readonly minBillable?: MinBillableArea;
  /** The date the supplier's prices took effect. */
  readonly effectiveFrom?: Date;
  /** What its supplier sells; a book without it (an older design's pin) is compared alone. */
  readonly supplierKind?: 'glass' | 'hardware' | 'both';
  /** A SAMPLE supplier's made-up prices: a real book's price always wins over them. */
  readonly sample?: true;
}

export type Strategy =
  | { readonly kind: 'cost-plus'; readonly markupBp: bigint }
  | { readonly kind: 'fixed-price'; readonly sell: Money }
  | { readonly kind: 'target-margin'; readonly marginBp: bigint };
