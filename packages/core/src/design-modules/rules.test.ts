import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../design-engine/rules.js';
import type { SolveContext } from '../design-engine/spi.js';
import { solveById } from './registry.js';
import { DESIGN_DEFAULT_RULES, upgradeRules } from './rules.js';
import { GENERIC_SHOWER_CATALOG } from './shower/hardware-generic.js';
import { SHOWER_TEMPLATES } from './shower/templates.js';

const IN = 8128;
const template = (id: string) => {
  const t = SHOWER_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`no template ${id}`);
  return t.input;
};

/** A version-1 snapshot as designs stored it before 0008b: no transom head gap, none of the new rows. */
const STORED_V1: RuleSet = {
  ...DESIGN_DEFAULT_RULES,
  version: 1,
  deductions: DESIGN_DEFAULT_RULES.deductions.filter(
    (d) => !['door-top', 'door-header', 'panel-top', 'panel-bottom'].includes(d.junction),
  ),
  placements: DESIGN_DEFAULT_RULES.placements.filter((p) => p.module === undefined),
  params: Object.fromEntries(
    Object.entries(DESIGN_DEFAULT_RULES.params).filter(
      ([k]) =>
        k === 'shower.doorWidthTicks' || !k.startsWith('shower.') || k.endsWith('RadiusTicks'),
    ),
  ),
};

describe('upgradeRules', () => {
  const solve = (id: string, rules: RuleSet) => {
    const ctx: SolveContext = { rules, catalog: GENERIC_SHOWER_CATALOG, units: 'imperial' };
    return solveById('shower', template(id), ctx);
  };

  it('a stored version-1 snapshot solves without RULE_MISSING and keeps its glass sizes', () => {
    expect(solve('steam-transom-operable', STORED_V1).diagnostics.map((d) => d.code)).toContain(
      'RULE_MISSING',
    );
    const up = upgradeRules(STORED_V1);
    for (const t of SHOWER_TEMPLATES) {
      expect(solve(t.id, up).diagnostics.filter((d) => d.code === 'RULE_MISSING')).toEqual([]);
    }
    // Version 1 had no panel-bottom gap: the panel stays 72" tall.
    const p1 = solve('door-panel', up).panels.find((p) => p.id === 'p1');
    expect(p1?.cutSize).toEqual({ widthTicks: 35.25 * IN, heightTicks: 72 * IN });
  });

  it("keeps the snapshot's own values and fills a current-version one from today's defaults", () => {
    const own = upgradeRules({
      ...STORED_V1,
      params: { ...STORED_V1.params, 'shower.doorWidthTicks': 1 },
    });
    expect(own.params['shower.doorWidthTicks']).toBe(1);
    expect(upgradeRules(DESIGN_DEFAULT_RULES)).toEqual(DESIGN_DEFAULT_RULES);
  });
});
