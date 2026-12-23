import {
  ClipType,
  EndType,
  FillRule,
  JoinType,
  PolyTree64,
  booleanOpWithPolyTree,
  inflatePaths,
  type Path64,
  type Paths64,
  type PolyPath64,
} from 'clipper2-ts';
import { normalise } from './normalise.js';
import { tessellate } from './ring.js';
import type { Ring, Shape } from './types.js';

// clipper2-ts keeps coordinates as JS numbers (BigInt only in intermediates) and throws past 2^53;
// ticks within MAX_COORD_TICKS are far inside that, so every vertex it returns is an exact integer.

function toPaths(shapes: readonly Shape[]): Paths64 {
  return shapes.flatMap((s) => [s.outer, ...s.holes].map((r) => tessellate(r)));
}

function toRing(p: Path64): Ring {
  return { vertices: p.map(({ x, y }) => ({ x, y, bulge: 0 })) };
}

/** Outer → its holes → islands inside those holes (which become shapes of their own). */
function fromTree(tree: PolyPath64): Shape[] {
  const shapes: Shape[] = [];
  for (let i = 0; i < tree.count; i++) {
    const outer = tree.child(i);
    const holes: Ring[] = [];
    for (let j = 0; j < outer.count; j++) {
      const hole = outer.child(j);
      holes.push(toRing(hole.polygon ?? []));
      shapes.push(...fromTree(hole));
    }
    shapes.unshift(normalise({ outer: toRing(outer.polygon ?? []), holes }));
  }
  return shapes;
}

function run(op: ClipType, a: Paths64, b: Paths64): Shape[] {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(op, a, b, tree, FillRule.NonZero);
  return fromTree(tree);
}

export function union(a: readonly Shape[], b: readonly Shape[]): Shape[] {
  return run(ClipType.Union, toPaths(a), toPaths(b));
}

export function difference(a: readonly Shape[], b: readonly Shape[]): Shape[] {
  return run(ClipType.Difference, toPaths(a), toPaths(b));
}

export function intersect(a: readonly Shape[], b: readonly Shape[]): Shape[] {
  return run(ClipType.Intersection, toPaths(a), toPaths(b));
}

/** Grows (> 0) or shrinks (< 0) the shape by `deltaTicks`, with mitred corners. */
export function offset(s: Shape, deltaTicks: number): Shape[] {
  return run(
    ClipType.Union,
    inflatePaths(toPaths([s]), deltaTicks, JoinType.Miter, EndType.Polygon),
    [],
  );
}
