import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, RuleSet } from '../../design-engine/rules.js';
import { SHOWER_DEFAULT_RULES } from '../shower/rules.js';
import { DOOR_2_SIDELITES_TRANSOM, IN, m } from './fixtures.test-support.js';
import { ENTRANCE_DEFAULT_RULES } from './rules.js';
import { EntranceInput } from './schema.js';

const base = {
  glass: { type: 'clear', thicknessTicks: IN / 2 },
  opening: { width: m(96 * IN), height: m(108 * IN) },
};
const ok = (elements: unknown[], extra: Record<string, unknown> = {}) =>
  EntranceInput.safeParse({ ...base, elements, ...extra }).success;

describe('entrance schema', () => {
  it('EntranceInput rejects duplicate ids, a reserved id and a 21st element', () => {
    const lite = (id: string) => ({ kind: 'fixed', id });
    expect(ok([lite('a'), lite('b')])).toBe(true);
    expect(ok([lite('a'), lite('a')])).toBe(false);
    expect(ok([lite('transom')])).toBe(false);
    expect(ok([lite('wall-left')])).toBe(false);
    expect(
      ok([lite('a')], { fins: [{ id: 'a', afterId: 'a', depthTicks: IN, side: 'inside' }] }),
    ).toBe(false);
    expect(ok(Array.from({ length: 20 }, (_, i) => lite(`l${String(i)}`)))).toBe(true);
    expect(ok(Array.from({ length: 21 }, (_, i) => lite(`l${String(i)}`)))).toBe(false);
    expect(ok([])).toBe(false);
  });

  it('defaults: a door is a locked, double-action floor spring; u-channel, flat polish, no fins', () => {
    expect(DOOR_2_SIDELITES_TRANSOM.elements[1]).toEqual({
      kind: 'door',
      id: 'd1',
      pivotSide: 'left',
      closer: 'floor-spring',
      action: 'double',
      lock: true,
    });
    expect(DOOR_2_SIDELITES_TRANSOM).toMatchObject({
      fixing: 'u-channel',
      edgework: 'flat-polish',
      fins: [],
    });
  });

  it('a slider needs a positive integer clear width', () => {
    const slider = (clearWidthTicks: number) => ({
      kind: 'slider',
      id: 's',
      clearWidthTicks,
      parkSide: 'left',
    });
    expect(ok([slider(36 * IN)])).toBe(true);
    expect(ok([slider(0)])).toBe(false);
    expect(ok([slider(1.5)])).toBe(false);
  });

  it('ENTRANCE_DEFAULT_RULES parses as a RuleSet; its clamp rule is the shared one', () => {
    expect(RuleSet.parse(ENTRANCE_DEFAULT_RULES)).toEqual(ENTRANCE_DEFAULT_RULES);
    expect(ENTRANCE_DEFAULT_RULES.placements).toEqual(
      SHOWER_DEFAULT_RULES.placements.filter((r) => r.role === 'clamp' && r.module === undefined),
    );
    expect(ENTRANCE_DEFAULT_RULES.validation).toEqual(DEFAULT_RULES.validation);
    expect(Object.keys(ENTRANCE_DEFAULT_RULES.params).every((k) => k.startsWith('entrance.'))).toBe(
      true,
    );
  });
});
