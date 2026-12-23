/// <reference types="vite/client" />
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resultHash } from '../../design-engine/hash.js';
import type { DesignResult, SolveContext } from '../../design-engine/spi.js';
import { DESIGN_MODULES, solveById } from '../registry.js';
import { DESIGN_DEFAULT_RULES } from '../rules.js';
import { nonIntegers } from '../shower/fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from '../shower/hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from '../shower/rules.js';
import { SHOWER_TEMPLATES } from '../shower/templates.js';
import GOLDEN from './__golden__/flat-glass.json' with { type: 'json' };
import { IN, m, withoutParam } from './fixtures.test-support.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import type { FlatGlassInput } from './schema.js';
import { FLAT_TEMPLATES } from './templates.js';

const EMPTY = { cutouts: new Map(), hardware: new Map() };
const ctx: SolveContext = { rules: FLAT_DEFAULT_RULES, catalog: EMPTY, units: 'imperial' };
const template = (id: string): FlatGlassInput => {
  const t = FLAT_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};
const solve = (input: unknown, c = ctx) => solveById('flat-glass', input, c);
const hashes: Record<string, string> = GOLDEN.hashes;
// Bulges and the scene's inch transforms are the only non-integers a result may hold.
const scan = (r: DesignResult) =>
  nonIntegers({ ...r, scene: { panels: [] } }).filter((p) => !p.includes('.bulge='));

const SOURCES = import.meta.glob<string>(['./*.ts', '!./*.test.ts', '!./*.test-support.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

describe('flat-glass module', () => {
  it.each(FLAT_TEMPLATES.map((t) => t.id))(
    'golden: template %s has no errors and its pinned hash',
    (id) => {
      const r = solve(template(id));
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(r.panels.length).toBeGreaterThan(0);
      // Changing a hash requires bumping the module version (and the golden file with it).
      expect(resultHash(r)).toBe(hashes[id]);
    },
  );

  it('the golden file pins exactly the nine templates at the module version', () => {
    expect(Object.keys(hashes).sort()).toEqual(FLAT_TEMPLATES.map((t) => t.id).sort());
    expect(FLAT_TEMPLATES).toHaveLength(9);
    expect(DESIGN_MODULES['flat-glass'].version).toBe(GOLDEN.version);
    expect(DESIGN_MODULES['flat-glass'].templates()).toBe(FLAT_TEMPLATES);
  });

  it('the backsplash template is the exit case: 3 × 31 7/8" + 2 × 1/8" + 2 × 1/16" = 96"', () => {
    const r = solve(template('backsplash-96x18'));
    expect(r.panels.map((p) => p.cutSize.widthTicks)).toEqual([259080, 259080, 259080]);
    expect(r.panels.map((p) => p.shape.holes.length)).toEqual([1, 0, 1]);
  });

  it('DESIGN_DEFAULT_RULES gives every flat and shower template the same hash as its own defaults', () => {
    for (const t of FLAT_TEMPLATES) {
      expect(resultHash(solve(t.input, { ...ctx, rules: DESIGN_DEFAULT_RULES }))).toBe(
        resultHash(solve(t.input)),
      );
    }
    const shower = { ...ctx, catalog: GENERIC_SHOWER_CATALOG };
    for (const t of SHOWER_TEMPLATES) {
      expect(
        resultHash(solveById('shower', t.input, { ...shower, rules: DESIGN_DEFAULT_RULES })),
      ).toBe(resultHash(solveById('shower', t.input, { ...shower, rules: SHOWER_DEFAULT_RULES })));
    }
  });

  it('integers only, except bulges and scene transforms', () => {
    for (const t of FLAT_TEMPLATES) expect(scan(solve(t.input))).toEqual([]);
  });

  it('flat-glass solve sources use no engine-dependent Math functions', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(8);
    for (const [file, src] of Object.entries(SOURCES)) {
      expect([
        file,
        /Math\.(sin|cos|tan|asin|acos|atan2?|hypot|pow|exp|log|cbrt)\b|[\w)\]]\s*\*\*/.test(src),
      ]).toEqual([file, false]);
    }
  });

  it('a rule missing from several panels is reported once', () => {
    const r = solve(template('mirror-wall-96x48'), {
      ...ctx,
      rules: withoutParam('flat.clipSpacingTicks'),
    });
    expect(r.diagnostics.map((d) => d.code)).toEqual(['RULE_MISSING']);
  });

  it('an invalid input → INPUT_INVALID, never a throw', () => {
    expect(solve({ mode: 'wall' }).diagnostics[0]?.code).toBe('INPUT_INVALID');
  });

  it('fuzz: solveById never throws and panels are never larger than their measures', async () => {
    const size = fc.integer({ min: 0, max: 130 * IN });
    const half = fc.double({ min: 0, max: 0.5, noNaN: true });
    const shape = fc.oneof(
      fc.record({ w: size, h: size }).map(({ w, h }) => ({
        shape: { kind: 'rect', width: m(w), height: m(h) },
        maxW: w,
        maxH: h,
      })),
      size.map((d) => ({ shape: { kind: 'circle', diameter: m(d) }, maxW: d, maxH: d })),
      fc.record({ w: size, h: size, f: half }).map(({ w, h, f }) => {
        const rise = Math.floor(w * f);
        return {
          shape: { kind: 'arch-top', width: m(w), height: m(h), rise: m(rise) },
          maxW: w,
          maxH: h + rise,
        };
      }),
      fc.record({ w: size, h: size, f: half }).map(({ w, h, f }) => ({
        shape: {
          kind: 'radius-corners',
          width: m(w),
          height: m(h),
          radiusTicks: Math.floor(Math.min(w, h) * f),
        },
        maxW: w,
        maxH: h,
      })),
    );
    const piecesInput = fc
      .record({ s: shape, opening: fc.boolean(), qty: fc.integer({ min: 1, max: 3 }) })
      .map(({ s, opening, qty }) => ({
        input: {
          mode: 'pieces',
          pieces: [
            {
              id: 'p1',
              qty,
              shape: s.shape,
              sizeFrom: opening ? 'opening' : 'glass',
              glass: { type: 'clear', thicknessTicks: IN / 4 },
            },
          ],
        },
        maxW: s.maxW,
        maxH: s.maxH,
      }));
    const wallInput = fc
      .record({
        w: fc.integer({ min: 0, max: 200 * IN }),
        h: fc.integer({ min: 0, max: 120 * IN }),
        panels: fc.integer({ min: 1, max: 20 }),
        fixing: fc.constantFrom('clips', 'j-channel', 'adhesive'),
        outlets: fc.array(
          fc.record({
            x: fc.integer({ min: 0, max: 200 * IN }),
            y: fc.integer({ min: 0, max: 120 * IN }),
            kind: fc.constantFrom('single-gang', 'double-gang'),
          }),
          { maxLength: 3 },
        ),
      })
      .map((r) => ({
        input: {
          mode: 'wall',
          glass: { type: 'mirror', thicknessTicks: IN / 4 },
          wall: {
            width: m(r.w),
            height: m(r.h),
            panels: r.panels,
            fixing: r.fixing,
            outlets: r.outlets.map((o, i) => ({
              id: `o${String(i)}`,
              kind: o.kind,
              center: { x: o.x, y: o.y },
            })),
          },
        },
        maxW: r.w,
        maxH: r.h,
      }));
    await fc.assert(
      fc.property(
        fc.oneof(piecesInput, wallInput),
        fc.anything(),
        ({ input, maxW, maxH }, junk) => {
          expect(solve(junk).panels).toBeDefined();
          const r = solve(input);
          expect(scan(r)).toEqual([]);
          for (const p of r.panels) {
            expect(p.cutSize.widthTicks).toBeGreaterThan(0);
            expect(p.cutSize.heightTicks).toBeGreaterThan(0);
            expect(p.cutSize.widthTicks).toBeLessThanOrEqual(maxW);
            expect(p.cutSize.heightTicks).toBeLessThanOrEqual(maxH);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
