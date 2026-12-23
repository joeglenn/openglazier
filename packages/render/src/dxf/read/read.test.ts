/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { bbox, ringArea } from '@openglazier/core/geometry';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { circle, dxfFile, line, lwpoly, type Pair } from './dxf-text.test-support.js';
import {
  DxfImportProfile,
  DxfReadError,
  LASER_MEASURE_PROFILE,
  OPENGLAZIER_DXF_PROFILE,
  readDxf,
} from './index.js';

const IN = 8128;
/** SYNTHETIC fixtures (fixtures/dxf/README.md); TODO(real-data): the owner's Flexijet exports. */
const fixture = (f: string) =>
  readFileSync(new URL(`../../../../../fixtures/dxf/${f}`, import.meta.url), 'utf8');
const profile = (p: Partial<DxfImportProfile> = {}) => DxfImportProfile.parse(p);
const inches = (entities: readonly Pair[], p: Partial<DxfImportProfile> = {}) =>
  readDxf(dxfFile(entities, { insUnits: 1 }), profile(p));
const codes = (r: { diagnostics: readonly { code: string }[] }) => r.diagnostics.map((d) => d.code);
const square = (layer: string, x: number, y: number, s: number) =>
  lwpoly(layer, [
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ]);

describe('readDxf', () => {
  it('lwpoly-arch-in.dxf → 1 piece with the README values', () => {
    const p = readDxf(
      fixture('lwpoly-arch-in.dxf'),
      profile({
        layers: [
          { match: 'GLASS', role: 'outline' },
          { match: 'HOLES', role: 'holes' },
          { match: 'CUTOUTS', role: 'cutouts' },
        ],
      }),
    );
    expect(p.units).toEqual({ declared: 'in', used: 'in' });
    expect(p.diagnostics).toEqual([]);
    expect(p.pieces).toHaveLength(1);
    expect(p.pieces[0]?.outer.vertices).toEqual([
      { x: 0, y: 0, bulge: 0 },
      { x: 292608, y: 0, bulge: 0 },
      { x: 292608, y: 487680, bulge: 1 / 3 },
      { x: 0, y: 487680, bulge: 0 },
    ]);
    expect(p.pieces[0]?.holes).toEqual([{ center: { x: 146304, y: 48768 }, diameterTicks: 4064 }]);
    const cut = p.pieces[0]?.cutouts[0]?.vertices ?? [];
    expect([Math.min(...cut.map((v) => v.x)), Math.min(...cut.map((v) => v.y))]).toEqual([
      113792, 162560,
    ]);
    expect([Math.max(...cut.map((v) => v.x)), Math.max(...cut.map((v) => v.y))]).toEqual([
      178816, 195072,
    ]);
    expect(p.layers).toEqual([
      { name: 'GLASS', role: 'outline', entities: { LWPOLYLINE: 1 } },
      { name: 'HOLES', role: 'holes', entities: { CIRCLE: 1 } },
      { name: 'CUTOUTS', role: 'cutouts', entities: { LWPOLYLINE: 1 } },
    ]);
  });

  it('no $INSUNITS + auto → DXF_UNITS_UNKNOWN and no pieces; units "mm" → 192000 × 128000', () => {
    const auto = readDxf(fixture('polyline-r12-mm.dxf'), profile());
    expect(auto.units).toEqual({ declared: null, used: null });
    expect(auto.pieces).toEqual([]);
    expect(codes(auto)).toEqual(['DXF_UNITS_UNKNOWN']);
    const mm = readDxf(fixture('polyline-r12-mm.dxf'), profile({ units: 'mm' }));
    expect(mm.units).toEqual({ declared: null, used: 'mm' });
    const vs = mm.pieces[0]?.outer.vertices ?? [];
    expect([Math.max(...vs.map((v) => v.x)), Math.max(...vs.map((v) => v.y))]).toEqual([
      192000, 128000,
    ]);
    expect(vs[2]?.bulge).toBeCloseTo(Math.tan(Math.PI / 8), 9);
  });

  it("lines-arcs-mm.dxf → A then B, the inner LINE rect is A's cut-out, B's top bulge ≈ 1 (1e-12)", () => {
    const p = readDxf(fixture('lines-arcs-mm.dxf'), profile());
    expect(p.diagnostics).toEqual([]);
    expect(p.pieces).toHaveLength(2);
    const [a, b] = p.pieces;
    const corners = (a?.outer.vertices ?? [])
      .map((v) => [v.x, v.y])
      .sort((u, w) => (u[0] ?? 0) - (w[0] ?? 0) || (u[1] ?? 0) - (w[1] ?? 0));
    const want = [
      [0, 0],
      [0, 128000],
      [192000, 0],
      [192000, 128000],
    ];
    corners.forEach(([x = 0, y = 0], i) => {
      expect(Math.abs(x - (want[i]?.[0] ?? 0))).toBeLessThanOrEqual(4);
      expect(Math.abs(y - (want[i]?.[1] ?? 0))).toBeLessThanOrEqual(4);
    });
    const cut = a?.cutouts[0]?.vertices ?? [];
    expect(a?.cutouts).toHaveLength(1);
    expect([Math.min(...cut.map((v) => v.x)), Math.min(...cut.map((v) => v.y))]).toEqual([
      80000, 56000,
    ]);
    expect([Math.max(...cut.map((v) => v.x)), Math.max(...cut.map((v) => v.y))]).toEqual([
      112000, 72000,
    ]);
    expect(b?.outer.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [96000, 0],
      [96000, 96000],
      [0, 96000],
    ]);
    expect(b?.outer.vertices[2]?.bulge).toBeCloseTo(1, 12);
  });

  it('open-corner-in.dxf → 2 × DXF_OPEN_LOOP, the first at 10", 9 7/8" with the nearest end 3/8" away (default); LASER_MEASURE_PROFILE closes it with DXF_CORNER_EXTENDED', () => {
    const open = readDxf(fixture('open-corner-in.dxf'), profile());
    expect(codes(open)).toEqual(['DXF_OPEN_LOOP', 'DXF_OPEN_LOOP', 'DXF_NO_OUTLINE']);
    expect(open.diagnostics[0]?.message).toContain(
      'at 10", 9 7/8"; the nearest other end is 3/8" away',
    );
    const laser = readDxf(fixture('open-corner-in.dxf'), LASER_MEASURE_PROFILE);
    expect(codes(laser)).toEqual(['DXF_CORNER_EXTENDED']);
    expect(laser.diagnostics[0]?.message).toContain(
      'Corner at 10", 10": two edges that didn\'t meet were extended by 1/8" and 3/8"',
    );
    expect(laser.pieces[0]?.outer.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [10 * IN, 0],
      [10 * IN, 10 * IN],
      [0, 10 * IN],
    ]);
  });

  it('corner extension leaves an arc end and a corner farther than extendCornersTicks open', () => {
    const r = inches(
      [
        ...line('E', 0, 0, 10, 0),
        ...line('E', 10, 0, 10, 9),
        ...line('E', 9, 10, 0, 10),
        ...line('E', 0, 10, 0, 0),
      ],
      { extendCornersTicks: IN / 2 },
    );
    expect(codes(r)).toEqual(['DXF_OPEN_LOOP', 'DXF_OPEN_LOOP', 'DXF_NO_OUTLINE']);
  });

  it('insert-mirror-in.dxf → 2 pieces; piece 2 is 20" × 10" with its hole 2" from the right and top edges', () => {
    const p = readDxf(fixture('insert-mirror-in.dxf'), profile());
    expect(p.pieces).toHaveLength(2);
    expect(p.pieces[0]?.holes).toEqual([
      { center: { x: 2 * IN, y: 2 * IN }, diameterTicks: IN / 2 },
    ]);
    const vs = p.pieces[1]?.outer.vertices ?? [];
    expect([Math.max(...vs.map((v) => v.x)), Math.max(...vs.map((v) => v.y))]).toEqual([
      20 * IN,
      10 * IN,
    ]);
    expect(p.pieces[1]?.holes).toEqual([
      { center: { x: 146304, y: 65024 }, diameterTicks: IN / 2 },
    ]);
  });

  it('reverse-extrusion-mm.dxf → the hole is 100 mm from the right edge, where Proliner measured it', () => {
    const p = readDxf(fixture('reverse-extrusion-mm.dxf'), profile());
    expect(p.pieces[0]?.holes).toEqual([
      { center: { x: 500 * 320, y: 50 * 320 }, diameterTicks: 12 * 320 },
    ]);
  });

  it('spline-in.dxf → 1 piece and DXF_SPLINE_APPROXIMATED; vertical-plane-in.dxf → DXF_NOT_FLAT', () => {
    const s = readDxf(fixture('spline-in.dxf'), profile());
    expect(s.pieces).toHaveLength(1);
    expect(codes(s)).toEqual(['DXF_SPLINE_APPROXIMATED']);
    expect(codes(readDxf(fixture('vertical-plane-in.dxf'), profile()))).toEqual([
      'DXF_NOT_FLAT',
      'DXF_NO_OUTLINE',
    ]);
    expect(() => readDxf(fixture('corrupt-truncated.dxf'), profile())).toThrow(
      expect.objectContaining({ code: 'DXF_CORRUPT' }),
    );
  });

  it('three LINEs ending at one point → DXF_BRANCHING', () => {
    const r = inches([
      ...line('A', 0, 0, 10, 0),
      ...line('A', 0, 0, 0, 10),
      ...line('A', 0, 0, 5, 5),
    ]);
    expect(codes(r)).toContain('DXF_BRANCHING');
    expect(r.diagnostics[0]?.message).toContain('3 lines meet at 0", 0"');
  });

  it('a 0.05" CIRCLE inside a piece (a measurement point as a circle) → DXF_TINY_CIRCLE_IGNORED, no hole', () => {
    const r = inches([...square('G', 0, 0, 10), ...circle('G', 5, 5, 0.025)]);
    expect(r.diagnostics).toEqual([
      expect.objectContaining({ code: 'DXF_TINY_CIRCLE_IGNORED', severity: 'info' }),
    ]);
    expect(r.pieces[0]?.holes).toEqual([]);
  });

  it('a round tabletop (a CIRCLE alone) is a piece', () => {
    const r = inches(circle('G', 30, 30, 15));
    expect(r.pieces[0]?.outer.vertices).toEqual([
      { x: 30 * IN, y: 15 * IN, bulge: 1 },
      { x: 0, y: 15 * IN, bulge: 1 },
    ]);
  });

  it('a figure-8 outline → DXF_SELF_INTERSECTING; a donut with an island → 2 pieces + DXF_ISLAND', () => {
    const eight = inches(
      lwpoly('G', [
        [0, 0],
        [10, 10],
        [10, 0],
        [0, 10],
      ]),
    );
    expect(codes(eight)).toEqual(['DXF_SELF_INTERSECTING']);
    const donut = inches([
      ...square('G', 0, 0, 30),
      ...square('G', 10, 10, 10),
      ...square('G', 13, 13, 4),
    ]);
    expect(codes(donut)).toEqual(['DXF_ISLAND']);
    expect(donut.pieces).toHaveLength(2);
    expect(donut.pieces[0]?.cutouts).toHaveLength(1);
    expect(donut.pieces[1]?.outer.vertices[2]).toEqual({ x: 4 * IN, y: 4 * IN, bulge: 0 });
  });

  it('a hole or cut-out outside every piece is dropped with a warning; a cut-out across the edge is an error', () => {
    const r = inches(
      [
        ...square('G', 0, 0, 10),
        ...circle('H', 20, 20, 0.5),
        ...square('C', 30, 30, 2),
        ...square('C', 9, 4, 2),
      ],
      {
        layers: [
          { match: 'H', role: 'holes' },
          { match: 'C', role: 'cutouts' },
        ],
      },
    );
    expect(codes(r)).toEqual([
      'DXF_HOLE_OUTSIDE_PANEL',
      'DXF_CUTOUT_OUTSIDE_PANEL',
      'DXF_CUTOUT_CROSSES_EDGE',
    ]);
    expect(r.pieces[0]?.cutouts).toEqual([]);
  });

  it('no outline → DXF_NO_OUTLINE; 51 pieces → DXF_TOO_MANY_PIECES', () => {
    expect(codes(inches(line('G', 0, 0, 1, 0), { defaultRole: 'ignore' }))).toEqual([
      'DXF_NO_OUTLINE',
    ]);
    const many = inches(Array.from({ length: 51 }, (_, i) => square('G', 2 * i, 0, 1)).flat());
    expect(codes(many)).toEqual(['DXF_TOO_MANY_PIECES']);
    expect(many.pieces).toEqual([]);
  });

  it('ELLIPSE on an outline layer → DXF_ENTITY_UNSUPPORTED; on an ignored layer → only counted', () => {
    const ellipse = (layer: string): Pair[] => [
      [0, 'ELLIPSE'],
      [8, layer],
    ];
    const r = inches(
      [
        ...square('G', 0, 0, 1),
        ...ellipse('G'),
        ...ellipse('DIMS'),
        ...line('DIMS', 0, 0, 1, 0),
        [31, 5],
      ],
      {
        layers: [{ match: 'DIM*', role: 'ignore' }],
      },
    );
    expect(codes(r)).toEqual(['DXF_ENTITY_UNSUPPORTED']);
    expect(r.layers.find((l) => l.name === 'DIMS')).toEqual({
      name: 'DIMS',
      role: 'ignore',
      entities: { ELLIPSE: 1, LINE: 1 },
    });
  });

  it('layer roles: "hole*" matches "HOLES-2"; the first match wins; the layer table lists counts per type', () => {
    const r = inches(
      [
        ...square('Glass 1', 0, 0, 10),
        ...circle('HOLES-2', 5, 5, 0.25),
        ...circle('holes-2', 6, 6, 0.25),
      ],
      {
        layers: [
          { match: 'hole*', role: 'holes' },
          { match: 'HOLES-2', role: 'ignore' },
          { match: 'glass ?', role: 'ignore' },
        ],
      },
    );
    expect(r.layers).toEqual([
      { name: 'Glass 1', role: 'outline', entities: { LWPOLYLINE: 1 } },
      { name: 'HOLES-2', role: 'holes', entities: { CIRCLE: 1 } },
      { name: 'holes-2', role: 'holes', entities: { CIRCLE: 1 } },
    ]);
    expect(r.pieces[0]?.holes).toHaveLength(2);
  });

  it('ends join only within one role: a hole-layer line never closes an outline', () => {
    const r = inches(
      [...line('G', 0, 0, 10, 0), ...line('G', 10, 0, 0, 10), ...line('H', 0, 10, 0, 0)],
      {
        layers: [{ match: 'H', role: 'holes' }],
      },
    );
    expect(r.pieces).toEqual([]);
    expect(codes(r)).toContain('DXF_OPEN_LOOP');
  });

  it('a polyline drawn closed but not flagged closed, and an open chain walked from its middle', () => {
    const r = inches([
      [0, 'LWPOLYLINE'],
      [8, 'G'],
      [70, 0],
      [10, 0],
      [20, 0],
      [10, 4],
      [20, 0],
      [10, 4],
      [20, 4],
      [10, 0],
      [20, 4],
      [10, 0],
      [20, 0],
      ...line('G', 20, 0, 30, 0),
      ...line('G', 30, 4, 20, 0),
      ...line('G', 30, 0, 30, 4),
    ]);
    expect(r.diagnostics).toEqual([]);
    expect(r.pieces).toHaveLength(2);
  });

  it("OPENGLAZIER_DXF_PROFILE reads the writer's layers and ignores DIMS and TEXT", () => {
    const r = readDxf(
      dxfFile(
        [
          ...square('CUT', 0, 0, 10),
          ...circle('HOLES', 2, 2, 0.25),
          ...line('DIMS', 0, 0, 3, 0),
          [0, 'TEXT'],
          [8, 'TEXT'],
        ],
        { insUnits: 1 },
      ),
      OPENGLAZIER_DXF_PROFILE,
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.pieces[0]?.holes).toHaveLength(1);
  });

  it('a path entered at its end is walked backwards with its arc intact (a semicircle top)', () => {
    const r = inches([
      ...line('G', 10, 0, 0, 0),
      [0, 'ARC'],
      [8, 'G'],
      [10, 5],
      [20, 0],
      [40, 5],
      [50, 0],
      [51, 180],
    ]);
    expect(r.diagnostics).toEqual([]);
    const shape = { outer: r.pieces[0]?.outer ?? { vertices: [] }, holes: [] };
    expect(ringArea(shape.outer) / IN ** 2).toBeCloseTo((Math.PI * 25) / 2, 6);
    expect(bbox(shape)).toEqual({ minX: 0, minY: 0, maxX: 10 * IN, maxY: 5 * IN });
  });

  it('caps: coordinates past 100 ft, a piece over 100 ft across, 101 open ends, 501 outlines', () => {
    expect(codes(inches(line('G', 0, 0, 2000 * 12, 0)))).toEqual([
      'DXF_TOO_LARGE',
      'DXF_NO_OUTLINE',
    ]);
    expect(codes(inches(square('G', -50 * 12, -50 * 12, 110 * 12)))).toEqual([
      'DXF_TOO_LARGE',
      'DXF_NO_OUTLINE',
    ]);
    expect(
      codes(
        inches(
          lwpoly('G', [
            [0, 0],
            [1, 0, 1e300],
            [1, 1],
          ]),
        ),
      ),
    ).toEqual(['DXF_TOO_LARGE', 'DXF_NO_OUTLINE']);
    const ends = inches(
      Array.from({ length: 101 }, (_, i) => line('G', 2 * i, 0, 2 * i, 1)).flat(),
    );
    expect(codes(ends)).toEqual(['DXF_OPEN_LOOP', 'DXF_NO_OUTLINE']);
    expect(ends.diagnostics[0]?.message).toBe(
      '202 line ends join nothing; the first is at 0", 0".',
    );
    const outlines = inches(Array.from({ length: 501 }, (_, i) => square('G', 2 * i, 0, 1)).flat());
    expect(codes(outlines)).toEqual(['DXF_TOO_MANY_PIECES']);
  });

  it('fuzz: mutated fixtures either read or throw DxfReadError, nothing else', async () => {
    const files = ['lwpoly-arch-in.dxf', 'open-corner-in.dxf', 'lines-arcs-mm.dxf'].map(fixture);
    await fc.assert(
      fc.property(
        fc.constantFrom(...files),
        fc.nat(),
        fc.nat(60),
        fc.oneof(fc.string(), fc.constantFrom('\n42\n1e300\n', '\n10\n-1e9\n', '\n0\nLINE\n')),
        (text, at, cut, junk) => {
          const from = text.indexOf('\nENTITIES');
          const i = from + (at % (text.length - from)); // mutate the entities, not the boilerplate
          try {
            readDxf(text.slice(0, i) + junk + text.slice(i + cut), LASER_MEASURE_PROFILE);
          } catch (e) {
            expect(e).toBeInstanceOf(DxfReadError);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('DxfImportProfile rejects joinToleranceTicks 2033 and an unknown role', () => {
    expect(DxfImportProfile.safeParse({ joinToleranceTicks: 2033 }).success).toBe(false);
    expect(DxfImportProfile.safeParse({ layers: [{ match: 'A', role: 'glass' }] }).success).toBe(
      false,
    );
    expect(DxfImportProfile.safeParse({}).success).toBe(true);
  });
});
