import type { Diagnostic } from '../../design-engine/diagnostics.js';
import type { RuleSet } from '../../design-engine/rules.js';
import { difference, intersect, offset } from '../../geometry/clip.js';
import { area } from '../../geometry/measure.js';
import { normalise } from '../../geometry/normalise.js';
import { pointInRing } from '../../geometry/ring.js';
import type { Ring, Shape, Vec2 } from '../../geometry/types.js';
import { paramTicks } from '../shower/rules.js';
import type { CutoutInput } from './schema.js';
import { roundedRect } from './shapes.js';

function rectRing(c: Extract<CutoutInput, { kind: 'rect' }>, defaultRadius: number): Ring {
  const [w, h] = [c.widthTicks, c.heightTicks];
  const r = Math.min(c.cornerRadiusTicks ?? defaultRadius, Math.floor(Math.min(w, h) / 2));
  return roundedRect(c.center.x - Math.floor(w / 2), c.center.y - Math.floor(h / 2), w, h, r);
}

const someArea = (shapes: readonly Shape[]) => shapes.some((s) => area(s) > 0);

/**
 * Cut-outs become rings in `shape.holes`, so every drawing shows them with no catalogue. One outside
 * the glass is skipped; one too close to the edge, or overlapping another, is kept with an error,
 * and so is a drilled hole centred inside one (validation only measures a hole to the nearest edge).
 */
export function addCutouts(
  shape: Shape,
  cutouts: readonly CutoutInput[],
  glass: { readonly thicknessTicks: number },
  rules: RuleSet,
  panelId: string,
  holes: readonly { readonly id: string; readonly center: Vec2 }[] = [],
): { readonly shape: Shape; readonly diagnostics: readonly Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  if (cutouts.length === 0) return { shape, diagnostics };
  const error = (code: string, message: string, featureIds: readonly string[]) =>
    diagnostics.push({ severity: 'error', code, message, target: { panelId, featureIds } });
  const v = rules.validation;
  const min = Math.max(v.holeEdgeMinTicks, v.holeEdgeThicknessFactor * glass.thicknessTicks);
  const outline: Shape = { outer: shape.outer, holes: [] };
  const inner = offset(outline, -min);
  const radius = cutouts.some((c) => c.kind === 'rect' && c.cornerRadiusTicks === undefined)
    ? paramTicks(rules, 'flat.cutoutCornerRadiusTicks', diagnostics)
    : 0;

  const placed: { readonly id: string; readonly ring: Ring; readonly cut: Shape[] }[] = [];
  for (const c of cutouts) {
    const ring = c.kind === 'ring' ? c.ring : rectRing(c, radius);
    const cut = [normalise({ outer: ring, holes: [] })];
    if (someArea(difference(cut, [outline]))) {
      error('CUTOUT_OUTSIDE_PANEL', `Cut-out ${c.id} is not inside the glass`, [c.id]);
      continue;
    }
    if (someArea(difference(cut, inner))) {
      error(
        'CUTOUT_TOO_CLOSE_TO_EDGE',
        `Cut-out ${c.id} must be at least ${(min / 8128).toFixed(3)}" from the glass edge`,
        [c.id],
      );
    }
    placed.push({ id: c.id, ring, cut });
  }
  placed.forEach((a, i) => {
    for (const b of placed.slice(i + 1)) {
      if (someArea(intersect(a.cut, b.cut))) {
        error('CUTOUTS_OVERLAP', `Cut-outs ${a.id} and ${b.id} overlap`, [a.id, b.id]);
      }
    }
  });
  for (const h of holes) {
    const c = placed.find((p) => pointInRing(h.center, p.ring) === 'inside');
    if (c)
      error('HOLE_IN_CUTOUT', `Hole ${h.id} is inside cut-out ${c.id}, where there is no glass`, [
        h.id,
        c.id,
      ]);
  }
  return {
    shape: normalise({ outer: shape.outer, holes: [...shape.holes, ...placed.map((p) => p.ring)] }),
    diagnostics,
  };
}
