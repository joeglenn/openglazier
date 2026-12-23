import type { DesignResult, Panel } from '@openglazier/core/design-engine';
import { applyFeatures, area, edgeLengths, perimeter } from '@openglazier/core/geometry';
import { TICKS_PER_FOOT } from './area.js';
import type { GlassPiece, PricingInput } from './price-design.js';
import type { PriceBook } from './types.js';

const IN = 8128;

const holeKey = (diameterTicks: number) =>
  diameterTicks <= IN
    ? 'hole:upto-1in'
    : diameterTicks <= 2 * IN
      ? 'hole:1in-2in'
      : 'hole:over-2in';

function processes(p: Panel, cutPerimeter: number): GlassPiece['processes'] {
  const out: { key: string; qty: number; lengthTicks?: number }[] = [];
  const kinds = new Set(p.edgework);
  if (kinds.size === 1) {
    // One kind all round: polish the cut outline, notch sides included.
    const [kind] = kinds;
    if (kind !== undefined && kind !== 'none')
      out.push({ key: `edge:${kind}`, qty: 1, lengthTicks: cutPerimeter });
  } else {
    // shortcut: mixed edgework prices the designed edges, not notch sides; split per cut edge if it matters.
    const lengths = edgeLengths(p.shape.outer);
    const byKind = new Map<string, number>();
    p.edgework.forEach((k, i) => {
      if (k !== 'none') byKind.set(k, (byKind.get(k) ?? 0) + (lengths[i] ?? 0));
    });
    for (const [k, len] of byKind) out.push({ key: `edge:${k}`, qty: 1, lengthTicks: len });
  }
  const counts = new Map<string, number>();
  for (const f of p.features) {
    const key =
      f.kind === 'hole'
        ? holeKey(f.diameterTicks)
        : f.kind === 'notch'
          ? // shortcut: the id's stem names the role (hinge-2 → notch:hinge), so an owner's nib n1
            // prices as notch:n1 (MISSING_PRICE); give Feature a role when nibs get their own price.
            `notch:${f.id.replace(/-\d+$/, '')}`
          : f.kind === 'cutout'
            ? `cutout:${f.defId}`
            : 'clip:corner';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, qty] of counts) out.push({ key, qty });
  return out;
}

/**
 * A solved design as priceable quantities. Glass is the cut outline (notches, clips and holes off);
 * `book` says which hardware is bought by the lin ft, so a cut piece buys whole feet.
 */
export function toPricingInput(r: DesignResult, book: PriceBook): PricingInput {
  const linft = new Set(
    book.lines
      .filter((l) => l.targetKind === 'hardware' && l.unit === 'linft')
      .map((l) => l.targetKey),
  );
  const glass = r.panels.map((p): GlassPiece => {
    // Cutouts need their catalogue shapes; they are priced per piece, so the area ignores them.
    const cut = applyFeatures(
      p.shape,
      p.features.filter((f) => f.kind !== 'cutout'),
      new Map(),
    ).shape;
    return {
      glassKey: `${p.glass.type}|${String(p.glass.thicknessTicks)}`,
      widthTicks: p.cutSize.widthTicks,
      heightTicks: p.cutSize.heightTicks,
      areaTicks2: area(cut),
      qty: 1,
      processes: processes(p, perimeter(cut.outer)),
    };
  });
  const hardware = new Map<string, number>();
  for (const l of r.hardware) {
    const qty =
      linft.has(l.sku) && l.lengthTicks !== undefined
        ? l.qty * Math.ceil(l.lengthTicks / TICKS_PER_FOOT)
        : l.qty;
    hardware.set(l.sku, (hardware.get(l.sku) ?? 0) + qty);
  }
  return {
    glass,
    hardware: [...hardware].map(([sku, qty]) => ({ sku, qty })),
    labourMinutes: r.labour.reduce((s, l) => s + l.minutes, 0),
    extras: [],
  };
}

/**
 * The active books of several suppliers as one book: the first book that prices a key wins, and the
 * minimum billable area is the first book's that has one.
 */
// shortcut: one merged book, so two glass suppliers share one minimum; price per supplier with compareVendors when the owner buys glass from both.
export function mergeBooks(books: readonly PriceBook[]): PriceBook {
  const seen = new Set<string>();
  const lines = books.flatMap((b) =>
    b.lines.filter((l) => {
      const k = `${l.targetKind}:${l.targetKey}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }),
  );
  const min = books.find((b) => b.minBillable)?.minBillable;
  return {
    id: books.map((b) => b.id).join('+'),
    supplierId: books.map((b) => b.supplierId).join('+'),
    version: Math.max(0, ...books.map((b) => b.version)),
    lines,
    ...(min ? { minBillable: min } : {}),
  };
}
