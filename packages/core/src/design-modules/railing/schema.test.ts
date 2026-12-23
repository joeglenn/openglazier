import { describe, expect, it } from 'vitest';
import { RuleSet } from '../../design-engine/rules.js';
import { headingOf } from '../shower/scene.js';
import { DECK_2_CORNERS, m, railing } from './fixtures.test-support.js';
import { RAILING_DEFAULT_RULES } from './rules.js';
import { RailingInput } from './schema.js';

const run = (id: string, turnDeg = 0) => ({ kind: 'panels', id, length: m(96 * 8128), turnDeg });

describe('RailingInput', () => {
  it('rejects duplicate run ids, a 21st run and a turn of 180°', () => {
    const base = { ...DECK_2_CORNERS };
    expect(RailingInput.safeParse({ ...base, runs: [run('R1'), run('R1')] }).success).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => run(`R${String(i + 1)}`));
    expect(RailingInput.safeParse({ ...base, runs: many }).success).toBe(false);
    expect(RailingInput.safeParse({ ...base, runs: many.slice(0, 20) }).success).toBe(true);
    expect(RailingInput.safeParse({ ...base, runs: [run('R1', 180)] }).success).toBe(false);
    expect(RailingInput.safeParse({ ...base, runs: [run('R1', -179)] }).success).toBe(true);
  });

  it('run ids are short alphanumerics, so panel ids `${runId}-${n}` never collide', () => {
    for (const id of ['R-1', '1R', '', 'R123456789012']) {
      expect([id, RailingInput.safeParse({ ...DECK_2_CORNERS, runs: [run(id)] }).success]).toEqual([
        id,
        false,
      ]);
    }
  });

  it('a gate has no rake (schema); turnDeg defaults to 0', () => {
    const gate = { kind: 'gate', id: 'G1', opening: m(320000), hinge: 'start' } as const;
    const parsed = railing({ ...DECK_2_CORNERS, runs: [gate] });
    expect(parsed.runs[0]).toEqual({ ...gate, selfClosing: true, turnDeg: 0 });
    const raked = { ...gate, rake: { riseTicks: 1, goingTicks: 1, direction: 'up' } };
    expect(RailingInput.parse({ ...DECK_2_CORNERS, runs: [raked] }).runs[0]).not.toHaveProperty(
      'rake',
    );
    expect(DECK_2_CORNERS.runs[0]).toMatchObject({ turnDeg: 90 });
  });

  it('a rake steeper than 45° or with a going under 4" is a field error on the rake', () => {
    const IN = 8128;
    const issues = (riseTicks: number, goingTicks: number) => {
      const raked = { ...run('R1'), rake: { riseTicks, goingTicks, direction: 'up' } };
      const r = RailingInput.safeParse({ ...DECK_2_CORNERS, runs: [raked] });
      return r.success ? [] : r.error.issues.map((x) => x.path.join('.'));
    };
    expect(issues(7 * IN, 11 * IN)).toEqual([]);
    expect(issues(4 * IN, 4 * IN)).toEqual([]); // exactly 45°
    expect(issues(12 * IN, 11 * IN)).toEqual(['runs.0.rake.riseTicks']);
    expect(issues(IN, 4 * IN - 1)).toEqual(['runs.0.rake.goingTicks']);
  });

  it('defaults: dry glaze, guard, location other, tempered, square cap, flat polish', () => {
    const { glazing, use, location, glass, cap, edgework } = DECK_2_CORNERS;
    expect({ glazing, use, location, safety: glass.safety, cap, edgework }).toEqual({
      glazing: 'dry',
      use: 'guard',
      location: 'other',
      safety: 'tempered',
      cap: 'square-cap',
      edgework: 'flat-polish',
    });
  });
});

describe('RAILING_DEFAULT_RULES', () => {
  it('parses as a RuleSet and every param is namespaced railing.*', () => {
    expect(RuleSet.parse(RAILING_DEFAULT_RULES)).toEqual(RAILING_DEFAULT_RULES);
    const keys = Object.keys(RAILING_DEFAULT_RULES.params);
    expect(keys.length).toBe(36);
    expect(keys.filter((k) => !k.startsWith('railing.'))).toEqual([]);
    expect(RAILING_DEFAULT_RULES.placements).toEqual([]);
  });

  it('the NBC values are exact millimetres (320 ticks/mm)', () => {
    const p = RAILING_DEFAULT_RULES.params;
    expect(p['railing.code.guardHeightTicks']).toBe(1070 * 320);
    expect(p['railing.code.guardHeightDwellingTicks']).toBe(900 * 320);
    expect(p['railing.code.sphereTicks']).toBe(100 * 320);
    expect(p['railing.code.poolFenceHeightTicks']).toBe(1800 * 320);
  });
});

describe('headingOf (shower export)', () => {
  it('headingOf(90) is exactly { cos: 0, sin: 1 }', () => {
    expect(headingOf(90)).toEqual({ cos: 0, sin: 1 });
    expect(headingOf(180)).toEqual({ cos: -1, sin: 0 });
  });
});
