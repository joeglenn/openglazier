import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import type { BomLine, SceneFitting } from '../../design-engine/spi.js';
import { doorWeightGrams } from '../../design-engine/weight.js';
import { applyFeatures, type Feature } from '../../geometry/features.js';
import type { Vec2 } from '../../geometry/types.js';
import { toTicks } from '../../units/length.js';
import { paramTicks, ruleMissing } from '../shower/rules.js';
import type { PlacedPanel } from './panels.js';
import type { EntranceInput } from './schema.js';

type Corner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

/**
 * Patch fittings as glass prep (a corner notch + a hole), pivots, locks, pulls, channels, clamps
 * and tracks, all with SYNTHETIC generic SKUs (TODO(real-data): the owner's hardware line).
 * `ratings` (door id → the lower of its patch set and its closer) feeds validate()'s
 * hingeRatingGrams; sliders are weighed here against their track's rating.
 */
export function fitHardware(
  input: EntranceInput,
  panels: readonly PlacedPanel[],
  rules: RuleSet,
): {
  readonly panels: readonly PlacedPanel[];
  readonly bom: readonly BomLine[];
  readonly ratings: ReadonlyMap<string, number>;
  readonly fittings: ReadonlyMap<string, readonly SceneFitting[]>;
  readonly diagnostics: readonly Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const p = (key: string) => paramTicks(rules, `entrance.${key}`, diagnostics);
  const bom: BomLine[] = [];
  const ratings = new Map<string, number>();
  const features = new Map<string, Feature[]>();
  const fittings = new Map<string, SceneFitting[]>();
  const buy = (panelId: string, sku: string, qty = 1, lengthTicks?: number) => {
    if (qty > 0)
      bom.push({ sku, qty, panelId, ...(lengthTicks === undefined ? {} : { lengthTicks }) });
  };
  const listOf = <T>(m: Map<string, T[]>, id: string) => {
    const l = m.get(id) ?? [];
    m.set(id, l);
    return l;
  };
  const show = (panelId: string, role: SceneFitting['role'], at: Vec2) => {
    listOf(fittings, panelId).push({ role, at });
  };
  const hole = (pp: PlacedPanel, center: Vec2, diameterTicks: number): Vec2 => {
    const list = listOf(features, pp.id);
    const n = list.filter((f) => f.kind === 'hole').length + 1;
    list.push({ kind: 'hole', id: `h${String(n)}`, center, diameterTicks });
    return center;
  };
  const [notchW, notchD, holeD, holeX, holeY] = [
    p('patchNotchWidthTicks'),
    p('patchNotchDepthTicks'),
    p('patchHoleDiameterTicks'),
    p('patchHoleXTicks'),
    p('patchHoleYTicks'),
  ];
  const cornerHole = (pp: PlacedPanel, c: Corner) => {
    const { widthTicks: w, heightTicks: h } = pp.cutSize;
    return hole(
      pp,
      { x: c.endsWith('left') ? holeX : w - holeX, y: c.startsWith('bottom') ? holeY : h - holeY },
      holeD,
    );
  };
  /** A notch open to the corner (edge 0 is the bottom, edge 2 the top, run right to left) + its hole. */
  const patch = (pp: PlacedPanel, c: Corner, stem: 'patch' | 'lock') => {
    const list = listOf(features, pp.id);
    const n = list.filter((f) => f.id.startsWith(`${stem}-`)).length + 1;
    const atStart = c === 'bottom-left' || c === 'top-right';
    list.push({
      kind: 'notch',
      id: `${stem}-${String(n)}`,
      edge: c.startsWith('bottom') ? 0 : 2,
      offsetTicks: atStart ? 0 : pp.cutSize.widthTicks - notchW,
      widthTicks: notchW,
      depthTicks: notchD,
      radiusTicks: rules.validation.notchMinRadiusTicks,
    });
    show(pp.id, 'patch', cornerHole(pp, c));
  };

  const clampRule = rules.placements.find((r) => r.role === 'clamp' && r.module === undefined);
  const clampCount = (length: number) =>
    clampRule
      ? ((clampRule.bands.find((b) => length <= b.upToTicks) ?? clampRule.bands.at(-1))?.count ?? 0)
      : ruleMissing(diagnostics, 'clamp placement rule');
  /** `n` clamps from `a` toward `b`, the end ones `edgeOffset` in (one alone sits in the middle). */
  const clamps = (pp: PlacedPanel, a: Vec2, b: Vec2, n: number) => {
    const len = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    const o = clampRule?.edgeOffsetTicks ?? 0;
    for (let i = 0; i < n; i++) {
      const s = n === 1 ? 1 / 2 : (o + (i * (len - 2 * o)) / (n - 1)) / len;
      show(pp.id, 'clamp', {
        x: toTicks(a.x + (b.x - a.x) * s, 'nearest'),
        y: toTicks(a.y + (b.y - a.y) * s, 'nearest'),
      });
    }
  };

  const els = input.elements;
  const byId = new Map(panels.map((x) => [x.id, x]));
  const transom = byId.get('transom');
  const doorIdx = els.flatMap((e, i) => (e.kind === 'door' ? [i] : []));
  const [first, last] = [doorIdx[0] ?? -1, doorIdx.at(-1) ?? -1];

  for (const e of els) {
    const pp = byId.get(e.id);
    if (!pp) continue;
    const { widthTicks: w, heightTicks: h } = pp.cutSize;
    if (e.kind === 'door') {
      const [pivot, lockSide] =
        e.pivotSide === 'left' ? (['left', 'right'] as const) : (['right', 'left'] as const);
      patch(pp, `bottom-${pivot}`, 'patch');
      patch(pp, `top-${pivot}`, 'patch');
      if (e.lock) patch(pp, `bottom-${lockSide}`, 'lock');
      const [centre, spacing, edge] = [
        p('pullCentreHeightTicks'),
        p('pullHoleSpacingTicks'),
        p('pullEdgeOffsetTicks'),
      ];
      const x = lockSide === 'right' ? w - edge : edge;
      const below = toTicks(spacing / 2, 'down');
      hole(pp, { x, y: centre - below }, p('pullHoleDiameterTicks'));
      hole(pp, { x, y: centre - below + spacing }, p('pullHoleDiameterTicks'));
      show(pp.id, 'handle', { x, y: centre });
      buy(e.id, 'GENERIC-PATCH-BOTTOM');
      buy(e.id, 'GENERIC-PATCH-TOP');
      buy(e.id, e.closer === 'floor-spring' ? 'GENERIC-FLOOR-SPRING' : 'GENERIC-FLOOR-PIVOT');
      if (e.lock) {
        buy(e.id, 'GENERIC-PATCH-LOCK');
        buy(e.id, 'GENERIC-FLOOR-KEEPER');
      }
      buy(e.id, 'GENERIC-PULL-PAIR');
      if (!transom) buy(e.id, 'GENERIC-TOP-PIVOT');
      const closer = p(
        e.closer === 'floor-spring' ? 'floorSpringRatingGrams' : 'freePivotRatingGrams',
      );
      ratings.set(e.id, Math.min(p('patchRatingGrams'), closer));
    } else if (e.kind === 'fixed') {
      if (input.fixing === 'u-channel') buy(e.id, 'GENERIC-U-CHANNEL', 2, w);
      else {
        const n = clampCount(w);
        buy(e.id, 'GENERIC-GLASS-CLAMP', 2 * n);
        clamps(pp, { x: 0, y: 0 }, { x: w, y: 0 }, n);
        clamps(pp, { x: 0, y: h }, { x: w, y: h }, n);
      }
    } else {
      buy(e.id, 'GENERIC-SLIDE-TRACK', 1, 2 * w);
      buy(e.id, 'GENERIC-SLIDE-CARRIER', 2);
      buy(e.id, 'GENERIC-FLOOR-GUIDE');
      buy(e.id, 'GENERIC-FLUSH-PULL');
      const grams = doorWeightGrams(pp, rules.validation.densityMgPerCm3);
      const rating = p('sliderRatingGrams');
      if (grams > BigInt(rating)) {
        diagnostics.push({
          severity: 'error',
          code: 'SLIDER_TOO_HEAVY',
          message: `Slider ${e.id} weighs ${String(grams)} g; its track is rated for ${String(rating)} g`,
          target: { panelId: e.id },
        });
      }
    }
  }

  if (transom) {
    const { widthTicks: w, heightTicks: h } = transom.cutSize;
    let pivots = 0;
    for (const i of doorIdx) {
      const e = els[i];
      if (e?.kind !== 'door' || !byId.has(e.id)) continue;
      const atEnd = e.pivotSide === 'left' ? i === first : i === last;
      if (!atEnd) {
        diagnostics.push({
          severity: 'error',
          code: 'PIVOT_MID_TRANSOM',
          message: `Door ${e.id} pivots under the middle of the transom; pivot it at a transom end`,
          target: { panelId: e.id },
        });
        continue;
      }
      patch(transom, `bottom-${e.pivotSide}`, 'patch');
      pivots++;
    }
    buy('transom', 'GENERIC-PATCH-TRANSOM', pivots);
    let corners = 0;
    for (const [i, side] of [
      [first - 1, 'left'],
      [last + 1, 'right'],
    ] as const) {
      const e = els[i];
      const lite = e?.kind === 'fixed' ? byId.get(e.id) : undefined;
      if (!lite) continue;
      show('transom', 'patch', cornerHole(transom, `top-${side}`));
      cornerHole(lite, side === 'left' ? 'top-right' : 'top-left');
      corners++;
    }
    buy('transom', 'GENERIC-PATCH-CORNER', corners);
    if (input.fixing === 'u-channel') buy('transom', 'GENERIC-U-CHANNEL', 1, w);
    else {
      const n = clampCount(w);
      buy('transom', 'GENERIC-GLASS-CLAMP', n);
      clamps(transom, { x: 0, y: h }, { x: w, y: h }, n);
    }
  }

  for (const fin of panels.filter((x) => x.kind === 'fin')) {
    const n = clampCount(fin.cutSize.heightTicks);
    buy(fin.id, 'GENERIC-FIN-CLAMP', n);
    clamps(fin, { x: 0, y: 0 }, { x: 0, y: fin.cutSize.heightTicks }, n);
  }

  const out = panels.map((pp) => {
    const added = features.get(pp.id);
    if (!added) return pp;
    for (const d of applyFeatures(pp.shape, added, new Map()).diagnostics) {
      diagnostics.push({ ...d, target: { panelId: pp.id, ...d.target } });
    }
    return { ...pp, features: [...pp.features, ...added] };
  });
  return { panels: out, bom, ratings, fittings, diagnostics };
}
