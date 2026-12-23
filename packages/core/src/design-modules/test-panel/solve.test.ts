import { describe, expect, it } from 'vitest';
import { resultHash } from '../../design-engine/hash.js';
import { DEFAULT_RULES } from '../../design-engine/rules.js';
import type { ModuleId, SolveContext } from '../../design-engine/spi.js';
import { DESIGN_MODULES, solveById } from '../registry.js';
import GOLDEN from './__golden__/20x30.json' with { type: 'json' };
import { TEMPLATE_20x30 } from './templates.js';

const IN = 8128;
const ctx: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};

describe('test-panel', () => {
  it('20"×30" → one panel, cut size 20"×30", no errors', () => {
    const r = solveById('test-panel', TEMPLATE_20x30, ctx);
    expect([
      r.panels.length,
      r.panels[0]?.cutSize,
      r.diagnostics.filter((d) => d.severity === 'error'),
    ]).toEqual([1, { widthTicks: 20 * IN, heightTicks: 30 * IN }, []]);
  });

  it('templates() lists the 20"×30" template', () => {
    expect(DESIGN_MODULES['test-panel'].templates().map((t) => t.input)).toContain(TEMPLATE_20x30);
  });

  it('an invalid input → INPUT_INVALID errors, not a throw', () => {
    const r = solveById('test-panel', { widthTicks: -1 }, ctx);
    expect(r.diagnostics[0]?.code).toBe('INPUT_INVALID');
    expect(r.diagnostics.every((d) => d.code === 'INPUT_INVALID' && d.severity === 'error')).toBe(
      true,
    );
    expect(r.diagnostics.length).toBeGreaterThan(1);
    expect(r.panels).toEqual([]);
  });

  it('rejects sizes beyond the 100 ft exactness bound and fractional ticks', () => {
    for (const widthTicks of [100 * 12 * IN + 1, 1.5, 0]) {
      expect(
        solveById('test-panel', { ...TEMPLATE_20x30, widthTicks }, ctx).diagnostics[0]?.code,
      ).toBe('INPUT_INVALID');
    }
  });

  it('a module that is not registered → MODULE_UNKNOWN', () => {
    expect(solveById('nope' as ModuleId, {}, ctx).diagnostics.map((d) => d.code)).toEqual([
      'MODULE_UNKNOWN',
    ]);
  });

  it('feature and validation diagnostics carry the panel id', () => {
    const r = solveById(
      'test-panel',
      {
        ...TEMPLATE_20x30,
        features: [
          { kind: 'hole', id: 'h1', center: { x: 40 * IN, y: IN }, diameterTicks: IN },
          { kind: 'hole', id: 'h2', center: { x: IN / 2, y: 10 * IN }, diameterTicks: IN / 2 },
        ],
      },
      ctx,
    );
    expect(r.diagnostics.map((d) => [d.code, d.target])).toEqual([
      ['FEATURE_OUTSIDE_PANEL', { panelId: 'p1', featureIds: ['h1'] }],
      ['HOLE_TOO_CLOSE_TO_EDGE', { panelId: 'p1', featureIds: ['h2'] }],
    ]);
  });

  it('determinism: solving twice gives the same resultHash', () => {
    const a = resultHash(solveById('test-panel', JSON.parse(JSON.stringify(TEMPLATE_20x30)), ctx));
    const b = resultHash(solveById('test-panel', JSON.parse(JSON.stringify(TEMPLATE_20x30)), ctx));
    expect(a).toBe(b);
    expect(
      resultHash(solveById('test-panel', { ...TEMPLATE_20x30, widthTicks: 21 * IN }, ctx)),
    ).not.toBe(a);
  });

  it('golden: resultHash of the 20"×30" template is pinned', () => {
    // Changing this hash requires bumping the module version (and the golden file with it).
    expect(resultHash(solveById('test-panel', TEMPLATE_20x30, ctx))).toBe(GOLDEN.hash);
  });

  it('module.version matches the golden file', () => {
    expect(DESIGN_MODULES['test-panel'].version).toBe(GOLDEN.version);
  });
});
