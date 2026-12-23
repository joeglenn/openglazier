/// <reference types="vite/client" />
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resultHash } from '../../design-engine/hash.js';
import type { DesignResult, SolveContext } from '../../design-engine/spi.js';
import { ENTRANCE_DEFAULT_RULES } from '../entrance/rules.js';
import { ENTRANCE_TEMPLATES } from '../entrance/templates.js';
import { FLAT_DEFAULT_RULES } from '../flat-glass/rules.js';
import { FLAT_TEMPLATES } from '../flat-glass/templates.js';
import { DESIGN_MODULES, solveById } from '../registry.js';
import { DESIGN_DEFAULT_RULES } from '../rules.js';
import { nonIntegers } from '../shower/fixtures.test-support.js';
import { GENERIC_SHOWER_CATALOG } from '../shower/hardware-generic.js';
import { SHOWER_DEFAULT_RULES } from '../shower/rules.js';
import { SHOWER_TEMPLATES } from '../shower/templates.js';
import GOLDEN from './__golden__/railing.json' with { type: 'json' };
import { DECK_2_CORNERS, IN, R, withoutParam } from './fixtures.test-support.js';
import { RAILING_TEMPLATES } from './templates.js';

const EMPTY = { cutouts: new Map(), hardware: new Map() };
const ctx: SolveContext = { rules: R, catalog: EMPTY, units: 'imperial' };
const solve = (input: unknown, c = ctx) => solveById('railing', input, c);
const hashes: Record<string, string> = GOLDEN.hashes;
// The scene's inch transforms are the only non-integers a result may hold.
const scan = (r: DesignResult) => nonIntegers({ ...r, scene: { ...r.scene, panels: [] } });
const MAX = {
  'base-shoe': R.params['railing.baseShoe.maxPanelTicks'] ?? 0,
  standoff: R.params['railing.standoff.maxPanelTicks'] ?? 0,
  spigot: R.params['railing.spigot.maxPanelTicks'] ?? 0,
  'post-clamp': R.params['railing.post.maxPanelTicks'] ?? 0,
};

const SOURCES = import.meta.glob<string>(['./*.ts', '!./*.test.ts', '!./*.test-support.ts'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

describe('railing module', () => {
  it.each(RAILING_TEMPLATES.map((t) => t.id))(
    'golden: template %s has no errors and its pinned hash',
    (id) => {
      const r = solve(RAILING_TEMPLATES.find((t) => t.id === id)?.input);
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(r.panels.length).toBeGreaterThan(0);
      // Changing a hash requires bumping the module version (and the golden file with it).
      expect(resultHash(r)).toBe(hashes[id]);
    },
  );

  it('the golden file pins exactly the five templates at the module version', () => {
    expect(Object.keys(hashes).sort()).toEqual(RAILING_TEMPLATES.map((t) => t.id).sort());
    expect(RAILING_TEMPLATES).toHaveLength(5);
    expect(DESIGN_MODULES.railing.version).toBe(GOLDEN.version);
    expect(GOLDEN.version).toBe(1);
    expect(DESIGN_MODULES.railing.templates()).toBe(RAILING_TEMPLATES);
  });

  it('the templates have only the info that loads are not checked: no code warnings', () => {
    for (const t of RAILING_TEMPLATES) {
      expect([t.id, solve(t.input).diagnostics.map((d) => d.code)]).toEqual([
        t.id,
        ['LOADS_NOT_CHECKED'],
      ]);
    }
  });

  it('the exit deck: 6 panels, labour 6 × 45 min, caps and shoes marked R1–R3', () => {
    const r = solve(DECK_2_CORNERS);
    expect(r.panels.map((p) => p.id)).toEqual(['R1-1', 'R1-2', 'R2-1', 'R2-2', 'R3-1', 'R3-2']);
    expect(r.labour).toEqual([{ code: 'railing.install.panel', minutes: 270 }]);
    expect(r.hardware.filter((l) => l.cut).map((l) => `${l.sku}:${l.cut?.mark ?? ''}`)).toEqual([
      'GENERIC-CAP-SQUARE:R1',
      'GENERIC-BASE-SHOE:R1',
      'GENERIC-CAP-SQUARE:R2',
      'GENERIC-BASE-SHOE:R2',
      'GENERIC-CAP-SQUARE:R3',
      'GENERIC-BASE-SHOE:R3',
    ]);
  });

  it('labour counts gates and posts', () => {
    const labour = (id: string) => solve(RAILING_TEMPLATES.find((t) => t.id === id)?.input).labour;
    expect(labour('pool-fence-gate')).toEqual([
      { code: 'railing.install.panel', minutes: 5 * 45 },
      { code: 'railing.install.gate', minutes: 90 },
    ]);
    expect(labour('deck-posts')).toEqual([
      { code: 'railing.install.panel', minutes: 4 * 45 },
      { code: 'railing.install.post', minutes: 5 * 20 },
    ]);
  });

  it('DESIGN_DEFAULT_RULES gives every railing, entrance, shower and flat-glass template the same hash as its own defaults', () => {
    const same = (
      id: 'railing' | 'entrance' | 'flat-glass' | 'shower',
      input: unknown,
      own: typeof R,
    ) => {
      const c = { ...ctx, catalog: id === 'shower' ? GENERIC_SHOWER_CATALOG : EMPTY };
      expect(resultHash(solveById(id, input, { ...c, rules: DESIGN_DEFAULT_RULES }))).toBe(
        resultHash(solveById(id, input, { ...c, rules: own })),
      );
    };
    for (const t of RAILING_TEMPLATES) same('railing', t.input, R);
    for (const t of ENTRANCE_TEMPLATES) same('entrance', t.input, ENTRANCE_DEFAULT_RULES);
    for (const t of FLAT_TEMPLATES) same('flat-glass', t.input, FLAT_DEFAULT_RULES);
    for (const t of SHOWER_TEMPLATES) same('shower', t.input, SHOWER_DEFAULT_RULES);
  });

  it('the templates buy exactly the SYNTHETIC SKUs SAMPLE_BOOK prices (pricing/sample-book.test.ts)', () => {
    const skus = new Set(
      RAILING_TEMPLATES.flatMap((t) => solve(t.input).hardware.map((l) => l.sku)),
    );
    expect([...skus].sort()).toEqual([
      'GENERIC-BASE-SHOE',
      'GENERIC-CAP-END',
      'GENERIC-CAP-RAKE-CONNECTOR',
      'GENERIC-CAP-SQUARE',
      'GENERIC-CAP-WALL-BRACKET',
      'GENERIC-HANDRAIL-ROUND',
      'GENERIC-POOL-HINGE-G2G',
      'GENERIC-POOL-LATCH',
      'GENERIC-POST',
      'GENERIC-RAIL-CLAMP',
      'GENERIC-SHOE-DRY-SHIMS',
      'GENERIC-SHOE-END-CAP',
      'GENERIC-SPIGOT',
      'GENERIC-STANDOFF',
    ]); // + GENERIC-GLAZING-CEMENT (wet glaze) and GENERIC-POOL-HINGE-W2G (gate on a wall or post)
  });

  it('integers only, except scene transforms', () => {
    for (const t of RAILING_TEMPLATES) expect(scan(solve(t.input))).toEqual([]);
  });

  it('railing solve sources use no engine-dependent Math functions', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(9);
    for (const [file, src] of Object.entries(SOURCES)) {
      expect([
        file,
        /Math\.(sin|cos|tan|asin|acos|atan2?|hypot|pow|exp|log|cbrt)\b|[\w)\]]\s*\*\*/.test(src),
      ]).toEqual([file, false]);
    }
  });

  it('a rule missing from several stages is reported once', () => {
    const r = solve(DECK_2_CORNERS, { ...ctx, rules: withoutParam('railing.capDropTicks') });
    expect(r.diagnostics.filter((d) => d.code === 'RULE_MISSING')).toHaveLength(1);
  });

  it('an invalid input → INPUT_INVALID, never a throw', () => {
    expect(solve({ runs: [] }).diagnostics[0]?.code).toBe('INPUT_INVALID');
  });

  it('fuzz: solveById never throws; no panel is wider than its system max or its run', async () => {
    const len = fc.integer({ min: 0, max: 240 * IN });
    const run = fc.oneof(
      fc.record({
        kind: fc.constant('panels' as const),
        length: len,
        rake: fc.option(
          fc
            .record({
              riseTicks: fc.integer({ min: 1, max: 12 * IN }),
              goingTicks: fc.integer({ min: 4 * IN, max: 24 * IN }),
              direction: fc.constantFrom('up' as const, 'down' as const),
            })
            .map((r) => ({ ...r, riseTicks: Math.min(r.riseTicks, r.goingTicks) })),
          { nil: undefined },
        ),
        turnDeg: fc.integer({ min: -179, max: 179 }),
      }),
      fc.record({
        kind: fc.constant('gate' as const),
        length: fc.integer({ min: 0, max: 60 * IN }),
        hinge: fc.constantFrom('start' as const, 'end' as const),
        selfClosing: fc.boolean(),
        turnDeg: fc.integer({ min: -179, max: 179 }),
      }),
    );
    const input = fc
      .record({
        system: fc.constantFrom('base-shoe', 'standoff', 'spigot', 'post-clamp'),
        glazing: fc.constantFrom('dry', 'wet'),
        use: fc.constantFrom('guard', 'pool-fence'),
        location: fc.constantFrom('other', 'interior-dwelling', 'exterior-dwelling-low'),
        thickness: fc.constantFrom((3 * IN) / 8, IN / 2, (3 * IN) / 4),
        safety: fc.constantFrom('tempered', 'laminated'),
        height: fc.integer({ min: 0, max: 80 * IN }),
        cap: fc.constantFrom('none', 'square-cap', 'round-handrail'),
        start: fc.constantFrom('wall', 'free'),
        end: fc.constantFrom('wall', 'free'),
        runs: fc.array(run, { minLength: 1, maxLength: 5 }),
      })
      .map((r) => ({
        ...r,
        glass: { type: 'clear', thicknessTicks: r.thickness, safety: r.safety },
        height: { valueTicks: r.height, accuracy: 'accurate' },
        ends: { start: r.start, end: r.end },
        runs: r.runs.map(({ length, ...x }, i) => ({
          ...x,
          id: `R${String(i + 1)}`,
          L: length, // stripped by the schema; the fuzz's own record of the run's length
          ...(x.kind === 'gate'
            ? { opening: { valueTicks: length, accuracy: 'accurate' } }
            : { length: { valueTicks: length, accuracy: 'accurate' } }),
        })),
      }));
    await fc.assert(
      fc.property(input, fc.anything(), (i, junk) => {
        expect(solve(junk).panels).toBeDefined();
        const r = solve(i);
        expect(scan(r)).toEqual([]);
        const runOf = (id: string) => i.runs.find((x) => id === x.id || id.startsWith(`${x.id}-`));
        for (const p of r.panels) {
          const L = runOf(p.id)?.L ?? 0;
          expect(p.cutSize.widthTicks).toBeGreaterThan(0);
          expect(p.cutSize.heightTicks).toBeGreaterThan(0);
          expect(p.cutSize.widthTicks).toBeLessThanOrEqual(L);
          if (p.role !== 'door') expect(p.cutSize.widthTicks).toBeLessThanOrEqual(MAX[i.system]);
        }
      }),
      { numRuns: 300 },
    );
  });
});
