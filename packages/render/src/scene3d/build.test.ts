import {
  DEFAULT_RULES,
  type DesignResult,
  type SolveContext,
} from '@openglazier/core/design-engine';
import { TEMPLATE_20x30, solveById } from '@openglazier/core/design-modules';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DIMENSION_LAYER, buildScene } from './build.js';

const IN = 8128;
const ctx: SolveContext = {
  rules: DEFAULT_RULES,
  catalog: { cutouts: new Map(), hardware: new Map() },
  units: 'imperial',
};
const result20x30 = solveById('test-panel', TEMPLATE_20x30, ctx);
const withHole = solveById(
  'test-panel',
  {
    ...TEMPLATE_20x30,
    features: [{ kind: 'hole', id: 'h1', center: { x: 10 * IN, y: 15 * IN }, diameterTicks: IN }],
  },
  ctx,
);

const panelMesh = (g: THREE.Group, id = 'p1') => {
  const m = g.getObjectByName(`panel:${id}`);
  if (!(m instanceof THREE.Mesh)) throw new Error(`no mesh panel:${id}`);
  return m as THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshPhysicalMaterial>;
};
const size = (geometry: THREE.BufferGeometry) => {
  geometry.computeBoundingBox();
  const b = geometry.boundingBox ?? new THREE.Box3();
  return b.getSize(new THREE.Vector3());
};

describe('buildScene', () => {
  it('one mesh per panel, named panel:<id>, depth = thickness in inches', () => {
    const s = size(panelMesh(buildScene(result20x30, 'colour')).geometry);
    expect(s.x).toBeCloseTo(20, 6);
    expect(s.y).toBeCloseTo(30, 6);
    expect(s.z).toBeCloseTo(0.375, 6);
  });

  it('a panel with one hole has one shape hole', () => {
    const shapes = panelMesh(buildScene(withHole, 'colour')).geometry.parameters.shapes;
    const [shape] = Array.isArray(shapes) ? shapes : [shapes];
    expect(shape?.holes).toHaveLength(1);
  });

  it('places each panel by its scene transform (column-major, inches)', () => {
    const [placed] = result20x30.scene.panels;
    if (!placed) throw new Error('no scene panel');
    const moved: DesignResult = {
      ...result20x30,
      scene: {
        panels: [{ ...placed, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] }],
      },
    };
    expect(panelMesh(buildScene(moved, 'colour')).position.x).toBe(10);
  });

  it('colour mode is transmissive glass with a green attenuation tint, shared by every panel', () => {
    const two: DesignResult = {
      ...result20x30,
      panels: [...result20x30.panels, ...withHole.panels.map((p) => ({ ...p, id: 'p2' }))],
    };
    const g = buildScene(two, 'colour');
    const m = panelMesh(g).material;
    expect(m.transmission).toBe(0.9);
    expect(m.attenuationColor.g).toBeGreaterThan(m.attenuationColor.r);
    expect(panelMesh(g, 'p2').material).toBe(m);
  });

  it('outline mode draws panel edges as line segments', () => {
    const o = buildScene(result20x30, 'outline').getObjectByName('panel:p1');
    expect(o).toBeInstanceOf(THREE.LineSegments);
    expect((o as THREE.LineSegments).geometry).toBeInstanceOf(THREE.EdgesGeometry);
  });

  it('width and height dimensions sit on the dimension layer with cut-size labels', () => {
    const dims: THREE.Object3D[] = [];
    buildScene(result20x30, 'colour').traverse((o) => {
      if (typeof o.userData['label'] === 'string') dims.push(o);
    });
    expect(dims.map((d) => d.userData['label'] as unknown)).toEqual(['20"', '30"']);
    expect(dims.every((d) => d.layers.isEnabled(DIMENSION_LAYER) && !d.layers.isEnabled(0))).toBe(
      true,
    );
  });

  it('a hinge axis becomes a hardware cylinder along it', () => {
    const [placed] = result20x30.scene.panels;
    if (!placed) throw new Error('no scene panel');
    const hinged: DesignResult = {
      ...result20x30,
      scene: {
        panels: [
          {
            ...placed,
            hinge: {
              axis: [
                { x: 0, y: 2 * IN },
                { x: 0, y: 28 * IN },
              ],
            },
          },
        ],
      },
    };
    const h = buildScene(hinged, 'colour').getObjectByName('hinge:p1');
    if (!(h instanceof THREE.Mesh)) throw new Error('no hinge mesh');
    h.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(h);
    expect(box.getSize(new THREE.Vector3()).y).toBeCloseTo(26, 6);
    expect(box.getCenter(new THREE.Vector3()).y).toBeCloseTo(15, 6);
  });
});
