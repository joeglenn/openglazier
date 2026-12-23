export { MAX_COORD_TICKS, type Ring, type Shape, type Vec2, type Vertex } from './types.js';
export {
  ARC_TOLERANCE_TICKS,
  arcOf,
  area2,
  cross,
  edges,
  pointInRing,
  rect,
  tessellate,
  type Arc,
} from './ring.js';
export { area, bbox, edgeLengths, perimeter, ringArea, type BBox } from './measure.js';
export { normalise } from './normalise.js';
export { difference, intersect, offset, union } from './clip.js';
export type { Diagnostic } from './diagnostic.js';
export {
  EDGEWORK_KINDS,
  applyFeatures,
  placeCutout,
  type CutoutDef,
  type EdgeworkKind,
  type Feature,
} from './features.js';
