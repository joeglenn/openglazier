import { describe, expect, it } from 'vitest';
import { IN, m, pieces, rect, withoutParam } from './fixtures.test-support.js';
import { solvePieces } from './pieces.js';
import { FLAT_DEFAULT_RULES } from './rules.js';

const solve = (...ps: Parameters<typeof pieces>) => solvePieces(pieces(...ps), FLAT_DEFAULT_RULES);
const codes = (r: { diagnostics: readonly { code: string }[] }) => r.diagnostics.map((d) => d.code);
const hole = (id: string, x: number, y: number, d: number) =>
  ({ kind: 'hole', id, center: { x, y }, diameterTicks: d }) as const;

describe('solvePieces', () => {
  it('a 24" × 36" lite → one lite panel, flat-polish on 4 edges, 20 min labour, no diagnostics', () => {
    const r = solve({ id: 'l1' });
    expect(r.panels).toEqual([
      expect.objectContaining({
        id: 'l1',
        role: 'lite',
        glass: { type: 'clear', thicknessTicks: IN / 4 },
        edgework: Array(4).fill('flat-polish'),
        features: [],
        cutSize: { widthTicks: 24 * IN, heightTicks: 36 * IN },
      }),
    ]);
    expect(r.hardware).toEqual([]);
    expect(r.labour).toEqual([{ code: 'flat.install.lite', minutes: 20 }]);
    expect(r.diagnostics).toEqual([]);
  });

  it('a drilled hole entirely inside a cut-out → HOLE_IN_CUTOUT (the drill would hit no glass)', () => {
    const cutouts = [
      {
        id: 'c1',
        kind: 'rect' as const,
        center: { x: 12 * IN, y: 18 * IN },
        widthTicks: 6 * IN,
        heightTicks: 6 * IN,
      },
    ];
    const inside = solve({ cutouts, features: [hole('h1', 12 * IN, 18 * IN, IN / 2)] });
    expect(inside.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'HOLE_IN_CUTOUT',
        target: { panelId: 'p1', featureIds: ['h1', 'c1'] },
      }),
    ]);
    expect(codes(solve({ cutouts, features: [hole('h1', 12 * IN, 6 * IN, IN / 2)] }))).toEqual([]);
  });

  it('replacement glass: opening 24" × 36" → glass 23 7/8" × 35 7/8"', () => {
    const r = solve({ shape: rect(24, 36), sizeFrom: 'opening' });
    expect(r.panels[0]?.cutSize).toEqual({ widthTicks: 194056, heightTicks: 291592 });
  });

  it("opening sizes deduct from a circle's diameter and an arch's width and side height, not its rise", () => {
    const r = solve(
      { id: 'c', shape: { kind: 'circle', diameter: m(20 * IN) }, sizeFrom: 'opening' },
      {
        id: 'a',
        shape: { kind: 'arch-top', width: m(36 * IN), height: m(60 * IN), rise: m(6 * IN) },
        sizeFrom: 'opening',
      },
      {
        id: 'r',
        shape: {
          kind: 'radius-corners',
          width: m(10 * IN),
          height: m(20 * IN),
          radiusTicks: 5 * IN,
        },
        sizeFrom: 'opening',
      },
    );
    expect(r.panels.map((p) => p.cutSize)).toEqual([
      { widthTicks: 20 * IN - 1016, heightTicks: 20 * IN - 1016 },
      { widthTicks: 36 * IN - 1016, heightTicks: 66 * IN - 1016 },
      { widthTicks: 10 * IN - 1016, heightTicks: 20 * IN - 1016 },
    ]);
    expect(codes(r)).toEqual([]);
  });

  it('qty 3 shelf → panels s1.1, s1.2, s1.3 and 60 min', () => {
    const r = solve({ id: 's1', qty: 3, shape: rect(36, 12) });
    expect(r.panels.map((p) => p.id)).toEqual(['s1.1', 's1.2', 's1.3']);
    expect(r.labour).toEqual([{ code: 'flat.install.lite', minutes: 60 }]);
  });

  it('edgework "pencil" on a circle → 2 entries; a 3-entry array on a rect → EDGEWORK_COUNT_MISMATCH', () => {
    const c = solve({ shape: { kind: 'circle', diameter: m(42 * IN) }, edgework: 'pencil' });
    expect(c.panels[0]?.edgework).toEqual(['pencil', 'pencil']);
    const bad = solve({ edgework: ['pencil', 'pencil', 'seamed'] });
    expect(codes(bad)).toEqual(['EDGEWORK_COUNT_MISMATCH']);
    expect(bad.panels).toEqual([]);
    const ok = solve({ edgework: ['pencil', 'seamed', 'pencil', 'seamed'] });
    expect(ok.panels[0]?.edgework).toEqual(['pencil', 'seamed', 'pencil', 'seamed']);
  });

  it('sneeze guard 48" × 30", 3/8": a 1/2" hole whose edge is exactly 3/4" from the edge passes; 0.611" → HOLE_TOO_CLOSE_TO_EDGE', () => {
    // min = max(2032, 2 × 3048) = 6096; centre x = 6096 + 2032 = 8128 passes, centre x = 7000 fails (7000 − 2032 = 4968 < 6096)
    const guard = (x: number) =>
      solve({
        shape: rect(48, 30),
        glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
        features: [hole('h1', x, 15 * IN, IN / 2)],
      });
    expect(codes(guard(8128))).toEqual([]);
    expect(guard(7000).diagnostics).toEqual([
      expect.objectContaining({
        code: 'HOLE_TOO_CLOSE_TO_EDGE',
        target: { panelId: 'p1', featureIds: ['h1'] },
      }),
    ]);
  });

  it('a feature outside the glass → FEATURE_OUTSIDE_PANEL on its panel', () => {
    const r = solve({ features: [hole('h1', 100 * IN, 15 * IN, IN / 2)] });
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'FEATURE_OUTSIDE_PANEL',
        target: { panelId: 'p1', featureIds: ['h1'] },
      }),
    );
  });

  it('a cut-out reaches shape.holes, and its errors target the panel', () => {
    const cut = {
      id: 'c1',
      kind: 'rect' as const,
      center: { x: 12 * IN, y: 18 * IN },
      widthTicks: 4 * IN,
      heightTicks: 2 * IN,
    };
    expect(solve({ cutouts: [cut] }).panels[0]?.shape.holes).toHaveLength(1);
    const out = solve({ cutouts: [{ ...cut, center: { x: 24 * IN, y: 18 * IN } }] });
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: 'CUTOUT_OUTSIDE_PANEL',
        target: { panelId: 'p1', featureIds: ['c1'] },
      }),
    ]);
  });

  it('an IGU grid adds one GENERIC-IGU-GRID line per panel', () => {
    const r = solve({ id: 'u', qty: 2, grid: { cols: 3, rows: 2 } });
    expect(r.hardware).toEqual([
      { sku: 'GENERIC-IGU-GRID', qty: 1, panelId: 'u.1' },
      { sku: 'GENERIC-IGU-GRID', qty: 1, panelId: 'u.2' },
    ]);
  });

  it('an approximate width warns MEASURE_APPROXIMATE with measureId "p1.width"', () => {
    const r = solve({
      shape: { kind: 'rect', width: m(24 * IN, 'approximate'), height: m(36 * IN) },
    });
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        code: 'MEASURE_APPROXIMATE',
        severity: 'warning',
        target: { measureId: 'p1.width' },
      }),
    ]);
  });

  it('a missing flat.openingClearanceTicks rule → RULE_MISSING, never a throw', () => {
    const r = solvePieces(
      pieces({ sizeFrom: 'opening' }),
      withoutParam('flat.openingClearanceTicks'),
    );
    expect(codes(r)).toEqual(['RULE_MISSING']);
  });

  it('a zero width, or an opening no wider than its clearance → PANEL_TOO_SMALL and no panel', () => {
    const zero = solve({ shape: { kind: 'rect', width: m(0), height: m(36 * IN) } });
    expect([codes(zero), zero.panels]).toEqual([['PANEL_TOO_SMALL'], []]);
    const tight = solve({ shape: { kind: 'circle', diameter: m(1016) }, sizeFrom: 'opening' });
    expect(codes(tight)).toEqual(['PANEL_TOO_SMALL']);
    const flat = solve({
      shape: {
        kind: 'custom',
        outer: { vertices: [0, 1, 2].map((i) => ({ x: i * IN, y: i * IN, bulge: 0 })) },
      },
    });
    expect(codes(flat)).toEqual(['PANEL_TOO_SMALL']);
  });

  it('a custom piece keeps its arcs; the cut size is its exact bounding box', () => {
    const r = solve({
      shape: {
        kind: 'custom',
        outer: {
          vertices: [
            { x: 0, y: 0, bulge: 0 },
            { x: 20 * IN, y: 0, bulge: 1 },
            { x: 20 * IN, y: 10 * IN, bulge: 0 },
            { x: 0, y: 10 * IN, bulge: 0 },
          ],
        },
      },
    });
    expect(r.panels[0]?.cutSize).toEqual({ widthTicks: 25 * IN, heightTicks: 10 * IN });
    expect(r.panels[0]?.edgework).toHaveLength(4);
  });
});
