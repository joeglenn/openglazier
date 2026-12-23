import {
  DESIGN_MODULES,
  RAILING_DEFAULT_RULES,
  solveById,
  type RailingInput,
} from '@openglazier/core/design-modules';
import { GENERIC_SHOWER_CATALOG } from '@openglazier/core/design-modules';
import { describe, expect, it } from 'vitest';
import {
  addRun,
  fieldsOf,
  moveRun,
  rakeDegrees,
  removeRun,
  runElevations,
  setField,
} from './railing-form.js';

const IN = 8128;
const template = (id: string): RailingInput => {
  const t = DESIGN_MODULES.railing.templates().find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t.input;
};
const ticks = (input: RailingInput, key: string) =>
  fieldsOf(input).find((f) => f.key === key)?.ticks;
const DECK = template('deck-2-corners');

describe('railing form', () => {
  it('fieldsOf/setField round-trip runs.1.length; addRun inserts G1 after R1', () => {
    expect(ticks(DECK, 'runs.1.length.valueTicks')).toBe(96 * IN);
    const longer = setField(DECK, 'runs.1.length.valueTicks', 100 * IN);
    expect(ticks(longer, 'runs.1.length.valueTicks')).toBe(100 * IN);
    expect(longer.runs[1]).toMatchObject({ id: 'R2', turnDeg: 90 });

    const gated = addRun(DECK, 'gate', 1);
    expect(gated.runs.map((r) => r.id)).toEqual(['R1', 'G1', 'R2', 'R3']);
    expect(gated.runs[1]).toMatchObject({ kind: 'gate', hinge: 'start', selfClosing: true });
    expect(addRun(gated, 'panels', 4).runs.map((r) => r.id)).toEqual([
      'R1',
      'G1',
      'R2',
      'R3',
      'R4',
    ]);
    expect(ticks(gated, 'runs.1.opening.valueTicks')).toBe(36 * IN);
    // A stale key (a removed run) changes nothing.
    expect(setField(DECK, 'runs.7.length.valueTicks', IN)).toEqual(DECK);
  });

  it('lists height, each run length or gate opening, and a stair run its rise and going', () => {
    expect(fieldsOf(template('stair-landing')).map((f) => [f.key, f.label])).toEqual([
      ['height.valueTicks', 'Guard height'],
      ['runs.0.length.valueTicks', 'Run R1 length'],
      ['runs.1.length.valueTicks', 'Run R2 length'],
      ['runs.1.rake.riseTicks', 'R2 stair rise'],
      ['runs.1.rake.goingTicks', 'R2 stair going'],
    ]);
    expect(fieldsOf(template('pool-fence-gate')).map((f) => f.label)).toContain('Gate G1 opening');
    expect(rakeDegrees(7 * IN, 11 * IN)).toBe('32.5°');
    expect(rakeDegrees(IN, IN)).toBe('45.0°');
  });

  it('removing keeps one run; moving swaps neighbours and stops at the ends', () => {
    expect(removeRun(DECK, 1).runs.map((r) => r.id)).toEqual(['R1', 'R3']);
    const one = { ...DECK, runs: DECK.runs.slice(0, 1) };
    expect(removeRun(one, 0)).toBe(one);
    expect(moveRun(DECK, 1, -1).runs.map((r) => r.id)).toEqual(['R2', 'R1', 'R3']);
    expect(moveRun(DECK, 2, 1)).toBe(DECK);
  });

  it('runElevations unfolds each run to face front, panels side by side in plan order', () => {
    const r = solveById('railing', DECK, {
      rules: RAILING_DEFAULT_RULES,
      catalog: GENERIC_SHOWER_CATALOG,
      units: 'imperial',
    });
    const runs = runElevations(r);
    expect(runs.map((x) => [x.mark, x.result.panels.map((p) => p.id)])).toEqual([
      ['R1', ['R1-1', 'R1-2']],
      ['R2', ['R2-1', 'R2-2']],
      ['R3', ['R3-1', 'R3-2']],
    ]);
    for (const { result } of runs) {
      const [a, b] = result.scene.panels.map((s) => s.transform);
      // Facing front (no turn), the second panel one panel width + a joint further along.
      expect(a?.slice(0, 11)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      expect((b?.[12] ?? 0) - (a?.[12] ?? 0)).toBeGreaterThan(0);
    }
  });
});
