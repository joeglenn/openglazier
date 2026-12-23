import { describe, expect, it } from 'vitest';
import { dxfFile, line, type Pair } from './dxf-text.test-support.js';
import { toPaths } from './entities.js';
import { readGroups } from './groups.js';
import { flattenSpline, type SplineDef } from './spline.js';

const IN = 8128;
const quarter: SplineDef = {
  degree: 2,
  knots: [0, 0, 0, 1, 1, 1],
  control: [
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ],
  weights: [1, Math.SQRT1_2, 1],
  closed: false,
};
const splinePairs = (s: SplineDef, layer = 'S', extra: readonly Pair[] = []): Pair[] => [
  [0, 'SPLINE'],
  [8, layer],
  [70, (s.closed ? 1 : 0) | (s.weights ? 4 : 0)],
  [71, s.degree],
  ...extra,
  ...s.knots.map((k): Pair => [40, k]),
  ...(s.weights ?? []).map((w): Pair => [41, w]),
  ...s.control.flatMap((p): Pair[] => [
    [10, p.x],
    [20, p.y],
    [30, 0],
  ]),
];
const read = (entities: readonly Pair[]) => toPaths(readGroups(dxfFile(entities, { insUnits: 1 })));

/** Largest distance from the chords' midpoints to the circle of radius r about the origin. */
const worstMidSag = (pts: readonly { x: number; y: number }[], r: number) =>
  Math.max(
    ...pts.slice(1).map((b, i) => {
      const a = pts[i] ?? b;
      return r - Math.sqrt(((a.x + b.x) / 2) ** 2 + ((a.y + b.y) / 2) ** 2);
    }),
  );

describe('flattenSpline', () => {
  it('rational quadratic quarter circle r 10" (weights 1, √2/2, 1) → every point and chord within 1/64" of the circle', () => {
    const pts = flattenSpline(quarter, 127 / IN);
    if (pts === 'TOO_COMPLEX') throw new Error('unexpected');
    expect(pts[0]).toEqual({ x: 10, y: 0 });
    expect(pts.at(-1)).toEqual({ x: 0, y: 10 });
    for (const p of pts)
      expect(Math.abs(Math.sqrt(p.x ** 2 + p.y ** 2) - 10) * IN).toBeLessThanOrEqual(127);
    expect(worstMidSag(pts, 10) * IN).toBeLessThanOrEqual(127);
    expect(pts.length).toBeLessThan(40);
  });

  it('an S-curve inside one knot span is not skipped (start, mid and end are collinear)', () => {
    const s: SplineDef = {
      degree: 3,
      knots: [0, 0, 0, 0, 1, 1, 1, 1],
      control: [
        { x: 0, y: 0 },
        { x: 1, y: 3 },
        { x: 2, y: -3 },
        { x: 3, y: 0 },
      ],
      closed: false,
    };
    const pts = flattenSpline(s, 0.001);
    if (pts === 'TOO_COMPLEX') throw new Error('unexpected');
    expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThan(0.8);
  });

  it('past DXF_LIMITS.splinePoints → TOO_COMPLEX', () => {
    expect(flattenSpline(quarter, 1e-12)).toBe('TOO_COMPLEX');
  });
});

describe('SPLINE entities', () => {
  it('a SPLINE entity becomes a path with a DXF_SPLINE_APPROXIMATED warning that suggests "spline explode"', () => {
    const { paths, diagnostics } = read([...line('S', 0, 0, 10, 0), ...splinePairs(quarter)]);
    expect(paths[1]?.points[0]).toEqual({ x: 10, y: 0, bulge: 0 });
    expect(paths[1]?.points.at(-1)).toEqual({ x: 0, y: 10, bulge: 0 });
    expect(paths[1]?.closed).toBe(false);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'DXF_SPLINE_APPROXIMATED', severity: 'warning', layer: 'S' }),
    ]);
    expect(diagnostics[0]?.message).toContain('spline explode');
  });

  it('the tolerance follows the units: a mm drawing needs fewer points than the same numbers in inches', () => {
    const inch = read(splinePairs(quarter)).paths[0]?.points.length ?? 0;
    const mm =
      toPaths(readGroups(dxfFile(splinePairs(quarter), { insUnits: 4 }))).paths[0]?.points.length ??
      0;
    expect(mm).toBeLessThan(inch);
  });

  it('a closed periodic spline is a closed path without a repeated end point', () => {
    const square: SplineDef = {
      degree: 1,
      knots: [0, 0, 1, 2, 3, 4, 4],
      control: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
        { x: 0, y: 0 },
      ],
      closed: true,
    };
    const [p] = read(splinePairs(square)).paths;
    expect(p?.closed).toBe(true);
    expect(p?.points.at(-1)).not.toEqual(p?.points[0]);
  });

  it('fit points only → DXF_SPLINE_UNSUPPORTED (error) and no path', () => {
    const { paths, diagnostics } = read([
      [0, 'SPLINE'],
      [8, 'S'],
      [71, 3],
      [74, 2],
      [11, 0],
      [21, 0],
      [11, 5],
      [21, 5],
    ]);
    expect(paths).toEqual([]);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'DXF_SPLINE_UNSUPPORTED', severity: 'error', layer: 'S' }),
    ]);
  });

  it('a bad knot vector → DXF_SPLINE_UNSUPPORTED; control points off Z=0 plane → DXF_NOT_FLAT', () => {
    const badKnots = read(splinePairs({ ...quarter, knots: [0, 0, 1, 1] }));
    expect(badKnots.diagnostics.map((d) => d.code)).toEqual(['DXF_SPLINE_UNSUPPORTED']);
    const tilted = read(
      splinePairs(quarter).map(([c, v], i, all) =>
        c === 30 && i === all.length - 1 ? [30, 4] : [c, v],
      ),
    );
    expect(tilted.diagnostics.map((d) => d.code)).toEqual(['DXF_NOT_FLAT']);
  });

  it('degree 26 → DXF_SPLINE_UNSUPPORTED; 2500 knot spans → DXF_TOO_BIG before evaluating', () => {
    const n = 27;
    const control = Array.from({ length: n }, (_, i) => ({ x: i, y: i % 2 }));
    const knots = [...Array<number>(n).fill(0), ...Array<number>(n).fill(1)];
    const deg26 = read(splinePairs({ degree: 26, knots, control, closed: false }));
    expect(deg26.diagnostics.map((d) => d.code)).toEqual(['DXF_SPLINE_UNSUPPORTED']);
    const many = Array.from({ length: 2501 }, (_, i) => ({ x: i, y: i % 2 }));
    const wiggle = {
      degree: 1,
      knots: [0, ...many.map((_, i) => i), 2500],
      control: many,
      closed: false,
    };
    expect(() => read(splinePairs(wiggle))).toThrow(
      expect.objectContaining({ code: 'DXF_TOO_BIG' }),
    );
  });

  it('10 001 points needed → DXF_TOO_BIG', () => {
    // r = 1000 miles in inches: 1/64" sag needs far more than 10 000 chords.
    const huge = {
      ...quarter,
      control: quarter.control.map((p) => ({ x: p.x * 63_360_000, y: p.y * 63_360_000 })),
    };
    expect(() => read(splinePairs(huge))).toThrow(expect.objectContaining({ code: 'DXF_TOO_BIG' }));
  });
});
