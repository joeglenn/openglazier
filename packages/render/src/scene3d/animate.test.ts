import {
  DEFAULT_RULES,
  type DesignResult,
  type SolveContext,
} from '@openglazier/core/design-engine';
import {
  DESIGN_MODULES,
  GENERIC_SHOWER_CATALOG,
  SHOWER_DEFAULT_RULES,
  TEMPLATE_20x30,
  solveById,
} from '@openglazier/core/design-modules';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildScene, setDoorSwing, setSlide } from './build.js';

const IN = 8128;
const ctx: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const base = solveById('test-panel', TEMPLATE_20x30, ctx);
const hinged = (swingDeg?: number, tx = 0): DesignResult => ({
  ...base,
  scene: {
    panels: [
      {
        panelId: 'p1',
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, 0, 0, 1],
        hinge: {
          axis: [
            { x: 0, y: 0 },
            { x: 0, y: 30 * IN },
          ],
          ...(swingDeg === undefined ? {} : { swingDeg }),
        },
      },
    ],
  },
});

const door = (g: THREE.Group) => {
  const o = g.getObjectByName('panel:p1');
  if (!o) throw new Error('no panel:p1');
  return o;
};
/** World position of the panel's local point (x, 0, 0) in inches. */
const world = (g: THREE.Group, x: number) => {
  g.updateMatrixWorld(true);
  return door(g).localToWorld(new THREE.Vector3(x, 0, 0));
};
const angleAboutY = (o: THREE.Object3D) => 2 * Math.atan2(o.quaternion.y, o.quaternion.w); // the axis here is +y

describe('setDoorSwing', () => {
  it('t=1 rotates the door 90° about its hinge axis; t=0 restores it', () => {
    const r = hinged(-90);
    const g = buildScene(r, 'colour');
    setDoorSwing(g, r.scene, 1);
    expect(angleAboutY(door(g))).toBeCloseTo(-Math.PI / 2, 6);
    const free = world(g, 20);
    expect([free.x, free.z]).toEqual([expect.closeTo(0, 6), expect.closeTo(20, 6)]); // out, toward the room
    expect(world(g, 0).length()).toBeCloseTo(0, 6); // the hinge line stays put
    setDoorSwing(g, r.scene, 0);
    expect(angleAboutY(door(g))).toBeCloseTo(0, 6);
    expect(world(g, 20).x).toBeCloseTo(20, 6);
  });

  it('t outside [0,1] is clamped; the default swing is 90°', () => {
    const r = hinged();
    const g = buildScene(r, 'colour');
    setDoorSwing(g, r.scene, 2);
    expect(angleAboutY(door(g))).toBeCloseTo(Math.PI / 2, 6);
    setDoorSwing(g, r.scene, -1);
    expect(angleAboutY(door(g))).toBeCloseTo(0, 6);
    setDoorSwing(g, r.scene, Number.NaN);
    expect(angleAboutY(door(g))).toBeCloseTo(0, 6);
  });

  it('the door swings inside its placed frame', () => {
    const r = hinged(-90, 10);
    const g = buildScene(r, 'colour');
    expect(g.getObjectByName('door:p1')?.position.x).toBe(10);
    setDoorSwing(g, r.scene, 1);
    expect(world(g, 20).x).toBeCloseTo(10, 6);
  });

  it('leaves panels without a hinge alone', () => {
    const g = buildScene(base, 'colour');
    setDoorSwing(g, base.scene, 1);
    expect(door(g).quaternion.equals(new THREE.Quaternion())).toBe(true);
  });
});

describe('setSlide', () => {
  const shower = (id: string) =>
    solveById('shower', DESIGN_MODULES.shower.templates().find((t) => t.id === id)?.input, {
      rules: SHOWER_DEFAULT_RULES,
      catalog: GENERIC_SHOWER_CATALOG,
      units: 'imperial',
    });
  const x = (g: THREE.Group, id: string) => g.getObjectByName(`panel:${id}`)?.position.x;

  it('bypass: the front panel slides over the back one and home again', () => {
    const r = shower('sliding-bypass');
    const g = buildScene(r, 'colour');
    const [s1, s2] = [x(g, 's1') ?? NaN, x(g, 's2') ?? NaN];
    expect(s2).toBeGreaterThan(s1);
    setSlide(g, r, 1);
    expect([x(g, 's1'), x(g, 's2')]).toEqual([s2, s2]);
    setSlide(g, r, 0.5);
    expect(x(g, 's1')).toBeCloseTo((s1 + s2) / 2, 9);
    setSlide(g, r, 0);
    expect(x(g, 's1')).toBe(s1);
  });

  it('barn: the slider clears the opening by its own width; hinged doors are left alone', () => {
    const r = shower('sliding-barn');
    const g = buildScene(r, 'colour');
    const home = x(g, 's1') ?? NaN;
    setSlide(g, r, 2); // clamped to fully open
    const width = (r.panels[0]?.cutSize.widthTicks ?? 0) / IN;
    expect(x(g, 's1')).toBeCloseTo(home - width, 9);
    const doors = shower('door-panel');
    const dg = buildScene(doors, 'colour');
    const before = x(dg, 'p1');
    setSlide(dg, doors, 1);
    expect(x(dg, 'p1')).toBe(before);
  });
});
