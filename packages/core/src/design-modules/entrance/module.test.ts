/// <reference types="vite/client" />
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resultHash } from '../../design-engine/hash.js';
import type { DesignResult, SolveContext } from '../../design-engine/spi.js';
import { FLAT_DEFAULT_RULES } from '../flat-glass/rules.js';
import { FLAT_TEMPLATES } from '../flat-glass/templates.js';
import { DESIGN_MODULES, solveById } from '../registry.js';
import { DESIGN_DEFAULT_RULES } from '../rules.js';
import { nonIntegers } from '../shower/fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from '../shower/hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from '../shower/rules.js';
import { SHOWER_TEMPLATES } from '../shower/templates.js';
import GOLDEN from './__golden__/entrance.json' with { type: 'json' };
import { DOOR_2_SIDELITES_TRANSOM, IN, m, withoutParam } from './fixtures.test-support.js';
import { ENTRANCE_DEFAULT_RULES } from './rules.js';
import type { EntranceInput } from './schema.js';
import { ENTRANCE_TEMPLATES } from './templates.js';

const EMPTY = { cutouts: new Map(), hardware: new Map() };
const ctx: SolveContext = { rules: ENTRANCE_DEFAULT_RULES, catalog: EMPTY, units: 'imperial' };
const template = (id: string): EntranceInput => {
  const t = ENTRANCE_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};
const solve = (input: unknown, c = ctx) => solveById('entrance', input, c);
const hashes: Record<string, string> = GOLDEN.hashes;
// The scene's inch transforms are the only non-integers a result may hold.
const scan = (r: DesignResult) => nonIntegers({ ...r, scene: { panels: [] } });

const SOURCES = import.meta.glob<string>(['./*.ts', '!./*.test.ts', '!./*.test-support.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

describe('entrance module', () => {
  it.each(ENTRANCE_TEMPLATES.map((t) => t.id))(
    'golden: template %s has no errors and its pinned hash',
    (id) => {
      const r = solve(template(id));
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(r.panels.length).toBeGreaterThan(0);
      // Changing a hash requires bumping the module version (and the golden file with it).
      expect(resultHash(r)).toBe(hashes[id]);
    },
  );

  it('the golden file pins exactly the six templates at the module version', () => {
    expect(Object.keys(hashes).sort()).toEqual(ENTRANCE_TEMPLATES.map((t) => t.id).sort());
    expect(ENTRANCE_TEMPLATES).toHaveLength(6);
    expect(DESIGN_MODULES.entrance.version).toBe(GOLDEN.version);
    expect(DESIGN_MODULES.entrance.templates()).toBe(ENTRANCE_TEMPLATES);
  });

  it('the exit template is the roadmap hand-calc: sidelites 29 3/4" × 107 3/4", door 36" × 83 9/16", transom 36" × 23 7/8"', () => {
    expect(template('door-2-sidelites-transom')).toEqual(DOOR_2_SIDELITES_TRANSOM);
    const r = solve(template('door-2-sidelites-transom'));
    expect(r.panels.map((p) => [p.id, p.cutSize.widthTicks, p.cutSize.heightTicks])).toEqual([
      ['s1', 241808, 875792],
      ['d1', 292608, 679196],
      ['s2', 241808, 875792],
      ['transom', 292608, 194056],
    ]);
    expect(r.diagnostics).toEqual([]);
    expect(r.labour).toEqual([
      { code: 'entrance.install.fixed', minutes: 120 },
      { code: 'entrance.install.door', minutes: 120 },
      { code: 'entrance.install.transom', minutes: 60 },
    ]);
  });

  it('DESIGN_DEFAULT_RULES gives every entrance, shower and flat-glass template the same hash as its own defaults', () => {
    for (const t of ENTRANCE_TEMPLATES) {
      expect(resultHash(solve(t.input, { ...ctx, rules: DESIGN_DEFAULT_RULES }))).toBe(
        resultHash(solve(t.input)),
      );
    }
    for (const t of FLAT_TEMPLATES) {
      const c = (rules: typeof ctx.rules) => solveById('flat-glass', t.input, { ...ctx, rules });
      expect(resultHash(c(DESIGN_DEFAULT_RULES))).toBe(resultHash(c(FLAT_DEFAULT_RULES)));
    }
    const shower = { ...ctx, catalog: GENERIC_SHOWER_CATALOG };
    for (const t of SHOWER_TEMPLATES) {
      expect(
        resultHash(solveById('shower', t.input, { ...shower, rules: DESIGN_DEFAULT_RULES })),
      ).toBe(resultHash(solveById('shower', t.input, { ...shower, rules: SHOWER_DEFAULT_RULES })));
    }
  });

  it('the templates buy exactly the SYNTHETIC SKUs SAMPLE_BOOK prices (pricing/sample-book.test.ts)', () => {
    const skus = new Set(
      ENTRANCE_TEMPLATES.flatMap((t) => solve(t.input).hardware.map((l) => l.sku)),
    );
    expect([...skus].sort()).toEqual([
      'GENERIC-FIN-CLAMP',
      'GENERIC-FLOOR-GUIDE',
      'GENERIC-FLOOR-KEEPER',
      'GENERIC-FLOOR-PIVOT',
      'GENERIC-FLOOR-SPRING',
      'GENERIC-FLUSH-PULL',
      'GENERIC-GLASS-CLAMP',
      'GENERIC-PATCH-BOTTOM',
      'GENERIC-PATCH-CORNER',
      'GENERIC-PATCH-LOCK',
      'GENERIC-PATCH-TOP',
      'GENERIC-PATCH-TRANSOM',
      'GENERIC-PULL-PAIR',
      'GENERIC-SLIDE-CARRIER',
      'GENERIC-SLIDE-TRACK',
      'GENERIC-TOP-PIVOT',
      'GENERIC-U-CHANNEL',
    ]);
    const stems = new Set(
      ENTRANCE_TEMPLATES.flatMap((t) =>
        solve(t.input).panels.flatMap((p) =>
          p.features.flatMap((f) => (f.kind === 'notch' ? [f.id.replace(/-\d+$/, '')] : [])),
        ),
      ),
    );
    expect([...stems].sort()).toEqual(['lock', 'patch']); // priced as notch:lock, notch:patch
  });

  it('integers only, except scene transforms', () => {
    for (const t of ENTRANCE_TEMPLATES) expect(scan(solve(t.input))).toEqual([]);
  });

  it('entrance solve sources use no engine-dependent Math functions', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(8);
    for (const [file, src] of Object.entries(SOURCES)) {
      expect([
        file,
        /Math\.(sin|cos|tan|asin|acos|atan2?|hypot|pow|exp|log|cbrt)\b|[\w)\]]\s*\*\*/.test(src),
      ]).toEqual([file, false]);
    }
  });

  it('a rule missing from several stages is reported once', () => {
    const r = solve(template('door-2-sidelites-transom'), {
      ...ctx,
      rules: withoutParam('entrance.jointGapTicks'),
    });
    expect(r.diagnostics.filter((d) => d.code === 'RULE_MISSING')).toHaveLength(1);
  });

  it('an invalid input → INPUT_INVALID, never a throw', () => {
    expect(solve({ elements: [] }).diagnostics[0]?.code).toBe('INPUT_INVALID');
  });

  it('fuzz: solveById never throws and no glass is larger than the opening', async () => {
    const R = ENTRANCE_DEFAULT_RULES.params;
    const lap = R['entrance.sliderOverlapTicks'] ?? 0;
    const doorWidth = R['entrance.doorWidthTicks'] ?? 0;
    const width = fc.option(fc.integer({ min: 1, max: 60 * IN }), { nil: undefined });
    const element = fc.oneof(
      width.map((w) => ({ kind: 'fixed' as const, ...(w ? { widthTicks: w } : {}) })),
      fc
        .record({
          w: width,
          pivotSide: fc.constantFrom('left', 'right'),
          closer: fc.constantFrom('floor-spring', 'free-pivot'),
          lock: fc.boolean(),
        })
        .map(({ w, ...d }) => ({ kind: 'door' as const, ...d, ...(w ? { widthTicks: w } : {}) })),
      fc
        .record({
          c: fc.integer({ min: 1, max: 60 * IN }),
          parkSide: fc.constantFrom('left', 'right'),
        })
        .map(({ c, parkSide }) => ({ kind: 'slider' as const, clearWidthTicks: c, parkSide })),
    );
    const input = fc
      .record({
        W: fc.integer({ min: 0, max: 200 * IN }),
        H: fc.integer({ min: 0, max: 130 * IN }),
        els: fc.array(element, { minLength: 1, maxLength: 5 }),
        doorHeight: fc.option(fc.integer({ min: 0, max: 130 * IN }), { nil: undefined }),
        fins: fc.array(
          fc.record({ after: fc.nat(4), depth: fc.integer({ min: 1, max: 24 * IN }) }),
          {
            maxLength: 2,
          },
        ),
        fixing: fc.constantFrom('u-channel', 'clamps'),
        thickness: fc.constantFrom(IN / 4, (3 * IN) / 8, IN / 2, (3 * IN) / 4),
      })
      .map((r) => ({
        glass: { type: 'clear', thicknessTicks: r.thickness },
        opening: { width: m(r.W), height: m(r.H) },
        elements: r.els.map((e, i) => ({ ...e, id: `e${String(i)}` })),
        ...(r.doorHeight === undefined ? {} : { transom: { doorHeight: m(r.doorHeight) } }),
        fins: r.fins.map((f, i) => ({
          id: `fin${String(i)}`,
          afterId: `e${String(f.after)}`,
          depthTicks: f.depth,
          side: 'inside',
        })),
        fixing: r.fixing,
      }));
    await fc.assert(
      fc.property(input, fc.anything(), (i, junk) => {
        expect(solve(junk).panels).toBeDefined();
        const r = solve(i);
        expect(scan(r)).toEqual([]);
        const W = i.opening.width.valueTicks;
        const H = i.opening.height.valueTicks;
        for (const p of r.panels) {
          const e = i.elements.find((x) => x.id === p.id);
          const fin = i.fins.find((x) => x.id === p.id);
          // A slider laps its clear opening; a fin is as deep as asked; a door as wide as asked.
          const maxW =
            e?.kind === 'slider'
              ? e.clearWidthTicks + 2 * lap
              : fin
                ? fin.depthTicks
                : Math.max(W, e?.kind === 'door' ? (e.widthTicks ?? doorWidth) : 0);
          expect(p.cutSize.widthTicks).toBeGreaterThan(0);
          expect(p.cutSize.heightTicks).toBeGreaterThan(0);
          expect(p.cutSize.widthTicks).toBeLessThanOrEqual(maxW);
          expect(p.cutSize.heightTicks).toBeLessThanOrEqual(H);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('a hardware finish rides on the entrance hardware too', () => {
    const r = solve({ ...DOOR_2_SIDELITES_TRANSOM, finish: 'brushed-brass' });
    expect(r.hardware.length).toBeGreaterThan(0);
    expect(r.hardware.every((l) => l.finish === 'brushed-brass')).toBe(true);
    expect(r.scene.finish).toBe('brushed-brass');
  });
});
