/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toPaths } from './entities.js';
import { readGroups } from './groups.js';

/** SYNTHETIC fixtures written by ezdxf (scripts/dxf/make-fixtures.py); TODO(real-data): owner exports. */
const fixture = (f: string) =>
  readFileSync(new URL(`../../../../../fixtures/dxf/${f}`, import.meta.url), 'utf8');
const read = (f: string) => {
  const file = readGroups(fixture(f));
  return { insUnits: file.insUnits, ...toPaths(file) };
};
const round = (pts: readonly { x: number; y: number; bulge: number }[] | undefined) =>
  pts?.map((p) => [p.x, p.y, p.bulge].map((v) => Number(v.toFixed(9)) + 0));

describe('ezdxf-written fixtures (paths)', () => {
  it('lwpoly-arch-in.dxf: inches, an arch-top outline, a hole and a cut-out on their layers', () => {
    const r = read('lwpoly-arch-in.dxf');
    expect(r.insUnits).toBe(1);
    expect(r.diagnostics).toEqual([]);
    expect(r.paths.map((p) => [p.layer, p.closed])).toEqual([
      ['GLASS', true],
      ['HOLES', true],
      ['CUTOUTS', true],
    ]);
    expect(round(r.paths[0]?.points)).toEqual([
      [0, 0, 0],
      [36, 0, 0],
      [36, 60, 0.333333333],
      [0, 60, 0],
    ]);
    expect(r.paths[1]?.circle).toEqual({ cx: 18, cy: 6, r: 0.25 });
  });

  it('polyline-r12-mm.dxf: an R12 POLYLINE with no $INSUNITS and a tan 22.5° corner bulge', () => {
    const r = read('polyline-r12-mm.dxf');
    expect(r.insUnits).toBeUndefined();
    expect(r.paths).toHaveLength(1);
    expect(r.paths[0]?.closed).toBe(true);
    expect(round(r.paths[0]?.points)).toEqual([
      [0, 0, 0],
      [600, 0, 0],
      [600, 350, 0.414213562],
      [550, 400, 0],
      [0, 400, 0],
    ]);
  });

  it('lines-arcs-mm.dxf: mm, 8 LINEs on A, 3 LINEs and a 180° ARC (bulge 1) on B', () => {
    const r = read('lines-arcs-mm.dxf');
    expect(r.insUnits).toBe(4);
    expect(Object.fromEntries([...r.counts].map(([l, m]) => [l, Object.fromEntries(m)]))).toEqual({
      A: { LINE: 8 },
      B: { LINE: 3, ARC: 1 },
    });
    const arc = r.paths.find((p) => p.source.startsWith('ARC'));
    expect(round(arc?.points)).toEqual([
      [1000, 300, 1],
      [700, 300, 0],
    ]);
  });

  it('spline-in.dxf: the rational SPLINE flattens onto the 10" circle with a warning', () => {
    const r = read('spline-in.dxf');
    const spline = r.paths.find((p) => p.source.startsWith('SPLINE'));
    expect(round(spline?.points.slice(0, 1))).toEqual([[10, 0, 0]]);
    expect(round(spline?.points.slice(-1))).toEqual([[0, 10, 0]]);
    for (const p of spline?.points ?? []) {
      expect(Math.abs(Math.sqrt(p.x ** 2 + p.y ** 2) - 10) * 8128).toBeLessThanOrEqual(127);
    }
    expect(r.diagnostics.map((d) => d.code)).toEqual(['DXF_SPLINE_APPROXIMATED']);
  });

  it('insert-mirror-in.dxf: the rotated, mirrored INSERT puts its hole at (28,−2), 2" from its edges', () => {
    const r = read('insert-mirror-in.dxf');
    expect(r.paths.map((p) => p.layer)).toEqual(['GLASS', 'GLASS', 'GLASS', 'GLASS']);
    expect(r.paths[1]?.circle).toEqual({ cx: 2, cy: 2, r: 0.25 });
    const hole = r.paths[3]?.circle;
    expect([hole?.cx, hole?.cy].map((v) => Number(v?.toFixed(9)) + 0)).toEqual([28, -2]);
    expect(round(r.paths[2]?.points)).toEqual([
      [30, 0, 0],
      [30, -10, 0],
      [10, -10, 0],
      [10, 0, 0],
    ]);
  });

  it('reverse-extrusion-mm.dxf: normal (0,0,−1) mirrors x, so the hole lands at (−100, 50), inside the outline', () => {
    const r = read('reverse-extrusion-mm.dxf');
    expect(round(r.paths[0]?.points)?.map(([x, y]) => [x, y])).toEqual([
      [0, 0],
      [-600, 0],
      [-600, 400],
      [0, 400],
    ]);
    expect(r.paths[1]?.circle).toEqual({ cx: -100, cy: 50, r: 6 });
  });

  it('open-corner-in.dxf: four open per-edge polylines whose (10,10) corner does not meet', () => {
    const r = read('open-corner-in.dxf');
    expect(r.paths.every((p) => !p.closed && p.points.length === 2)).toBe(true);
    expect(round(r.paths[1]?.points.slice(-1))).toEqual([[10, 9.875, 0]]);
    expect(round(r.paths[2]?.points.slice(0, 1))).toEqual([[9.625, 10, 0]]);
  });

  it('vertical-plane-in.dxf → DXF_NOT_FLAT and no path; corrupt-truncated.dxf → DXF_CORRUPT', () => {
    const r = read('vertical-plane-in.dxf');
    expect(r.paths).toEqual([]);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['DXF_NOT_FLAT']);
    expect(() => read('corrupt-truncated.dxf')).toThrow(
      expect.objectContaining({ code: 'DXF_CORRUPT' }),
    );
  });
});
