import { describe, expect, it } from 'vitest';
import { circle, dxfFile, line, lwpoly, type Pair } from './dxf-text.test-support.js';
import { toPaths } from './entities.js';
import { readGroups } from './groups.js';

const read = (entities: readonly Pair[], blocks?: Record<string, readonly Pair[]>) =>
  toPaths(readGroups(dxfFile(entities, blocks ? { blocks } : {})));
const MIRROR: Pair[] = [
  [210, 0],
  [220, 0],
  [230, -1],
];
const xy = (pts: readonly { x: number; y: number }[] | undefined) =>
  pts?.map((p) => [Number(p.x.toFixed(9)) + 0, Number(p.y.toFixed(9)) + 0]);

describe('toPaths', () => {
  it('LINE → an open 2-point path with its layer and source line', () => {
    const { paths, counts } = read(line('A', 1, 2, 3, 4));
    expect(paths).toEqual([
      {
        layer: 'A',
        source: 'LINE line 11',
        closed: false,
        points: [
          { x: 1, y: 2, bulge: 0 },
          { x: 3, y: 4, bulge: 0 },
        ],
      },
    ]);
    expect(counts.get('A')?.get('LINE')).toBe(1);
  });

  it('ARC centre (0,0) r 10, 0°→90° → (10,0)→(0,10), bulge tan(π/8)', () => {
    const [p] = read([
      [0, 'ARC'],
      [8, 'A'],
      [10, 0],
      [20, 0],
      [40, 10],
      [50, 0],
      [51, 90],
    ]).paths;
    expect(xy(p?.points)).toEqual([
      [10, 0],
      [0, 10],
    ]);
    expect(p?.points[0]?.bulge).toBeCloseTo(0.41421356, 8);
    expect(p?.closed).toBe(false);
  });

  it('ARC 270°→90° sweeps 180° through 0° (bulge 1)', () => {
    const [p] = read([
      [0, 'ARC'],
      [8, 'A'],
      [10, 0],
      [20, 0],
      [40, 1],
      [50, 270],
      [51, 90],
    ]).paths;
    expect(p?.points[0]?.bulge).toBeCloseTo(1, 12);
  });

  it('CIRCLE with normal (0,0,−1) at (5,3) → WCS centre (−5,3) (Proliner reverse extrusion)', () => {
    const [p] = read(circle('H', 5, 3, 0.25, MIRROR)).paths;
    expect(p?.circle).toEqual({ cx: -5, cy: 3, r: 0.25 });
    expect(p?.closed).toBe(true);
    expect(xy(p?.points)).toEqual([
      [-5.25, 3],
      [-4.75, 3],
    ]);
  });

  it('LWPOLYLINE with normal (0,0,−1), bulge 0.5 → x negated, bulge −0.5', () => {
    const [p] = read(
      lwpoly(
        'A',
        [
          [1, 0, 0.5],
          [3, 0],
          [3, 2],
        ],
        MIRROR,
      ),
    ).paths;
    expect(p?.points).toEqual([
      { x: -1, y: 0, bulge: -0.5 },
      { x: -3, y: 0, bulge: 0 },
      { x: -3, y: 2, bulge: 0 },
    ]);
  });

  it('INSERT of block PANE (10×20 rect + circle (2,2)) at (30,0), 90°, xscale −1 → (30,0) (30,−10) (10,−10) (10,0); circle (28,−2)', () => {
    const pane = [
      ...lwpoly('0', [
        [0, 0, 0.25],
        [10, 0],
        [10, 20],
        [0, 20],
      ]),
      ...circle('0', 2, 2, 0.25),
    ];
    const insert: Pair[] = [
      [0, 'INSERT'],
      [8, 'GLASS'],
      [2, 'PANE'],
      [10, 30],
      [20, 0],
      [41, -1],
      [50, 90],
    ];
    const { paths, counts } = read(insert, { PANE: pane });
    // p → (30 − y, −x); the bulge sign flips (det < 0)
    expect(xy(paths[0]?.points)).toEqual([
      [30, 0],
      [30, -10],
      [10, -10],
      [10, 0],
    ]);
    expect(paths[0]?.points[0]?.bulge).toBe(-0.25);
    expect(paths[1]?.circle?.cx).toBeCloseTo(28, 12);
    expect(paths[1]?.circle?.cy).toBeCloseTo(-2, 12);
    expect(paths.map((p) => p.layer)).toEqual(['GLASS', 'GLASS']); // layer 0 takes the INSERT's layer
    expect([...(counts.get('GLASS') ?? [])]).toEqual([
      ['LWPOLYLINE', 1],
      ['CIRCLE', 1],
    ]);
  });

  it('INSERT applies the block base point and its own scale to circle radii', () => {
    const blocks = { B: circle('K', 3, 4, 1) };
    const text = dxfFile(
      [
        [0, 'INSERT'],
        [8, 'L'],
        [2, 'B'],
        [10, 100],
        [20, 0],
        [41, 2],
        [42, 2],
      ],
      { blocks },
    ).replace('10\n0\n20\n0\n', '10\n1\n20\n1\n');
    expect(toPaths(readGroups(text)).paths[0]?.circle).toEqual({ cx: 104, cy: 6, r: 2 });
  });

  it('INSERT xscale 2, yscale 1 of a circle → DXF_NONUNIFORM_SCALE; its lines still read', () => {
    const { paths, diagnostics } = read(
      [
        [0, 'INSERT'],
        [8, 'L'],
        [2, 'B'],
        [41, 2],
      ],
      {
        B: [...circle('0', 0, 0, 1), ...line('0', 0, 0, 1, 0)],
      },
    );
    expect(diagnostics.map((d) => [d.code, d.severity])).toEqual([
      ['DXF_NONUNIFORM_SCALE', 'error'],
    ]);
    expect(xy(paths[0]?.points)).toEqual([
      [0, 0],
      [2, 0],
    ]);
  });

  const polyline3d = (zs: readonly number[]): Pair[] => [
    [0, 'POLYLINE'],
    [8, 'A'],
    [66, 1],
    [70, 9],
    ...zs.flatMap((z, i): Pair[] => [
      [0, 'VERTEX'],
      [8, 'A'],
      [10, i],
      [20, i * i],
      [30, z],
      [70, 32],
    ]),
    [0, 'SEQEND'],
  ];

  it('POLYLINE 3D with z 0, 0, 5 → DXF_NOT_FLAT naming the FlexiCAD export options; all z = 12 → read', () => {
    const bad = read(polyline3d([0, 0, 5]));
    expect(bad.paths).toEqual([]);
    expect(bad.diagnostics[0]?.code).toBe('DXF_NOT_FLAT');
    expect(bad.diagnostics[0]?.message).toContain('"Turn all elements to horizontal"');
    expect(bad.diagnostics[0]?.message).toContain('"Project elements to Z=0"');
    const ok = read(polyline3d([12, 12, 12]));
    expect(ok.diagnostics).toEqual([]);
    expect(ok.paths[0]?.closed).toBe(true);
    expect(xy(ok.paths[0]?.points)).toEqual([
      [0, 0],
      [1, 1],
      [2, 4],
    ]);
  });

  it('POLYLINE 3D with laser noise in z (±0.001") is flat enough', () => {
    expect(read(polyline3d([12, 12.001, 11.999])).diagnostics).toEqual([]);
  });

  it('POLYLINE 2D: OCS mirror, bulges, and spline frame control points (VERTEX 70 bit 16) skipped', () => {
    const { paths, counts } = read([
      [0, 'POLYLINE'],
      [8, 'A'],
      [70, 1],
      ...MIRROR,
      [0, 'VERTEX'],
      [10, 1],
      [20, 0],
      [42, 0.5],
      [0, 'VERTEX'],
      [10, 9],
      [20, 9],
      [70, 16],
      [0, 'VERTEX'],
      [10, 2],
      [20, 3],
      [0, 'SEQEND'],
      ...line('A', 0, 0, 1, 0),
    ]);
    expect(paths[0]?.points).toEqual([
      { x: -1, y: 0, bulge: -0.5 },
      { x: -2, y: 3, bulge: 0 },
    ]);
    expect(paths).toHaveLength(2);
    expect([...(counts.get('A') ?? [])]).toEqual([
      ['POLYLINE', 1],
      ['LINE', 1],
    ]);
  });

  it('LWPOLYLINE with normal (1,0,0) (a vertical plane) → DXF_NOT_FLAT; a tilted LINE too', () => {
    const { paths, diagnostics } = read([
      ...lwpoly(
        'W',
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        [
          [210, 1],
          [220, 0],
          [230, 0],
        ],
      ),
      ...line('W', 0, 0, 1, 0),
      [31, 2],
    ]);
    expect(paths).toEqual([]);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'DXF_NOT_FLAT', severity: 'error', layer: 'W' }),
    ]);
  });

  it('counts and skips annotation, warns once per layer for unsupported types, skips paper space', () => {
    const { paths, diagnostics, counts } = read([
      [0, 'TEXT'],
      [8, 'T'],
      [1, 'hello'],
      [0, 'DIMENSION'],
      [8, 'T'],
      [0, 'ELLIPSE'],
      [8, 'G'],
      [0, 'ELLIPSE'],
      [8, 'G'],
      ...line('G', 0, 0, 1, 0),
      [67, 1],
    ]);
    expect(paths).toEqual([]);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'DXF_ENTITY_UNSUPPORTED', severity: 'warning', layer: 'G' }),
    ]);
    expect(Object.fromEntries([...counts].map(([l, m]) => [l, Object.fromEntries(m)]))).toEqual({
      T: { TEXT: 1, DIMENSION: 1 },
      G: { ELLIPSE: 2 },
    });
  });

  it('a missing block, an array INSERT, a mesh and zero radius are warnings, not failures', () => {
    const { paths, diagnostics } = read(
      [
        [0, 'INSERT'],
        [8, 'L'],
        [2, 'NOPE'],
        [0, 'INSERT'],
        [8, 'L'],
        [2, 'B'],
        [70, 3],
        [0, 'POLYLINE'],
        [8, 'M'],
        [70, 16],
        [0, 'SEQEND'],
        ...circle('C', 0, 0, 0),
        [0, 'ARC'],
        [8, 'C'],
        [40, 1],
        [50, 10],
        [51, 10],
      ],
      { B: line('0', 0, 0, 1, 0) },
    );
    expect(paths).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toEqual([
      'DXF_BLOCK_MISSING',
      'DXF_ENTITY_UNSUPPORTED',
      'DXF_ENTITY_UNSUPPORTED',
      'DXF_DEGENERATE_ENTITY',
    ]);
  });
});
