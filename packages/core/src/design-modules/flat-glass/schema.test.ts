import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, RuleSet } from '../../design-engine/rules.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';
import { IN, m, rect } from './fixtures.test-support.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { FlatGlassInput, RingInput } from './schema.js';

const piece = (shape: unknown, extra: Record<string, unknown> = {}) => ({
  mode: 'pieces',
  pieces: [{ id: 'p1', shape, glass: { type: 'clear', thicknessTicks: IN / 4 }, ...extra }],
});

describe('flat-glass schema', () => {
  it('RingInput rejects 2 straight vertices, a float coordinate and |x| > MAX_COORD_TICKS', () => {
    const v = (x: number, y: number, bulge = 0) => ({ x, y, bulge });
    expect(RingInput.safeParse({ vertices: [v(0, 0), v(10, 0)] }).success).toBe(false);
    expect(RingInput.safeParse({ vertices: [v(0, 0), v(10.5, 0), v(0, 10)] }).success).toBe(false);
    expect(
      RingInput.safeParse({ vertices: [v(0, 0), v(MAX_COORD_TICKS + 1, 0), v(0, 10)] }).success,
    ).toBe(false);
    expect(RingInput.safeParse({ vertices: [v(0, 0, 1), v(10, 0, 1)] }).success).toBe(true);
    expect(RingInput.safeParse({ vertices: [v(0, 0), v(10, 0), v(0, 10)] }).success).toBe(true);
  });

  it('FlatGlassInput rejects a radius-corners radius over half the short side', () => {
    const rc = (radiusTicks: number) =>
      FlatGlassInput.safeParse(
        piece({ kind: 'radius-corners', width: m(30 * IN), height: m(20 * IN), radiusTicks }),
      ).success;
    expect(rc(10 * IN)).toBe(true);
    expect(rc(10 * IN + 1)).toBe(false);
  });

  it('defaults: qty 1, sizeFrom glass, flat-polish, no features or cut-outs', () => {
    const r = FlatGlassInput.parse(piece(rect(24, 36)));
    expect(r.mode === 'pieces' && r.pieces[0]).toMatchObject({
      qty: 1,
      sizeFrom: 'glass',
      edgework: 'flat-polish',
      features: [],
      cutouts: [],
    });
  });

  it('rejects duplicate piece ids, an arch rise over half the width, opening sizes on a custom shape and a bad DXF key', () => {
    const p = piece(rect(24, 36)).pieces[0];
    expect(FlatGlassInput.safeParse({ mode: 'pieces', pieces: [p, p] }).success).toBe(false);
    const arch = (riseIn: number) =>
      FlatGlassInput.safeParse(
        piece({ kind: 'arch-top', width: m(36 * IN), height: m(60 * IN), rise: m(riseIn * IN) }),
      ).success;
    expect(arch(18)).toBe(true);
    expect(arch(18.5)).toBe(false);
    const tri = {
      vertices: [
        { x: 0, y: 0, bulge: 0 },
        { x: 10, y: 0, bulge: 0 },
        { x: 0, y: 10, bulge: 0 },
      ],
    };
    expect(FlatGlassInput.safeParse(piece({ kind: 'custom', outer: tri })).success).toBe(true);
    expect(
      FlatGlassInput.safeParse(piece({ kind: 'custom', outer: tri }, { sizeFrom: 'opening' }))
        .success,
    ).toBe(false);
    const src = (fileKey: string) =>
      FlatGlassInput.safeParse({
        ...piece(rect(1, 1)),
        source: { kind: 'dxf', fileKey, fileName: 'a.dxf' },
      }).success;
    expect(src('a'.repeat(64))).toBe(true);
    expect(src('A'.repeat(64))).toBe(false);
  });

  it('wall mode: panels as a count or as widths, at most 20', () => {
    const w = (panels: unknown) =>
      FlatGlassInput.safeParse({
        mode: 'wall',
        glass: { type: 'mirror', thicknessTicks: IN / 4 },
        wall: { width: m(96 * IN), height: m(48 * IN), panels, fixing: 'clips' },
      }).success;
    expect(w(3)).toBe(true);
    expect(w([m(IN), m(IN)])).toBe(true);
    expect(w(21)).toBe(false);
    expect(w([])).toBe(false);
  });

  it('FLAT_DEFAULT_RULES parses as a RuleSet and keeps the engine validation thresholds', () => {
    expect(RuleSet.parse(FLAT_DEFAULT_RULES).validation).toEqual(DEFAULT_RULES.validation);
    expect(Object.keys(FLAT_DEFAULT_RULES.params).every((k) => k.startsWith('flat.'))).toBe(true);
  });
});
