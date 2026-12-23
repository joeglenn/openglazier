import type { Panel } from '@openglazier/core/design-engine';
import { applyFeatures, normalise, type Ring } from '@openglazier/core/geometry';

/**
 * The finished outline: the designed shape with notches and corner clips cut in (holes and
 * cutouts are drawn as their own entities). shortcut: clipping tessellates arcs, so a panel with a
 * notch or clip loses its true arcs; keep arcs through clipping if CAM needs them.
 */
export function cutOutline(p: Panel): Ring {
  const edgeCuts = p.features.filter((f) => f.kind === 'notch' || f.kind === 'corner-clip');
  return normalise(applyFeatures(p.shape, edgeCuts, new Map()).shape).outer;
}
