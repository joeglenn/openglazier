import { ringArea } from './measure.js';
import { edges } from './ring.js';
import type { Ring, Shape } from './types.js';

/** Drops each vertex equal to its successor (a zero-length edge); the previous edge's bulge stays. */
function dedupe(r: Ring): Ring {
  return {
    vertices: edges(r.vertices)
      .filter(([a, b]) => a.x !== b.x || a.y !== b.y)
      .map(([a]) => a),
  };
}

/** Same ring traversed backwards: each edge keeps its arc, so its bulge moves and flips sign. */
function reverse(r: Ring): Ring {
  // Reversed edge b→a carries the bulge that a→b had, negated, on its new start vertex b.
  const reversed = edges(r.vertices).map(([a, b]) => ({ x: b.x, y: b.y, bulge: -a.bulge || 0 }));
  return { vertices: reversed.reverse() };
}

function orient(r: Ring, ccw: boolean): Ring {
  return ringArea(r) > 0 === ccw ? r : reverse(r);
}

/** Removes duplicate consecutive vertices, zero-area holes, and makes the outer CCW and holes CW. */
export function normalise(s: Shape): Shape {
  return {
    outer: orient(dedupe(s.outer), true),
    holes: s.holes
      .map(dedupe)
      .filter((h) => ringArea(h) !== 0)
      .map((h) => orient(h, false)),
  };
}
