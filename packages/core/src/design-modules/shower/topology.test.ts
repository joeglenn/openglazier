import { describe, expect, it } from 'vitest';
import { BYPASS_60, CORNER, DOOR_PANEL_60, IN, m } from './fixtures.test-support.js';
import type { ShowerElement, ShowerInput } from './schema.js';
import { buildTopology, measuresOf } from './topology.js';

const withElements = (i: ShowerInput, elements: ShowerElement[]): ShowerInput => ({
  ...i,
  elements,
});
const withReturnDepth = (i: ShowerInput, depth?: number): ShowerInput =>
  withElements(
    i,
    i.elements.map((e) =>
      e.kind === 'return'
        ? depth === undefined
          ? { kind: 'return', id: e.id, angleDeg: e.angleDeg }
          : { ...e, depth: m(depth) }
        : e,
    ),
  );
const codes = (i: ShowerInput) => buildTopology(i).diagnostics.map((d) => d.code);
const kinds = (i: ShowerInput) => buildTopology(i).junctions.map((j) => j.kind);

describe('buildTopology', () => {
  it('door (wall hinge, left) + fixed → junctions [hinge-wall, door-panel, wall-glass]', () => {
    const t = buildTopology(DOOR_PANEL_60);
    expect(t.junctions).toEqual([
      { leftId: 'wall-left', rightId: 'd1', kind: 'hinge-wall' },
      { leftId: 'd1', rightId: 'p1', kind: 'door-panel' },
      { leftId: 'p1', rightId: 'wall-right', kind: 'wall-glass' },
    ]);
    expect(t.diagnostics).toEqual([]);
  });

  it('corner-90: fixed + return → the return joins at glass-glass-90', () => {
    expect(kinds(CORNER)).toEqual(['wall-glass', 'glass-glass-90', 'wall-glass']);
  });

  it('neo-angle returns at 135° (and odd angles snap to the nearest of 90/135/180)', () => {
    const neo = withElements(CORNER, [
      { kind: 'return', id: 'r1', depth: m(12 * IN), angleDeg: 135 },
      { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'right' },
      { kind: 'fixed', id: 'p1' },
      { kind: 'return', id: 'r2', depth: m(12 * IN), angleDeg: 170 },
    ]);
    expect(kinds(neo)).toEqual([
      'wall-glass',
      'glass-glass-135',
      'hinge-glass',
      'glass-glass-180',
      'wall-glass',
    ]);
  });

  it('a door hinged on a fixed panel → hinge-glass; two fixed panels inline → glass-glass-180', () => {
    const els: ShowerElement[] = [
      { kind: 'fixed', id: 'p1' },
      { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'left' },
      { kind: 'fixed', id: 'p2' },
      { kind: 'fixed', id: 'p3' },
    ];
    expect(kinds(withElements(DOOR_PANEL_60, els))).toEqual([
      'wall-glass',
      'hinge-glass',
      'door-panel',
      'glass-glass-180',
      'wall-glass',
    ]);
  });

  it('two doors hinged on each other → DOORS_HINGED_TOGETHER on the door doing the hinging', () => {
    const t = buildTopology(
      withElements(DOOR_PANEL_60, [
        { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
        { kind: 'door', id: 'd2', hingeOn: 'glass', hingeSide: 'left' },
      ]),
    );
    expect(t.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'DOORS_HINGED_TOGETHER',
        target: { panelId: 'd2' },
      }),
    ]);
  });

  it('double doors meeting in the middle are fine (door-panel junction)', () => {
    const els: ShowerElement[] = [
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
      { kind: 'door', id: 'd2', hingeOn: 'wall', hingeSide: 'right' },
    ];
    expect([
      kinds(withElements(DOOR_PANEL_60, els)),
      codes(withElements(DOOR_PANEL_60, els)),
    ]).toEqual([['hinge-wall', 'door-panel', 'hinge-wall'], []]);
  });

  it('a wall hinge away from a wall, or a glass hinge against a wall → DOOR_HINGED_ON_NOTHING', () => {
    const away = withElements(DOOR_PANEL_60, [
      { kind: 'fixed', id: 'p1' },
      { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
    ]);
    const glassOnWall = withElements(DOOR_PANEL_60, [
      { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'left' },
      { kind: 'fixed', id: 'p1' },
    ]);
    expect([codes(away), codes(glassOnWall)]).toEqual([
      ['DOOR_HINGED_ON_NOTHING'],
      ['DOOR_HINGED_ON_NOTHING'],
    ]);
  });

  it('a return with depth 0 → RETURN_ZERO_WIDTH on that element', () => {
    expect(buildTopology(withReturnDepth(CORNER, 0)).diagnostics).toContainEqual(
      expect.objectContaining({ code: 'RETURN_ZERO_WIDTH', target: { panelId: 'r1' } }),
    );
  });

  it('a return with no depth → MEASURE_MISSING measureId r1.depth', () => {
    expect(buildTopology(withReturnDepth(CORNER)).diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'MEASURE_MISSING',
        target: { measureId: 'r1.depth' },
      }),
    ]);
  });

  it('no widthTop, widthMid or widthBottom → MEASURE_MISSING opening.width', () => {
    const t = buildTopology({ ...DOOR_PANEL_60, opening: { finishedHeightTicks: 72 * IN } });
    expect(t.diagnostics.map((d) => [d.code, d.target])).toEqual([
      ['MEASURE_MISSING', { measureId: 'opening.width' }],
    ]);
  });

  it('transoms sit above the run: no junctions of their own', () => {
    const t = buildTopology(
      withElements(DOOR_PANEL_60, [
        ...DOOR_PANEL_60.elements,
        { kind: 'transom', id: 't1', height: m(12 * IN) },
      ]),
    );
    expect(t.junctions.map((j) => j.rightId)).toEqual(['d1', 'p1', 'wall-right']);
  });

  it('sliders: bypass needs two, barn needs one, and the system must match the elements', () => {
    expect(kinds(BYPASS_60)).toEqual(['wall-glass', 'slider-overlap', 'wall-glass']);
    expect(codes(BYPASS_60)).toEqual([]);
    const one = withElements(BYPASS_60, [{ kind: 'slider', id: 's1' }]);
    expect(codes(one)).toEqual(['SLIDER_NEEDS_TWO_PANELS']);
    expect(codes({ ...one, system: 'sliding-barn' })).toEqual([]);
    expect(codes({ ...BYPASS_60, system: 'sliding-barn' })).toEqual(['BARN_NEEDS_ONE_PANEL']);
    expect(codes({ ...BYPASS_60, system: 'frameless' })).toEqual([
      'SYSTEM_ELEMENT_MISMATCH',
      'SYSTEM_ELEMENT_MISMATCH',
    ]);
    expect(codes({ ...DOOR_PANEL_60, system: 'sliding-barn' })).toContain(
      'SYSTEM_ELEMENT_MISMATCH',
    );
    const transom: ShowerInput = {
      ...BYPASS_60,
      elements: [...BYPASS_60.elements, { kind: 'transom', id: 't1', height: m(IN) }],
    };
    expect(codes(transom)).toEqual(['SYSTEM_ELEMENT_MISMATCH']);
  });
});

describe('measuresOf', () => {
  it('lists every measure given, with stable ids', () => {
    const i: ShowerInput = {
      ...CORNER,
      opening: { ...CORNER.opening, heightLeft: m(72 * IN) },
      elements: [...CORNER.elements, { kind: 'transom', id: 't1', height: m(IN) }],
      kneeWall: {
        side: 'left',
        height: m(36 * IN),
        thickness: m(4 * IN),
        steps: [{ height: m(18 * IN), thickness: m(12 * IN) }],
      },
    };
    expect(measuresOf(i).map((x) => x.id)).toEqual([
      'opening.widthBottom',
      'opening.heightLeft',
      'r1.depth',
      't1.height',
      'kneeWall.height',
      'kneeWall.thickness',
      'kneeWall.steps.0.height',
      'kneeWall.steps.0.thickness',
    ]);
  });
});
