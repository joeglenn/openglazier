import { describe, expect, it } from 'vitest';
import { Length } from '../../units/length.js';
import {
  DOOR_2_SIDELITES_TRANSOM,
  IN,
  R,
  entrance,
  m,
  withoutParam,
} from './fixtures.test-support.js';
import { layoutRun } from './layout.js';
import type { EntranceInput } from './schema.js';

const X = DOOR_2_SIDELITES_TRANSOM;
const slots = (i: EntranceInput, rules = R) =>
  layoutRun(i, rules).slots.map((s) => [s.id, s.x, s.widthTicks]);
const codes = (i: EntranceInput, rules = R) => layoutRun(i, rules).diagnostics.map((d) => d.code);
const withWidth = (ticks: number): EntranceInput => ({
  ...X,
  opening: { ...X.opening, width: m(ticks) },
});

describe('layoutRun', () => {
  it('96" opening: wall | s1 | 36" door | s2 | wall → s1 and s2 29 3/4" (241808) at x 1016 and 537464', () => {
    // (96" − 36" − 4 × 1/8" gaps) / 2 = 29 3/4" = 241808 ticks; d1 at 1/8" + 29 3/4" + 1/8" = 30".
    expect(slots(X)).toEqual([
      ['s1', 1016, 241808],
      ['d1', 243840, 292608],
      ['s2', 537464, 241808],
    ]);
    expect(layoutRun(X, R).slots.map((s) => s.kind)).toEqual(['fixed', 'door', 'fixed']);
    expect(codes(X)).toEqual([]);
  });

  it('96" + 1 tick → still 241808 each, 1 tick left (Review Focus 7)', () => {
    expect(slots(withWidth(96 * IN + 1))).toEqual(slots(X));
  });

  it('2438.4 mm × 2743.2 mm on an imperial install gives exactly the 96" × 108" slots', () => {
    const mm = (v: number) => m(Length.mm(v).ticks);
    const metric = { ...X, opening: { width: mm(2438.4), height: mm(2743.2) } };
    expect(metric.opening.width.valueTicks).toBe(780288);
    expect(slots(metric)).toEqual(slots(X));
  });

  it('a 100" door in a 96" opening → OPENING_TOO_NARROW and no fixed slots; never a negative width (Review Focus 7)', () => {
    const wide = {
      ...X,
      elements: X.elements.map((e) => (e.kind === 'door' ? { ...e, widthTicks: 100 * IN } : e)),
    };
    const r = layoutRun(wide, R);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['OPENING_TOO_NARROW']);
    expect(r.slots.map((s) => s.id)).toEqual(['d1']);
    expect(r.slots.every((s) => s.widthTicks > 0 && s.x >= 0)).toBe(true);
  });

  it('a 0" sidelite remainder → PANEL_TOO_SMALL and the share-less lites are dropped (Review Focus 7)', () => {
    // 36" door + 4 gaps = 36 1/2": nothing is left for s1 and s2.
    const r = layoutRun(withWidth(36 * IN + 4 * 1016), R);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['PANEL_TOO_SMALL']);
    expect(r.slots.map((s) => s.id)).toEqual(['d1']);
    // 1 tick left over two lites still floors to 0.
    expect(codes(withWidth(36 * IN + 4 * 1016 + 1))).toEqual(['PANEL_TOO_SMALL']);
  });

  it('a slider has no gaps: wall | f1 | slider 36" | wall on 96" → f1 59 7/8" (486664)', () => {
    const i = entrance({
      glass: X.glass,
      opening: X.opening,
      elements: [
        { kind: 'fixed', id: 'f1' },
        { kind: 'slider', id: 'sl', clearWidthTicks: 36 * IN, parkSide: 'left' },
      ],
    });
    expect(slots(i)).toEqual([
      ['f1', 1016, 486664],
      ['sl', 487680, 292608],
    ]);
  });

  it('fixed ↔ fixed is a joint gap; every width given and short of the opening → WIDTHS_DONT_FILL_OPENING', () => {
    const lites = (a: number, b: number) =>
      entrance({
        glass: X.glass,
        opening: X.opening,
        elements: [
          { kind: 'fixed', id: 'a', widthTicks: a },
          { kind: 'fixed', id: 'b', widthTicks: b },
        ],
      });
    // 96" − 3 × 1/8" = 95 5/8" of glass.
    expect(slots(lites(47 * IN, 48 * IN + 5 * 1016))).toEqual([
      ['a', 1016, 47 * IN],
      ['b', 47 * IN + 2032, 48 * IN + 5080],
    ]);
    expect(codes(lites(47 * IN, 48 * IN + 5 * 1016))).toEqual([]);
    expect(codes(lites(47 * IN, 48 * IN + 5 * 1016 - R.validation.sumToleranceTicks))).toEqual([]);
    expect(codes(lites(47 * IN, 48 * IN))).toEqual(['WIDTHS_DONT_FILL_OPENING']);
    expect(codes(lites(47 * IN, 49 * IN))).toEqual(['OPENING_TOO_NARROW']);
  });

  it('a door between two doors is door-gapped; a door width defaults from the rules', () => {
    const pair = entrance({
      glass: X.glass,
      opening: { ...X.opening, width: m(72 * IN + 3 * 1016) },
      elements: [
        { kind: 'door', id: 'd1', pivotSide: 'left' },
        { kind: 'door', id: 'd2', pivotSide: 'right' },
      ],
    });
    expect(slots(pair)).toEqual([
      ['d1', 1016, 292608],
      ['d2', 294640, 292608],
    ]);
    expect(codes(pair)).toEqual([]);
  });

  it('measures: approximate → MEASURE_APPROXIMATE; 0 → MEASURE_MISSING; a missing rule → RULE_MISSING', () => {
    const approx = { ...X, transom: { doorHeight: m(84 * IN, 'approximate') } };
    expect(codes(approx)).toEqual(['MEASURE_APPROXIMATE']);
    const noHeight = { ...X, opening: { ...X.opening, height: m(0) } };
    expect(codes(noHeight)).toEqual(['MEASURE_MISSING']);
    expect(codes(X, withoutParam('entrance.doorGapTicks'))).toContain('RULE_MISSING');
  });
});
