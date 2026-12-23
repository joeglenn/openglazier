import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../../geometry/types.js';
import {
  BYPASS_60,
  CORNER,
  DOOR_PANEL_60,
  IN,
  m,
  nonIntegers,
  withOpening,
} from './fixtures.test-support.js';
import { fitToOpening } from './out-of-square.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import { showerScene } from './scene.js';
import type { ShowerInput } from './schema.js';
import { sizePanels } from './size-panels.js';
import { sizeSliders } from './sliders.js';
import { buildTopology } from './topology.js';

const rules = SHOWER_DEFAULT_RULES;
const STYLE = { id: 'a', name: 'A', byRole: { track: 'T' } };

function scene(input: ShowerInput, rails: Parameters<typeof showerScene>[3] = []) {
  const topo = buildTopology(input);
  const sliding = input.system.startsWith('sliding');
  const sized = sliding ? sizeSliders(input, topo, rules, STYLE) : sizePanels(input, topo, rules);
  const fitted = fitToOpening(input, sized.panels, rules);
  const fittings = new Map([['d1', [{ role: 'hinge' as const, at: { x: 0, y: 7 * IN } }]]]);
  return showerScene(fitted.panels, topo, fittings, rails);
}

const dir = (s: { from: Vec2; to: Vec2 }) => {
  const dx = s.to.x - s.from.x;
  const dy = s.to.y - s.from.y;
  const len = Math.hypot(dx, dy);
  return { x: dx / len, y: dy / len };
};
const segment = (r: ReturnType<typeof scene>, id: string) => {
  const s = r.plan.segments.find((x) => x.panelId === id);
  if (!s) throw new Error(`no segment ${id}`);
  return s;
};

const NEO: ShowerInput = {
  ...DOOR_PANEL_60,
  layout: 'neo-angle',
  elements: [
    { kind: 'return', id: 'r1', depth: m(24 * IN), angleDeg: 135 },
    { kind: 'door', id: 'd1', hingeOn: 'glass', hingeSide: 'left' },
    { kind: 'return', id: 'r2', depth: m(24 * IN), angleDeg: 135 },
  ],
  opening: { widthBottom: m(24 * IN), finishedHeightTicks: 72 * IN },
};

describe('showerScene', () => {
  it('plan view of a corner-90 has 2 segments at 90° to each other', () => {
    const r = scene(CORNER);
    expect(r.plan.segments.map((s) => s.panelId)).toEqual(['p1', 'r1']);
    const [a, b] = [dir(segment(r, 'p1')), dir(segment(r, 'r1'))];
    expect(a.x * b.x + a.y * b.y).toBeCloseTo(0, 6);
    expect(b.y).toBeCloseTo(1, 6); // the return runs back into the shower
  });

  it('neo-angle returns sit at 135° to the door, both turning back', () => {
    const r = scene(NEO);
    const d = dir(segment(r, 'd1'));
    for (const id of ['r1', 'r2']) {
      const s = dir(segment(r, id));
      // 135° between the glass faces = the walk turns 45°.
      expect(Math.abs(s.x * d.x + s.y * d.y)).toBeCloseTo(Math.SQRT1_2, 4);
    }
    expect(dir(segment(r, 'r1')).y).toBeLessThan(0); // walking left to right, r1 comes forward…
    expect(dir(segment(r, 'r2')).y).toBeGreaterThan(0); // …and r2 goes back
    // r1 ends where the door run starts.
    expect(segment(r, 'r1').to.x).toBeLessThanOrEqual(segment(r, 'd1').from.x);
  });

  it('a door gets its hinge axis on the hinge side and swings out; fittings pass through', () => {
    const r = scene(DOOR_PANEL_60);
    const d1 = r.scene.panels.find((p) => p.panelId === 'd1');
    expect(d1?.hinge).toEqual({
      axis: [
        { x: 0, y: IN / 2 },
        { x: 0, y: 72 * IN },
      ],
      swingDeg: -90,
    });
    expect(d1?.fittings).toEqual([{ role: 'hinge', at: { x: 0, y: 7 * IN } }]);
    const right = scene({
      ...DOOR_PANEL_60,
      elements: [
        { kind: 'fixed', id: 'p1' },
        { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'right' },
      ],
    });
    expect(right.scene.panels.find((p) => p.panelId === 'd1')?.hinge?.swingDeg).toBe(90);
    expect(r.scene.panels.find((p) => p.panelId === 'p1')?.hinge).toBeUndefined();
  });

  it('front panels sit along x at their run position; a leaning panel starts at its local 0', () => {
    const r = scene(DOOR_PANEL_60);
    expect(segment(r, 'd1')).toEqual({
      panelId: 'd1',
      from: { x: IN / 4, y: 0 },
      to: { x: IN / 4 + 24 * IN, y: 0 },
    });
    const leaning = scene(
      withOpening(
        {
          ...DOOR_PANEL_60,
          elements: [
            { kind: 'fixed', id: 'p1' },
            { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'right' },
          ],
        },
        { widthTop: m(60.5 * IN), widthMid: m(60.25 * IN) },
      ),
    );
    // The top is ½" wider: the panel grows toward the left wall, so its local 0 moves left.
    expect(segment(leaning, 'p1').from.x).toBe(IN / 4 - IN / 2);
  });

  it('a transom sits on top of the front glass', () => {
    const r = scene({
      ...DOOR_PANEL_60,
      elements: [...DOOR_PANEL_60.elements, { kind: 'transom', id: 't1', height: m(12 * IN) }],
    });
    const t1 = r.scene.panels.find((p) => p.panelId === 't1');
    expect(t1?.transform[13]).toBe(72);
  });

  it('the second bypass slider runs on the back track', () => {
    const r = scene(BYPASS_60);
    expect([segment(r, 's1').from.y, segment(r, 's2').from.y]).toEqual([0, IN]);
  });

  it('rails run along the front from its left end at the top of the glass', () => {
    const r = scene(BYPASS_60, [{ role: 'track', lengthTicks: 60 * IN }]);
    expect(r.scene.rails).toEqual([
      {
        role: 'track',
        from: { x: IN / 4, y: 0 },
        to: { x: IN / 4 + 60 * IN, y: 0 },
        heightTicks: 71.75 * IN,
      },
    ]);
  });

  it('plan points are integer ticks; transforms are snapped so every engine agrees', () => {
    const r = scene(NEO);
    expect(nonIntegers(r.plan)).toEqual([]);
    for (const p of r.scene.panels) {
      for (const v of p.transform.slice(0, 12)) expect(Number.isInteger(v * 2 ** 20)).toBe(true);
    }
  });
});
