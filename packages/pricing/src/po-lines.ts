import type { DesignResult, Panel } from '@openglazier/core/design-engine';
import { formatCut, Money, type UnitSystem } from '@openglazier/core/units';
import { TICKS_PER_FOOT } from './area.js';
import { hardwareKey, toPricingInput } from './from-design.js';
import { priceDesign, type PriceOptions } from './price-design.js';
import type { PriceBook } from './types.js';

export interface PoLineDraft {
  readonly kind: 'glass' | 'hardware';
  /** Glass: panel, glass, cut size and its fabrication; hardware: the SKU and its cut length. */
  readonly description: string;
  readonly qty: number;
  /** What the book prices; `missingPrice` when it lacks a key the line needs (0 for that key). */
  readonly unitCost: Money;
  readonly sku: string | null;
  /** Hardware: the cut length, so one SKU in several lengths stays apart; glass: null. */
  readonly lengthTicks: number | null;
  /** Pinned for the PO's DXF and drawings. */
  readonly panel: Panel | null;
  readonly missingPrice: boolean;
}

const COST_ONLY: PriceOptions = {
  strategy: { kind: 'cost-plus', markupBp: 0n },
  minMarginBp: 0n,
  labourRatePerHour: Money.zero(),
};

const FEATURE_NAMES = { hole: 'hole', notch: 'notch', cutout: 'cutout', 'corner-clip': 'clip' };

function fabrication(p: Panel): string {
  const counts = new Map<string, number>();
  for (const f of p.features) {
    const name = FEATURE_NAMES[f.kind];
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(
      ([name, n]) => `, ${String(n)} ${n === 1 ? name : name === 'notch' ? 'notches' : `${name}s`}`,
    )
    .join('');
}

/**
 * A solved design as PO lines priced from one supplier's book: one glass line per panel (glass and
 * its processes, at the book's minimum billable area) and one hardware line per SKU and cut length.
 */
export function poLinesFromDesign(
  r: DesignResult,
  book: PriceBook,
  opts: {
    readonly kinds: readonly ('glass' | 'hardware')[];
    readonly itemQty: number;
    readonly units: UnitSystem;
  },
): readonly PoLineDraft[] {
  const cut = (t: number) => formatCut(t, 16, opts.units);
  const out: PoLineDraft[] = [];
  if (opts.kinds.includes('glass')) {
    const { glass } = toPricingInput(r, book);
    r.panels.forEach((p, i) => {
      const piece = glass[i];
      if (!piece) return;
      const c = priceDesign(
        { glass: [piece], hardware: [], labourMinutes: 0, extras: [] },
        book,
        COST_ONLY,
      );
      out.push({
        kind: 'glass',
        description: `${p.id} ${p.glass.type} ${cut(p.glass.thicknessTicks)} ${cut(p.cutSize.widthTicks)} × ${cut(p.cutSize.heightTicks)}${fabrication(p)}`,
        qty: opts.itemQty,
        unitCost: c.cost,
        sku: null,
        lengthTicks: null,
        panel: p,
        missingPrice: c.warnings.some((w) => w.code === 'MISSING_PRICE'),
      });
    });
  }
  if (opts.kinds.includes('hardware')) {
    const qty = new Map<
      string,
      { sku: string; label: string; lengthTicks: number | undefined; qty: number }
    >();
    for (const l of r.hardware) {
      const sku = hardwareKey(l, book);
      // A finish the book has no SKU for still reaches the supplier, in the description.
      const label = l.finish !== undefined && sku === l.sku ? `${sku} ${l.finish}` : sku;
      const k = `${label}|${String(l.lengthTicks)}`;
      const q = qty.get(k) ?? { sku, label, lengthTicks: l.lengthTicks, qty: 0 };
      qty.set(k, { ...q, qty: q.qty + l.qty });
    }
    for (const { sku, label, lengthTicks, qty: n } of qty.values()) {
      const price = book.lines.find((l) => l.targetKind === 'hardware' && l.targetKey === sku);
      const feet =
        price?.unit === 'linft' && lengthTicks !== undefined
          ? Math.ceil(lengthTicks / TICKS_PER_FOOT)
          : 1;
      out.push({
        kind: 'hardware',
        description: lengthTicks === undefined ? label : `${label} × ${cut(lengthTicks)}`,
        qty: n * opts.itemQty,
        unitCost: price ? price.cost.mulFrac(BigInt(feet), 1n) : Money.zero(),
        sku,
        lengthTicks: lengthTicks ?? null,
        panel: null,
        missingPrice: !price,
      });
    }
  }
  return out;
}
