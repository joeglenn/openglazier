/** A point in integer ticks; y points up, so a positive signed area means counter-clockwise. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** `bulge` = tan(θ/4) of the arc to the next vertex (DXF convention): 0 straight, > 0 counter-clockwise. */
export interface Vertex extends Vec2 {
  readonly bulge: number;
}

/** Outer rings run CCW, holes CW (see `normalise`). */
export interface Ring {
  readonly vertices: readonly Vertex[];
}

export interface Shape {
  readonly outer: Ring;
  readonly holes: readonly Ring[];
}

/**
 * Largest coordinate magnitude the geometry is exact for: 100 ft. Cross products then stay below
 * 2 × (9 753 600)² ≈ 1.9e14, far under 2^53 ≈ 9.0e15, and clipper2-ts (Number, not BigInt, coordinates)
 * stays exact too. Module input schemas must cap sizes at this.
 */
export const MAX_COORD_TICKS = 100 * 12 * 8128;
