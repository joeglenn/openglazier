import {
  DEFAULT_RULES,
  type DesignResult,
  type SolveContext,
} from '@openglazier/core/design-engine';
import { TEMPLATE_20x30, solveById } from '@openglazier/core/design-modules';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildScene, setDoorSwing } from './build.js';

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
