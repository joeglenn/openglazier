import type { BomLine, DesignResult, Panel } from '@openglazier/core/design-engine';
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

type Resolve = (key: string, measureTicks: number) => string;

/**
 * A book's key for a process: the key itself, else its band `key|N` with the smallest N at or over
 * the measure (glass thickness; a hole's diameter), else the same for its family (`notch:hinge` →
 * `notch`). Nothing fits: the key, so the costing reports MISSING_PRICE.
 */
function resolver(book: PriceBook): Resolve {
  const keys = new Set<string>();
  const bands = new Map<string, number[]>();
  for (const l of book.lines) {
    if (l.targetKind !== 'process') continue;
    keys.add(l.targetKey);
    const m = /^(.+)\|(\d+)$/.exec(l.targetKey);
    if (m?.[1] !== undefined) bands.set(m[1], [...(bands.get(m[1]) ?? []), Number(m[2])]);
  }
  for (const ns of bands.values()) ns.sort((a, b) => a - b);
  return (key, measure) => {
    for (const k of new Set([key, key.split(':')[0] ?? key])) {
      if (keys.has(k)) return k;
      const n = bands.get(k)?.find((x) => x >= measure);
      if (n !== undefined) return `${k}|${String(n)}`;
    }
    return key;
  };
}

function processes(p: Panel, cutPerimeter: number, resolve: Resolve): GlassPiece['processes'] {
  const t = p.glass.thicknessTicks;
  const out: { key: string; qty: number; lengthTicks?: number }[] = [];
  const kinds = new Set(p.edgework);
  if (kinds.size === 1) {
    // One kind all round: polish the cut outline, notch sides included.
    const [kind] = kinds;
    if (kind !== undefined && kind !== 'none')
      out.push({ key: resolve(`edge:${kind}`, t), qty: 1, lengthTicks: cutPerimeter });
  } else {
    // shortcut: mixed edgework prices the designed edges, not notch sides; split per cut edge if it matters.
    const lengths = edgeLengths(p.shape.outer);
    const byKind = new Map<string, number>();
    p.edgework.forEach((k, i) => {
      if (k !== 'none') byKind.set(k, (byKind.get(k) ?? 0) + (lengths[i] ?? 0));
    });
    for (const [k, len] of byKind)
      out.push({ key: resolve(`edge:${k}`, t), qty: 1, lengthTicks: len });
  }
  const counts = new Map<string, number>();
  for (const f of p.features) {
    const key =
      f.kind === 'hole'
        ? resolve(holeKey(f.diameterTicks), f.diameterTicks)
        : resolve(
            f.kind === 'notch'
              ? // shortcut: the id's stem names the role (hinge-2 → notch:hinge), so an owner's nib
                // n1 prices as notch:n1, else notch; give Feature a role when nibs get their own price.
                `notch:${f.id.replace(/-\d+$/, '')}`
              : f.kind === 'cutout'
                ? `cutout:${f.defId}`
                : 'clip:corner',
            t,
          );
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // shortcut: every cut-out ring (flat glass) prices as an outlet; give rings a role when others are priced.
  if (p.shape.holes.length > 0) {
    const key = resolve('cutout:outlet', t);
    counts.set(key, (counts.get(key) ?? 0) + p.shape.holes.length);
  }
  for (const [key, qty] of counts) out.push({ key, qty });
  return out;
}

/** The book's key for a hardware line: `<sku>|<finish>` when the book prices that finish, else the SKU. */
export function hardwareKey(l: BomLine, book: PriceBook): string {
  const key = l.finish === undefined ? l.sku : `${l.sku}|${l.finish}`;
  return book.lines.some((b) => b.targetKind === 'hardware' && b.targetKey === key) ? key : l.sku;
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
  const resolve = resolver(book);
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
      processes: processes(p, perimeter(cut.outer), resolve),
    };
  });
  const hardware = new Map<string, number>();
  for (const l of r.hardware) {
    const sku = hardwareKey(l, book);
    const qty =
      linft.has(sku) && l.lengthTicks !== undefined
        ? l.qty * Math.ceil(l.lengthTicks / TICKS_PER_FOOT)
        : l.qty;
    hardware.set(sku, (hardware.get(sku) ?? 0) + qty);
  }
  return {
    glass,
    hardware: [...hardware].map(([sku, qty]) => ({ sku, qty })),
    labourMinutes: r.labour.reduce((s, l) => s + l.minutes, 0),
    extras: [],
  };
}

/**
 * The active books of several suppliers as one book: the first real book that prices a key wins
 * (SAMPLE books only fill what no real book prices), and the minimum billable area is the first
 * such book's that has one.
 */
// shortcut: one merged book, so two glass suppliers share one minimum; quotes price per glass supplier with compareVendors.
export function mergeBooks(given: readonly PriceBook[]): PriceBook {
  const books = [...given].sort((a, b) => Number(a.sample === true) - Number(b.sample === true));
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
