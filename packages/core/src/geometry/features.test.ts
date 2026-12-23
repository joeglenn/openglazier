import { describe, expect, it } from 'vitest';
import { applyFeatures, type CutoutDef, type Feature } from './features.js';
import { area, bbox } from './measure.js';
import { rect } from './ring.js';

const IN = 8128;
const panel = rect(20 * IN, 30 * IN);
const PANEL_AREA = 20 * IN * 30 * IN;
const none = new Map<string, CutoutDef>();

const hole = (id: string, x: number, y: number, d = IN): Feature => ({
  kind: 'hole',
  id,
  center: { x, y },
  diameterTicks: d,
});

describe('applyFeatures', () => {
  it('no features → the base shape, untouched', () => {
    expect(applyFeatures(panel, [], none)).toEqual({ shape: panel, diagnostics: [] });
  });

  it('a hole outside the panel → FEATURE_OUTSIDE_PANEL error targeting that feature, shape unchanged', () => {
    const r = applyFeatures(panel, [hole('h1', 40 * IN, 5 * IN, IN / 2)], none);
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'FEATURE_OUTSIDE_PANEL',
        target: { featureIds: ['h1'] },
      }),
    ]);
    expect(area(r.shape)).toBe(PANEL_AREA);
  });

  it('a hole straddling the edge is outside too', () => {
    const r = applyFeatures(panel, [hole('h1', 0, 5 * IN)], none);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['FEATURE_OUTSIDE_PANEL']);
  });

  it('a hole inside the panel is cut out as a hole', () => {
    const r = applyFeatures(panel, [hole('h1', 10 * IN, 10 * IN, 2 * IN)], none);
    expect(r.diagnostics).toEqual([]);
    expect(r.shape.holes).toHaveLength(1);
    // Clipping works on chords within 1/64" of the arc, so the cut is a little under πr².
    const cut = PANEL_AREA - area(r.shape);
    expect(cut).toBeLessThanOrEqual(Math.PI * IN * IN);
    expect(cut).toBeGreaterThan(Math.PI * IN * IN - 127 * 2 * Math.PI * IN);
  });

  it('two overlapping holes → FEATURES_OVERLAP naming both', () => {
    const r = applyFeatures(
      panel,
      [hole('h1', 5 * IN, 5 * IN), hole('h2', 5 * IN + IN / 2, 5 * IN)],
      none,
    );
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'FEATURES_OVERLAP',
        target: { featureIds: ['h1', 'h2'] },
      }),
    ]);
  });

  it('a corner clip of 1" legs removes 0.5 in²', () => {
    const r = applyFeatures(
      panel,
      [{ kind: 'corner-clip', id: 'c1', corner: 0, legTicks: IN }],
      none,
    );
    expect([area(r.shape), r.diagnostics]).toEqual([PANEL_AREA - (IN * IN) / 2, []]);
  });

  it('a corner clip longer than the edge → FEATURE_OUTSIDE_PANEL', () => {
    const r = applyFeatures(
      panel,
      [{ kind: 'corner-clip', id: 'c1', corner: 2, legTicks: 21 * IN }],
      none,
    );
    expect(r.diagnostics.map((d) => d.code)).toEqual(['FEATURE_OUTSIDE_PANEL']);
    expect(area(r.shape)).toBe(PANEL_AREA);
  });

  it('a square notch on the bottom edge removes width × depth', () => {
    const notch: Feature = {
      kind: 'notch',
      id: 'n1',
      edge: 0,
      offsetTicks: 2 * IN,
      widthTicks: 3 * IN,
      depthTicks: IN,
      radiusTicks: 0,
    };
    const r = applyFeatures(panel, [notch], none);
    expect([area(r.shape), r.diagnostics]).toEqual([PANEL_AREA - 3 * IN * IN, []]);
    expect(bbox(r.shape)).toEqual(bbox(panel));
  });

  it('a filleted notch on the right edge removes width × depth − (4 − π)r²/2', () => {
    const r16 = (3 * IN) / 16;
    const notch: Feature = {
      kind: 'notch',
      id: 'n1',
      edge: 1,
      offsetTicks: 10 * IN,
      widthTicks: 2 * IN,
      depthTicks: IN,
      radiusTicks: r16,
    };
    const r = applyFeatures(panel, [notch], none);
    expect(r.diagnostics).toEqual([]);
    const removed = PANEL_AREA - area(r.shape);
    const exact = 2 * IN * IN - ((4 - Math.PI) * r16 * r16) / 2;
    expect(removed).toBeLessThanOrEqual(exact);
    expect(removed).toBeGreaterThan(exact - 127 * Math.PI * r16);
  });

  it('a notch past the end of its edge → FEATURE_OUTSIDE_PANEL', () => {
    const notch: Feature = {
      kind: 'notch',
      id: 'n1',
      edge: 0,
      offsetTicks: 19 * IN,
      widthTicks: 2 * IN,
      depthTicks: IN,
      radiusTicks: 0,
    };
    expect(applyFeatures(panel, [notch], none).diagnostics.map((d) => d.code)).toEqual([
      'FEATURE_OUTSIDE_PANEL',
    ]);
  });

  it('a bad edge/corner index, an arc edge or an oversized fillet → FEATURE_INVALID', () => {
    const arched = {
      ...panel,
      outer: {
        vertices: panel.outer.vertices.map((v, i) => ({ ...v, bulge: i === 2 ? 0.2 : 0 })),
      },
    };
    const notch = (id: string, edge: number, radiusTicks = 0): Feature => ({
      kind: 'notch',
      id,
      edge,
      offsetTicks: IN,
      widthTicks: IN,
      depthTicks: IN,
      radiusTicks,
    });
    const r = applyFeatures(
      arched,
      [
        notch('n-index', 9),
        notch('n-arc', 2),
        notch('n-fillet', 0, IN),
        { kind: 'corner-clip', id: 'c-index', corner: -1, legTicks: IN },
        { kind: 'corner-clip', id: 'c-arc', corner: 3, legTicks: IN },
      ],
      none,
    );
    expect(r.diagnostics.map((d) => [d.code, d.target?.featureIds])).toEqual([
      ['FEATURE_INVALID', ['n-index']],
      ['FEATURE_INVALID', ['n-arc']],
      ['FEATURE_INVALID', ['n-fillet']],
      ['FEATURE_INVALID', ['c-index']],
      ['FEATURE_INVALID', ['c-arc']],
    ]);
  });

  it('an unknown cutout def → CUTOUT_DEF_MISSING, not a throw', () => {
    const r = applyFeatures(
      panel,
      [{ kind: 'cutout', id: 'k1', defId: 'nope', at: { x: IN, y: IN }, rotation: 0 }],
      none,
    );
    expect(r.diagnostics).toEqual([
      expect.objectContaining({ code: 'CUTOUT_DEF_MISSING', target: { featureIds: ['k1'] } }),
    ]);
  });

  it('a cutout is placed at its reference point and rotated in 90° steps', () => {
    const defs = new Map<string, CutoutDef>([
      ['slot', { id: 'slot', name: 'Slot', shape: rect(4 * IN, IN) }],
    ]);
    for (const rotation of [0, 90, 180, 270] as const) {
      const r = applyFeatures(
        panel,
        [{ kind: 'cutout', id: 'k1', defId: 'slot', at: { x: 10 * IN, y: 15 * IN }, rotation }],
        defs,
      );
      expect([area(r.shape), r.diagnostics]).toEqual([PANEL_AREA - 4 * IN * IN, []]);
    }
    const out = applyFeatures(
      panel,
      [{ kind: 'cutout', id: 'k1', defId: 'slot', at: { x: 18 * IN, y: IN }, rotation: 0 }],
      defs,
    );
    expect(out.diagnostics.map((d) => d.code)).toEqual(['FEATURE_OUTSIDE_PANEL']);
  });

  it('features that cut the panel in two → FEATURES_SPLIT_PANEL, shape unchanged', () => {
    const defs = new Map<string, CutoutDef>([
      ['bar', { id: 'bar', name: 'Bar', shape: rect(20 * IN, IN) }],
    ]);
    const r = applyFeatures(
      panel,
      [{ kind: 'cutout', id: 'k1', defId: 'bar', at: { x: 0, y: 10 * IN }, rotation: 0 }],
      defs,
    );
    expect(r.diagnostics.map((d) => d.code)).toEqual(['FEATURES_SPLIT_PANEL']);
    expect(r.shape).toBe(panel);
  });

  describe('corner notches (a notch side flush with the end of its edge)', () => {
    const r16 = (3 * IN) / 16;
    const fillet = (1 - Math.PI / 4) * r16 * r16; // the glass one rounded inside corner keeps
    const cornerNotch = (id: string, offsetTicks: number, w: number, d: number): Feature => ({
      kind: 'notch',
      id,
      edge: 0,
      offsetTicks,
      widthTicks: w,
      depthTicks: d,
      radiusTicks: r16,
    });

    it('open that side: one fillet at the inside corner, no sliver left at the panel edge', () => {
      for (const offset of [0, 18 * IN]) {
        const r = applyFeatures(panel, [cornerNotch('n1', offset, 2 * IN, IN)], none);
        const removed = PANEL_AREA - area(r.shape);
        expect(r.diagnostics).toEqual([]);
        expect(removed).toBeLessThanOrEqual(2 * IN * IN - fillet);
        expect(removed).toBeGreaterThan(2 * IN * IN - fillet - 127 * Math.PI * r16);
        expect(bbox(r.shape)).toEqual(bbox(panel));
      }
    });

    it('nested notches at one corner make a stair-step, not FEATURES_OVERLAP', () => {
      const r = applyFeatures(
        panel,
        [cornerNotch('n1', 0, 2 * IN, 6 * IN), cornerNotch('n2', 0, 8 * IN, 2 * IN)],
        none,
      );
      // 2 × 6 + (8 − 2) × 2 = 24 in², less two inside fillets
      const removed = PANEL_AREA - area(r.shape);
      expect(r.diagnostics).toEqual([]);
      expect(removed).toBeLessThanOrEqual(24 * IN * IN - 2 * fillet);
      expect(removed).toBeGreaterThan(24 * IN * IN - 2 * fillet - 2 * 127 * Math.PI * r16);
    });

    it('notches at different corners that overlap still → FEATURES_OVERLAP', () => {
      const r = applyFeatures(
        panel,
        [cornerNotch('n1', 0, 12 * IN, IN), cornerNotch('n2', 8 * IN, 12 * IN, IN)],
        none,
      );
      expect(r.diagnostics.map((d) => d.code)).toEqual(['FEATURES_OVERLAP']);
    });
  });
});
