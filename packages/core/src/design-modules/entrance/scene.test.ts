import { describe, expect, it } from 'vitest';
import { solveById } from '../registry.js';
import { IN } from './fixtures.test-support.js';
import { ENTRANCE_DEFAULT_RULES } from './rules.js';
import { ENTRANCE_TEMPLATES } from './templates.js';

const ctx = {
  rules: ENTRANCE_DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
} as const;
const solve = (id: string) =>
  solveById('entrance', ENTRANCE_TEMPLATES.find((t) => t.id === id)?.input, ctx);
const scenePanel = (id: string, panelId: string) => {
  const s = solve(id).scene.panels.find((p) => p.panelId === panelId);
  if (!s) throw new Error(`no scene panel ${panelId}`);
  return s;
};

describe('entranceScene', () => {
  it('scene: d1 swings about x = 2 5/8"; the fin is turned 90° (transform entries 0/±1)', () => {
    const d1 = scenePanel('door-2-sidelites-transom', 'd1');
    expect(d1.hinge).toEqual({
      axis: [
        { x: 21336, y: 0 },
        { x: 21336, y: 679196 },
      ],
      swingDeg: -90,
    });
    // At its run position: x 30", y 5/16" above the floor.
    expect(d1.transform.slice(12)).toEqual([30, 2540 / IN, 0, 1]);
    expect(d1.fittings?.map((f) => f.role)).toEqual(['patch', 'patch', 'patch', 'handle']);
    const d2 = scenePanel('pair-doors-transom', 'd2');
    expect(d2.hinge).toEqual({
      axis: [
        { x: 292608 - 21336, y: 0 },
        { x: 292608 - 21336, y: 679196 },
      ],
      swingDeg: 90,
    });
    const fin = scenePanel('storefront-fins', 'fin1');
    expect(fin.transform.slice(0, 12)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0]);
    expect(fin.transform.slice(0, 12).every((v) => [0, 1, -1].includes(v))).toBe(true);
    expect(fin.fittings).toHaveLength(4);
    const input = ENTRANCE_TEMPLATES.find((t) => t.id === 'storefront-fins')?.input;
    const out =
      input &&
      solveById(
        'entrance',
        { ...input, fins: input.fins.map((f) => ({ ...f, side: 'outside' })) },
        ctx,
      );
    expect(out?.scene.panels.find((p) => p.panelId === 'fin1')?.transform.slice(0, 12)).toEqual([
      0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0,
    ]);
    expect(out?.plan.segments.find((s) => s.panelId === 'fin1')?.to.y).toBe(1016 + 96520);
  });

  it('plan: a segment per panel on the glass line, fins perpendicular inside, no transom', () => {
    const exit = solve('door-2-sidelites-transom');
    expect(exit.plan.segments.map((s) => s.panelId)).toEqual(['s1', 'd1', 's2']);
    expect(exit.plan.segments[1]).toEqual({
      panelId: 'd1',
      from: { x: 243840, y: 0 },
      to: { x: 536448, y: 0 },
    });
    const fins = solve('storefront-fins').plan.segments.filter((s) => s.panelId.startsWith('fin'));
    expect(fins.every((s) => s.from.x === s.to.x && s.to.y < s.from.y && s.from.y < 0)).toBe(true);
    expect(exit.scene.rails).toBeUndefined();
  });

  it('a slider hangs 2" inside on a track twice its width, toward its park side', () => {
    const r = solve('sliding-partition');
    const sl = r.scene.panels.find((p) => p.panelId === 'sl');
    expect(sl?.transform.slice(12)).toEqual([(487680 - 9600) / IN, 0, 2, 1]);
    expect(r.scene.rails).toEqual([
      {
        role: 'track',
        from: { x: 478080 - 311808, y: -16256 },
        to: { x: 478080 + 311808, y: -16256 },
        heightTicks: 764608,
      },
    ]);
    expect(r.hardware).toContainEqual({
      sku: 'GENERIC-SLIDE-TRACK',
      qty: 1,
      panelId: 'sl',
      lengthTicks: 623616,
    });
  });
});
