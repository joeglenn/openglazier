import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../../design-engine/rules.js';
import { validate } from '../../design-engine/validation.js';
import { doorWeightGrams } from '../../design-engine/weight.js';
import { toTicks } from '../../units/length.js';
import {
  DECK_2_CORNERS,
  DECK_POSTS,
  DECK_STANDOFF,
  IN,
  MM,
  POOL_FENCE_GATE,
  R,
  STAIR_LANDING,
  m,
  railing,
  withoutParam,
} from './fixtures.test-support.js';
import { fitHardware } from './hardware.js';
import { layoutRuns } from './layout.js';
import { sizePanels } from './panels.js';
import type { RailingInput } from './schema.js';

const fit = (input: RailingInput, rules: RuleSet = R) => {
  const { runs } = layoutRuns(input, rules);
  return fitHardware(input, runs, sizePanels(input, runs, rules).panels, rules);
};
const lines = (input: RailingInput, sku: string) => fit(input).bom.filter((l) => l.sku === sku);
const qty = (input: RailingInput, sku: string) => lines(input, sku).reduce((s, l) => s + l.qty, 0);
const cuts = (input: RailingInput, sku: string) =>
  lines(input, sku).map((l) => [l.cut?.mark, l.lengthTicks, l.cut?.mitreDeciDeg]);

describe('fitHardware', () => {
  it('roadmap exit: the 2-corner deck caps are R1 119 3/4" [0, 45°], R2 96" [45°, 45°], R3 119 3/4" [45°, 0]; the shoes match', () => {
    const want = [
      ['R1', 973328, [0, 450]], // 120" less the 1/4" wall gap
      ['R2', 780288, [450, 450]],
      ['R3', 973328, [450, 0]],
    ];
    expect(cuts(DECK_2_CORNERS, 'GENERIC-CAP-SQUARE')).toEqual(want);
    expect(cuts(DECK_2_CORNERS, 'GENERIC-BASE-SHOE')).toEqual(want);
    expect(fit(DECK_2_CORNERS).diagnostics).toEqual([]);
  });

  it('exit deck: 28 dry shim sets (5 + 5 + 4 + 4 + 5 + 5), 2 cap wall brackets, no end caps', () => {
    expect(lines(DECK_2_CORNERS, 'GENERIC-SHOE-DRY-SHIMS').map((l) => [l.panelId, l.qty])).toEqual([
      ['R1-1', 5], // ⌈483616 / 97536⌉
      ['R1-2', 5],
      ['R2-1', 4], // ⌈385064 / 97536⌉
      ['R2-2', 4],
      ['R3-1', 5],
      ['R3-2', 5],
    ]);
    expect(qty(DECK_2_CORNERS, 'GENERIC-CAP-WALL-BRACKET')).toBe(2);
    expect(qty(DECK_2_CORNERS, 'GENERIC-CAP-END')).toBe(0);
    expect(qty(DECK_2_CORNERS, 'GENERIC-SHOE-END-CAP')).toBe(0);
  });

  it('wet glaze: ⌈(973328 + 780288 + 973328) / 780288⌉ = 4 tubes of cement and no shims', () => {
    const wet = railing({ ...DECK_2_CORNERS, glazing: 'wet' });
    expect(qty(wet, 'GENERIC-GLAZING-CEMENT')).toBe(4);
    expect(qty(wet, 'GENERIC-SHOE-DRY-SHIMS')).toBe(0);
  });

  it('stair cap R2 is floor(√(804672² + 512064²)) = 953785 with one rake connector at the R1/R2 joint', () => {
    expect(cuts(STAIR_LANDING, 'GENERIC-CAP-SQUARE')).toEqual([
      ['R1', 388112, [0, 0]], // 48" − 1/4" wall; square cut at the turn-0 joint
      ['R2', 953785, [0, 0]], // 117 5/16"
    ]);
    expect(cuts(STAIR_LANDING, 'GENERIC-BASE-SHOE')).toEqual(
      cuts(STAIR_LANDING, 'GENERIC-CAP-SQUARE'),
    );
    expect(qty(STAIR_LANDING, 'GENERIC-CAP-RAKE-CONNECTOR')).toBe(1);
    expect(qty(STAIR_LANDING, 'GENERIC-CAP-END')).toBe(1);
    expect(qty(STAIR_LANDING, 'GENERIC-SHOE-END-CAP')).toBe(1);
    expect(qty(STAIR_LANDING, 'GENERIC-CAP-WALL-BRACKET')).toBe(1);
  });

  it('no rake connector where the rake does not change, nor with no cap', () => {
    const level = railing({
      ...DECK_2_CORNERS,
      runs: DECK_2_CORNERS.runs.map((r) => ({ ...r, turnDeg: 0 })),
    });
    expect(qty(level, 'GENERIC-CAP-RAKE-CONNECTOR')).toBe(0);
    expect(qty(railing({ ...STAIR_LANDING, cap: 'none' }), 'GENERIC-CAP-RAKE-CONNECTOR')).toBe(0);
  });

  it('a raked cap is pitched: heightTicks at its start, toHeightTicks at its end', () => {
    const cap = fit(STAIR_LANDING).rails.filter((r) => r.role === 'cap')[1];
    // Glass top = 36" − 1" cap drop; R2 rises 63".
    expect(cap).toEqual({
      role: 'cap',
      from: { x: 390144, y: 0 },
      to: { x: 1194816, y: 0 },
      heightTicks: 284480,
      toHeightTicks: 284480 + 512064,
    });
  });

  it('pool gate: 313600 × 560000, 2 G2G hinges, 1 latch, rating 80 kg; weight 54451 g passes; at 40 kg → DOOR_TOO_HEAVY (Review Focus 8)', () => {
    const r = fit(POOL_FENCE_GATE);
    expect(r.diagnostics).toEqual([]);
    expect(qty(POOL_FENCE_GATE, 'GENERIC-POOL-HINGE-G2G')).toBe(2);
    expect(qty(POOL_FENCE_GATE, 'GENERIC-POOL-LATCH')).toBe(1);
    expect(qty(POOL_FENCE_GATE, 'GENERIC-SPIGOT')).toBe(2 * 5);
    expect([...r.ratings]).toEqual([['G1', 80000]]);
    const gate = r.panels.find((p) => p.id === 'G1');
    if (!gate) throw new Error('no gate');
    expect(gate.cutSize).toEqual({ widthTicks: 313600, heightTicks: 560000 });
    expect(doorWeightGrams(gate)).toBe(54451n); // 980 × 1750 × 12.7 mm × 2.5 g/cm³
    const check = (rating: number) =>
      validate(r.panels, {
        rules: R,
        hingeRatingGrams: new Map([['G1', rating]]),
        requiredMeasures: [],
        measures: [],
      }).map((d) => d.code);
    expect(check(80000)).toEqual([]);
    expect(check(40000)).toEqual(['DOOR_TOO_HEAVY']);
    expect(r.fittings.get('G1')).toEqual([
      { role: 'hinge', at: { x: 0, y: 6 * IN } },
      { role: 'hinge', at: { x: 0, y: 560000 - 6 * IN } },
      { role: 'handle', at: { x: 313600, y: 560000 - 100 * MM } },
    ]);
    expect(r.fittings.get('R1-1')).toEqual([
      { role: 'spigot', at: { x: 78764, y: 0 } }, // ⌊315056 / 4⌋
      { role: 'spigot', at: { x: 315056 - 78764, y: 0 } },
    ]);
  });

  it('a gate hinged on a free end → GATE_HINGE_UNSUPPORTED and no hinge lines', () => {
    const free = railing({
      ...POOL_FENCE_GATE,
      ends: { start: 'free', end: 'free' },
      runs: POOL_FENCE_GATE.runs.slice(1),
    });
    const r = fit(free);
    expect(r.diagnostics.map((d) => [d.severity, d.code, d.target?.panelId])).toEqual([
      ['error', 'GATE_HINGE_UNSUPPORTED', 'G1'],
    ]);
    expect(r.bom.filter((l) => l.sku.startsWith('GENERIC-POOL-HINGE'))).toEqual([]);
    expect(r.ratings.size).toBe(0);
    expect(qty(free, 'GENERIC-POOL-LATCH')).toBe(1);
  });

  it('a latch on a free end → GATE_LATCH_UNSUPPORTED; a wall or a post takes W2G hinges', () => {
    const last = railing({ ...POOL_FENCE_GATE, runs: POOL_FENCE_GATE.runs.slice(0, 2) });
    expect(fit(last).diagnostics.map((d) => d.code)).toEqual(['GATE_LATCH_UNSUPPORTED']);
    const wall = railing({
      ...POOL_FENCE_GATE,
      runs: [
        { kind: 'gate', id: 'G1', opening: m(1000 * MM), hinge: 'start' },
        ...POOL_FENCE_GATE.runs.slice(2),
      ],
    });
    expect(qty(wall, 'GENERIC-POOL-HINGE-W2G')).toBe(2);
    expect(
      qty(railing({ ...POOL_FENCE_GATE, system: 'post-clamp' }), 'GENERIC-POOL-HINGE-W2G'),
    ).toBe(2);
  });

  it('standoff panels: 4 holes, each passes HOLE_TOO_CLOSE_TO_EDGE and HOLE_TOO_SMALL for 1/2" and 3/4" glass', () => {
    for (const t of [IN / 2, (3 * IN) / 4]) {
      const input = railing({ ...DECK_STANDOFF, glass: { type: 'clear', thicknessTicks: t } });
      const r = fit(input);
      expect(r.diagnostics).toEqual([]);
      expect(qty(input, 'GENERIC-STANDOFF')).toBe(4 * 3);
      const w = 387434; // ⌊(144" − 2 × 1/2") / 3⌋
      expect(r.panels[0]?.features).toEqual([
        { kind: 'hole', id: 'h1', center: { x: 32512, y: 16256 }, diameterTicks: 7112 },
        { kind: 'hole', id: 'h2', center: { x: 32512, y: 40640 }, diameterTicks: 7112 },
        { kind: 'hole', id: 'h3', center: { x: w - 32512, y: 16256 }, diameterTicks: 7112 },
        { kind: 'hole', id: 'h4', center: { x: w - 32512, y: 40640 }, diameterTicks: 7112 },
      ]);
      expect(r.fittings.get('R1-1')?.map((f) => f.role)).toEqual(Array(4).fill('standoff'));
      expect(validate(r.panels, { rules: R, requiredMeasures: [], measures: [] })).toEqual([]);
    }
    expect(cuts(DECK_STANDOFF, 'GENERIC-HANDRAIL-ROUND')).toEqual([['R1', 144 * IN, [0, 0]]]);
    expect(qty(DECK_STANDOFF, 'GENERIC-CAP-END')).toBe(2);
  });

  it('standoff holes on a rake follow the bottom edge: y + round(x × dy / w)', () => {
    const r = fit(railing({ ...STAIR_LANDING, system: 'standoff' }));
    const p = r.panels.find((x) => x.id === 'R2-1');
    const [, b] = p?.shape.outer.vertices ?? [];
    const w = p?.cutSize.widthTicks ?? 0;
    for (const f of p?.features ?? []) {
      if (f.kind !== 'hole') continue;
      const row = f.id === 'h1' || f.id === 'h3' ? 16256 : 40640;
      expect(f.center.y).toBe(row + toTicks((f.center.x * (b?.y ?? 0)) / w, 'nearest'));
    }
    expect(p?.features).toHaveLength(4);
  });

  it('post-clamp L: 5 posts (both free ends, the corner, one between panels per run), 4 clamps per panel', () => {
    const r = fit(DECK_POSTS);
    expect(r.diagnostics).toEqual([]);
    expect(lines(DECK_POSTS, 'GENERIC-POST')).toEqual([
      { sku: 'GENERIC-POST', qty: 5, lengthTicks: 43 * IN },
    ]);
    expect(qty(DECK_POSTS, 'GENERIC-RAIL-CLAMP')).toBe(16);
    expect(r.rails.filter((x) => x.role === 'post').map((x) => x.from)).toEqual([
      { x: 0, y: 0 },
      { x: 390144, y: 0 }, // 1" + 46" + 1/4" + 3/4"
      { x: 780288, y: 0 },
      { x: 780288, y: 390144 },
      { x: 780288, y: 780288 },
    ]);
    expect(r.rails.find((x) => x.role === 'post')).toMatchObject({
      heightTicks: 0,
      toHeightTicks: 43 * IN,
    });
  });

  it('a rule missing from the gate params is reported, never a throw', () => {
    const rules = withoutParam('railing.gate.hingePairRatingGrams');
    expect(fit(POOL_FENCE_GATE, rules).diagnostics.map((d) => d.code)).toEqual(['RULE_MISSING']);
  });
});
