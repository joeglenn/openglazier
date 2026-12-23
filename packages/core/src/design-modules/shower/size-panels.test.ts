import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RuleSet } from '../../design-engine/rules.js';
import { parseLength } from '../../units/parse.js';
import {
  CORNER,
  DOOR_PANEL_60,
  IN,
  m,
  withDoorWidth,
  withOpening,
  withWidth,
} from './fixtures.test-support.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerElement, ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { buildTopology } from './topology.js';

const size = (i: ShowerInput, rules: RuleSet = SHOWER_DEFAULT_RULES) =>
  sizePanels(i, buildTopology(i), rules);
const codes = (i: ShowerInput, rules?: RuleSet) => size(i, rules).diagnostics.map((d) => d.code);
const withElements = (i: ShowerInput, elements: ShowerElement[]): ShowerInput => ({
  ...i,
  elements,
});

describe('sizePanels', () => {
  // 60" opening, door 24" on a wall hinge + fixed panel, ¼" gaps at 3 junctions, 72" finished height,
  // ½" under the door. Door 24" × (72 − ½) = 71 ½" = 195 072 × 581 152 ticks.
  // Panel 60 − 3 × ¼ − 24 = 35 ¼" × (72 − ¼ panel bottom) = 286 512 × 583 184 ticks; it starts at
  // ¼ + 24 + ¼ = 24 ½".
  it('golden: 60" door + panel', () => {
    expect(size(DOOR_PANEL_60)).toEqual({
      panels: [
        {
          id: 'd1',
          role: 'door',
          xTicks: 2032,
          yTicks: 4064,
          widthTicks: 195_072,
          heightTicks: 581_152,
        },
        {
          id: 'p1',
          role: 'fixed',
          xTicks: 199_136,
          yTicks: 2032,
          widthTicks: 286_512,
          heightTicks: 583_184,
        },
      ],
      diagnostics: [],
    });
  });

  it('1524mm on an imperial install gives the same panels as 60"', () => {
    const mm = parseLength('1524mm', 'in');
    if (!mm.ok) throw new Error('parse failed');
    expect(size(withWidth(DOOR_PANEL_60, mm.value.ticks)).panels).toEqual(
      size(DOOR_PANEL_60).panels,
    );
  });

  it('sizes from the smallest width given (a straight cut never runs oversize)', () => {
    const i = withOpening(DOOR_PANEL_60, { widthTop: m(60 * IN), widthMid: m(59 * IN) });
    expect(size(i).panels[1]?.widthTicks).toBe(286_512 - IN);
  });

  it('a 60" door in a 60" opening → DOOR_WIDER_THAN_OPENING, no zero, negative or oversize panel', () => {
    const r = size(withDoorWidth(DOOR_PANEL_60, 60 * IN));
    expect(r.diagnostics.map((d) => d.code)).toEqual(['DOOR_WIDER_THAN_OPENING']);
    expect(r.panels).toEqual([]); // the door itself would be oversize glass
  });

  it('a door alone takes the whole run; set widths that leave a gap → WIDTHS_DONT_FILL_OPENING', () => {
    const lone = withElements(DOOR_PANEL_60, [
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
    ]);
    // 60 − ¼ (hinge-wall) − ¼ (wall-glass at the strike) = 59 ½"
    expect(size(lone).panels[0]?.widthTicks).toBe(59.5 * IN);
    const set = withElements(DOOR_PANEL_60, [
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left', widthTicks: 24 * IN },
      { kind: 'fixed', id: 'p1', widthTicks: 30 * IN },
    ]);
    expect(codes(set)).toEqual(['WIDTHS_DONT_FILL_OPENING']);
    expect(codes(withDoorWidth(set, 40 * IN))).toEqual(['DOOR_WIDER_THAN_OPENING']);
  });

  it('flexible panels share the remainder; odd ticks go to the leftmost', () => {
    const i = withElements(withWidth(DOOR_PANEL_60, 60 * IN + 1), [
      { kind: 'fixed', id: 'p1' },
      { kind: 'fixed', id: 'p2' },
    ]);
    // 60" + 1 tick − ¼" − 3/32" (inline joint) − ¼" = 59 13/32" + 1 tick → 29 45/64" + 1 tick, then 29 45/64"
    expect(size(i).panels.map((p) => p.widthTicks)).toEqual([241_428, 241_427]);
  });

  it('corner: the front run and the return each lose their two junction gaps', () => {
    // front 48 − ¼ − ¼ = 47 ½"; return 36 − ¼ − ¼ = 35 ½", both 72 − ¼" tall, ¼" off the curb
    const at = { xTicks: 2032, yTicks: 2032, heightTicks: 71.75 * IN };
    expect(size(CORNER).panels).toEqual([
      { id: 'p1', role: 'fixed', ...at, widthTicks: 47.5 * IN },
      { id: 'r1', role: 'return', ...at, widthTicks: 35.5 * IN },
    ]);
  });

  it('a 0" or missing return gives no return panel (topology already reported it)', () => {
    const zero = withElements(CORNER, [
      { kind: 'fixed', id: 'p1' },
      { kind: 'return', id: 'r1', depth: m(0), angleDeg: 90 },
    ]);
    expect([size(zero).panels.map((p) => p.id), codes(zero)]).toEqual([['p1'], []]);
    const tiny = withElements(CORNER, [
      { kind: 'fixed', id: 'p1' },
      { kind: 'return', id: 'r1', depth: m(IN / 4), angleDeg: 90 },
    ]);
    expect([size(tiny).panels.map((p) => p.id), codes(tiny)]).toEqual([
      ['p1'],
      ['PANEL_TOO_SMALL'],
    ]);
  });

  it('no opening width → no front panels; a transom spans the opening at its measured height', () => {
    expect(size({ ...DOOR_PANEL_60, opening: { finishedHeightTicks: 72 * IN } }).panels).toEqual(
      [],
    );
    const t = withElements(DOOR_PANEL_60, [
      ...DOOR_PANEL_60.elements,
      { kind: 'transom', id: 't1', height: m(12 * IN) },
    ]);
    expect(size(t).panels[2]).toEqual({
      id: 't1',
      role: 'transom',
      xTicks: 2032,
      yTicks: 0,
      widthTicks: 59.5 * IN,
      heightTicks: 12 * IN,
    });
  });

  it('a deduction or param missing from the rules → RULE_MISSING error, reported once', () => {
    const noGaps: RuleSet = { ...SHOWER_DEFAULT_RULES, deductions: [] };
    // Each named once: the three junctions, then door-top, under-door, panel-top, panel-bottom.
    expect(codes(DOOR_PANEL_60, noGaps)).toEqual(Array.from({ length: 7 }, () => 'RULE_MISSING'));
    const params = Object.fromEntries(
      Object.entries(SHOWER_DEFAULT_RULES.params).filter(([k]) => k !== 'shower.doorWidthTicks'),
    );
    expect(codes(DOOR_PANEL_60, { ...SHOWER_DEFAULT_RULES, params })).toEqual(['RULE_MISSING']);
  });

  it('a style-specific deduction wins over the generic one', () => {
    const rules: RuleSet = {
      ...SHOWER_DEFAULT_RULES,
      deductions: [
        { junction: 'door-panel', hardwareStyle: 's2', gapTicks: IN / 2 },
        ...SHOWER_DEFAULT_RULES.deductions,
      ],
    };
    const r = size({ ...DOOR_PANEL_60, hardwareStyleId: 's2' }, rules);
    expect(r.panels[1]?.widthTicks).toBe(286_512 - IN / 4);
  });

  it('property: every sized panel is positive, and widths + gaps = the opening', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 30 * IN, max: 120 * IN }),
        fc.integer({ min: 18 * IN, max: 36 * IN }),
        (opening, door) => {
          const r = size(withDoorWidth(withWidth(DOOR_PANEL_60, opening), door));
          expect(r.panels.every((p) => p.widthTicks > 0 && p.heightTicks > 0)).toBe(true);
          if (r.diagnostics.length === 0) {
            expect(r.panels.reduce((s, p) => s + p.widthTicks, 0) + 3 * (IN / 4)).toBe(opening);
          } else {
            expect(door).toBeGreaterThanOrEqual(opening - 3 * (IN / 4));
          }
        },
      ),
    );
  });
});
