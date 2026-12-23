/// <reference types="vite/client" />
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resultHash } from '../../design-engine/hash.js';
import type { SolveContext } from '../../design-engine/spi.js';
import { DESIGN_MODULES, solveById } from '../registry.js';
import GOLDEN from './__golden__/shower.json' with { type: 'json' };
import { IN, m, nonIntegers, withDoorWidth, withWidth } from './fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from './hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';
import { SHOWER_TEMPLATES } from './templates.js';

const ctx: SolveContext = {
  rules: SHOWER_DEFAULT_RULES,
  catalog: GENERIC_SHOWER_CATALOG,
  units: 'imperial',
};
const template = (id: string): ShowerInput => {
  const t = SHOWER_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};
const hashes: Record<string, string> = GOLDEN.hashes;
const errors = (input: unknown, c = ctx) =>
  solveById('shower', input, c).diagnostics.filter((d) => d.severity === 'error');

interface RealFixture {
  readonly input: ShowerInput;
  readonly expectedCutSizes: readonly {
    readonly widthTicks: number;
    readonly heightTicks: number;
  }[];
}
// TODO(real-data): the owner's past jobs land here (see __fixtures__/real/README.md).
const REAL = import.meta.glob<RealFixture>('./__fixtures__/real/*.json', {
  eager: true,
  import: 'default',
});

describe('shower module', () => {
  it.each(SHOWER_TEMPLATES.map((t) => t.id))('golden: template %s', (id) => {
    const r = solveById('shower', template(id), ctx);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.panels.length).toBeGreaterThan(0);
    // Changing a hash requires bumping the module version (and the golden file with it).
    expect(resultHash(r)).toBe(hashes[id]);
  });

  it('the golden file pins exactly the nine templates, at the module version', () => {
    expect(Object.keys(hashes).sort()).toEqual(SHOWER_TEMPLATES.map((t) => t.id).sort());
    expect(SHOWER_TEMPLATES).toHaveLength(9);
    expect(DESIGN_MODULES.shower.version).toBe(GOLDEN.version);
    expect(DESIGN_MODULES.shower.templates()).toBe(SHOWER_TEMPLATES);
  });

  it('door + panel: 24" × 71 1/2" door and 35 1/4" × 71 3/4" panel, hinges, clamps, a pull, labour', () => {
    const r = solveById('shower', template('door-panel'), ctx);
    expect(r.panels.map((p) => [p.id, p.cutSize])).toEqual([
      ['d1', { widthTicks: 24 * IN, heightTicks: 71.5 * IN }],
      ['p1', { widthTicks: 35.25 * IN, heightTicks: 71.75 * IN }],
    ]);
    expect(r.hardware).toEqual([
      { sku: 'GENERIC-HINGE', panelId: 'd1', qty: 2 },
      { sku: 'GENERIC-PULL', panelId: 'd1', qty: 1 },
      { sku: 'GENERIC-CLAMP', panelId: 'p1', qty: 4 },
    ]);
    expect(r.labour).toEqual([
      { code: 'shower.install.door', minutes: 60 },
      { code: 'shower.install.fixed', minutes: 45 },
    ]);
    expect(r.scene.panels.find((p) => p.panelId === 'd1')?.fittings).toHaveLength(3);
  });

  it('rails: a bypass track and a semi-frameless header reach the scene', () => {
    expect(solveById('shower', template('sliding-bypass'), ctx).scene.rails?.[0]?.role).toBe(
      'track',
    );
    const semi = solveById('shower', { ...template('door-panel'), system: 'semi-frameless' }, ctx);
    expect(semi.scene.rails?.map((r) => [r.role, r.to.x - r.from.x])).toEqual([
      ['header', 59.5 * IN],
    ]);
  });

  it('the knee-wall template cuts a triple notch', () => {
    const r = solveById('shower', template('knee-wall-notched'), ctx);
    expect(
      r.panels.find((p) => p.id === 'p1')?.features.filter((f) => f.kind === 'notch'),
    ).toHaveLength(3);
  });

  it('a heavy door is blocked: DOOR_TOO_HEAVY', () => {
    const heavy = {
      ...withDoorWidth(template('door-panel'), 36 * IN),
      glass: { type: 'clear', thicknessTicks: IN / 2 },
    };
    expect(errors(heavy).map((d) => d.code)).toEqual(['DOOR_TOO_HEAVY']);
  });

  it('a rule missing from several stages is reported once', () => {
    const rules = {
      ...SHOWER_DEFAULT_RULES,
      deductions: SHOWER_DEFAULT_RULES.deductions.filter((d) => d.junction !== 'wall-glass'),
    };
    const semi = { ...template('door-panel'), system: 'semi-frameless' as const };
    expect(errors(semi, { ...ctx, rules }).map((d) => d.code)).toEqual(['RULE_MISSING']);
  });

  it('an approximate measure warns once, not once per stage', () => {
    const r = solveById(
      'shower',
      {
        ...template('door-panel'),
        opening: { widthBottom: m(60 * IN, 'approximate'), finishedHeightTicks: 72 * IN },
      },
      ctx,
    );
    expect(r.diagnostics.filter((d) => d.code === 'MEASURE_APPROXIMATE')).toHaveLength(1);
  });

  it('an unknown hardware style is an error', () => {
    expect(
      errors({ ...template('door-panel'), hardwareStyleId: 'gold' }).map((d) => d.code),
    ).toEqual(['HARDWARE_STYLE_UNKNOWN']);
  });

  it('real fixtures: each within ±1/32" (254 ticks)', () => {
    for (const f of Object.values(REAL)) {
      const r = solveById('shower', f.input, ctx);
      for (const [i, s] of f.expectedCutSizes.entries()) {
        const cut = r.panels[i]?.cutSize;
        expect(Math.abs((cut?.widthTicks ?? Infinity) - s.widthTicks)).toBeLessThanOrEqual(254);
        expect(Math.abs((cut?.heightTicks ?? Infinity) - s.heightTicks)).toBeLessThanOrEqual(254);
      }
    }
  }); // zero fixtures today: passes trivially (TODO(real-data))

  it('solve never throws on fuzzed input; results stay integer outside the scene transforms', async () => {
    const variant = fc
      .record({
        id: fc.constantFrom(...SHOWER_TEMPLATES.map((t) => t.id)),
        width: fc.integer({ min: 0, max: 140 * IN }),
        door: fc.option(fc.integer({ min: 1, max: 80 * IN }), { nil: undefined }),
        finished: fc.integer({ min: 1, max: 140 * IN }),
      })
      .map(({ id, width, door, finished }) => {
        const t = withWidth(template(id), width);
        const sized = door === undefined ? t : withDoorWidth(t, door);
        return { ...sized, opening: { ...sized.opening, finishedHeightTicks: finished } };
      });
    await fc.assert(
      fc.property(fc.oneof(variant, fc.anything()), (x) => {
        const r = solveById('shower', x, ctx);
        expect(nonIntegers({ ...r, scene: { ...r.scene, panels: [] } })).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('a hardware finish rides on every hardware line and the scene; no finish adds nothing', () => {
    const plain = solveById('shower', template('sliding-bypass'), ctx);
    expect(plain.hardware.some((l) => 'finish' in l)).toBe(false);
    expect('finish' in plain.scene).toBe(false);
    const black = solveById(
      'shower',
      { ...template('sliding-bypass'), finish: 'matte-black' },
      ctx,
    );
    expect(black.hardware.length).toBeGreaterThan(0);
    expect(black.hardware.every((l) => l.finish === 'matte-black')).toBe(true);
    expect(black.scene.finish).toBe('matte-black');
    expect(errors({ ...template('door-panel'), finish: 'gold-leaf' }).map((d) => d.code)).toEqual([
      'INPUT_INVALID',
    ]);
  });

  it('stacked operable transom over the door, by hand', () => {
    // 60" × 72" frameless. The door stays 24" wide at x = 1/4" (the hinge-wall gap); its top drops
    // by the 1/4" head gap + the 12" transom: 72 − 12 1/4 − 1/2 under the door = 59 1/4" tall. The
    // 12" slot is the door's width, flush with the 72" top, 1/4" above the door; the glass turning in
    // it is 1/8" clear all round: 23 3/4" × 11 3/4".
    const r = solveById('shower', template('steam-transom-operable'), ctx);
    expect(r.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    expect(r.panels.map((p) => [p.id, p.cutSize])).toEqual([
      ['d1', { widthTicks: 24 * IN, heightTicks: 59.25 * IN }],
      ['p1', { widthTicks: 35.25 * IN, heightTicks: 71.75 * IN }],
      ['t1', { widthTicks: 23.75 * IN, heightTicks: 11.75 * IN }],
    ]);
    expect(r.hardware).toEqual([
      { sku: 'GENERIC-HINGE', panelId: 'd1', qty: 2 },
      { sku: 'GENERIC-PULL', panelId: 'd1', qty: 1 },
      { sku: 'GENERIC-CLAMP', panelId: 'p1', qty: 4 },
      { sku: 'GENERIC-PIVOT', panelId: 't1', qty: 2 },
    ]);
    const scene = (id: string) => r.scene.panels.find((p) => p.panelId === id);
    // Transom origin: x = 1/4 + 1/8", y = 72 − 12 + 1/8 = 60 1/8" (inches in the transform).
    expect(scene('t1')?.transform.slice(12, 14)).toEqual([0.375, 60.125]);
    // Side pivots: the turning line runs through the middle of each side edge, the bottom tipping out.
    expect(scene('t1')?.hinge).toEqual({
      axis: [
        { x: 0, y: 5.875 * IN },
        { x: 23.75 * IN, y: 5.875 * IN },
      ],
      swingDeg: -30,
    });
    expect(scene('t1')?.fittings?.map((f) => f.at)).toEqual([
      { x: 0, y: 5.875 * IN },
      { x: 23.75 * IN, y: 5.875 * IN },
    ]);
    expect(
      scene('d1')
        ?.fittings?.filter((f) => f.role === 'hinge')
        .map((f) => f.at.y),
    ).toEqual([7 * IN, 52.75 * IN]);
  });

  it('a stacked transom names a door; one too tall leaves no door', () => {
    const t = template('steam-transom-operable');
    const over = (overId: string, inches = 12) => ({
      ...t,
      elements: t.elements.map((e) =>
        e.kind === 'transom' ? { ...e, overId, height: m(inches * IN) } : e,
      ),
    });
    expect(errors(over('p1')).map((d) => d.code)).toEqual(['TRANSOM_NOT_OVER_A_DOOR']);
    expect(errors(over('d1', 72)).map((d) => d.code)).toEqual([
      'PANEL_TOO_SMALL',
      'TRANSOM_TOO_LARGE',
    ]);
    const twice = {
      ...t,
      elements: [...t.elements, { kind: 'transom', id: 't2', height: m(6 * IN), overId: 'd1' }],
    };
    expect(errors(twice).map((d) => d.code)).toEqual(['INPUT_INVALID']);
    const rules = { ...SHOWER_DEFAULT_RULES, params: { ...SHOWER_DEFAULT_RULES.params } };
    delete rules.params['shower.transomHeadGapTicks'];
    expect(errors(t, { ...ctx, rules }).map((d) => d.code)).toEqual(['RULE_MISSING']);
  });
});
