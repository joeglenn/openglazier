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

  it('lines are dark on the default light page and light on a dark page', () => {
    const colours = (scheme?: 'light' | 'dark') => {
      const lines = new Set<string>();
      buildScene(result20x30, 'outline', scheme && { scheme }).traverse((o) => {
        if (o instanceof THREE.Line)
          lines.add((o.material as THREE.LineBasicMaterial).color.getHexString());
      });
      return [...lines].sort();
    };
    expect(colours()).toEqual(['0b3d4f', '222222']);
    expect(colours('dark')).toEqual(['66d9e8', 'dee2e6']);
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

  it('fittings and rails become metal primitives at their solved positions', () => {
    const [placed] = result20x30.scene.panels;
    if (!placed) throw new Error('no scene panel');
    const fitted: DesignResult = {
      ...result20x30,
      scene: {
        panels: [
          {
            ...placed,
            fittings: [
              { role: 'clamp', at: { x: 4 * IN, y: 0 } },
              { role: 'handle', at: { x: 20 * IN, y: 15 * IN } },
            ],
          },
        ],
        rails: [
          { role: 'track', from: { x: 0, y: 0 }, to: { x: 0, y: 40 * IN }, heightTicks: 30 * IN },
        ],
      },
    };
    const g = buildScene(fitted, 'colour');
    g.updateMatrixWorld(true);
    const centre = (name: string) => {
      const o = g.getObjectByName(name);
      if (!o) throw new Error(`no ${name}`);
      return new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    };
    expect(centre('fitting:clamp:p1:0').x).toBeCloseTo(4, 6);
    expect(centre('fitting:handle:p1:1').y).toBeCloseTo(15, 6);
    const rail = g.getObjectByName('rail:track:0');
    if (!rail) throw new Error('no rail');
    const size = new THREE.Box3().setFromObject(rail).getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(40, 6); // plan y runs back = world −z
    expect(centre('rail:track:0').z).toBeCloseTo(-20, 6);
  });

  it('a patch fitting is a 6.5" × 2" box named fitting:patch:<panel>:<i>', () => {
    const [placed] = result20x30.scene.panels;
    if (!placed) throw new Error('no scene panel');
    const patched: DesignResult = {
      ...result20x30,
      scene: {
        panels: [{ ...placed, fittings: [{ role: 'patch', at: { x: 3.5 * IN, y: 2 * IN } }] }],
      },
    };
    const box = buildScene(patched, 'colour').getObjectByName('fitting:patch:p1:0');
    if (!(box instanceof THREE.Mesh)) throw new Error('no patch box');
    const s = size(box.geometry as THREE.BoxGeometry);
    expect([s.x, s.y]).toEqual([6.5, 2]);
    expect(s.z).toBeCloseTo(0.375 + 1, 6); // grips both faces
    expect([box.position.x, box.position.y]).toEqual([3.5, 2]);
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

  it('a cap rail with toHeightTicks is pitched; a post is vertical; standoff and spigot boxes are named fitting:<role>:<panel>:<i>', () => {
    const [placed] = result20x30.scene.panels;
    if (!placed) throw new Error('no scene panel');
    const railing: DesignResult = {
      ...result20x30,
      scene: {
        panels: [
          {
            ...placed,
            fittings: [
              { role: 'standoff', at: { x: 4 * IN, y: 2 * IN } },
              { role: 'spigot', at: { x: 5 * IN, y: 0 } },
            ],
          },
        ],
        rails: [
          {
            role: 'cap',
            from: { x: 0, y: 0 },
            to: { x: 11 * IN, y: 0 },
            heightTicks: 30 * IN,
            toHeightTicks: 37 * IN,
          },
          {
            role: 'post',
            from: { x: 0, y: 0 },
            to: { x: 0, y: 0 },
            heightTicks: 0,
            toHeightTicks: 43 * IN,
          },
          { role: 'shoe', from: { x: 0, y: 0 }, to: { x: 0, y: 20 * IN }, heightTicks: 0 },
        ],
      },
    };
    const g = buildScene(railing, 'colour');
    g.updateMatrixWorld(true);
    const box = (name: string) => {
      const o = g.getObjectByName(name);
      if (!(o instanceof THREE.Mesh)) throw new Error(`no ${name}`);
      return o as THREE.Mesh<THREE.BoxGeometry>;
    };
    // 11" along, 7" up: the box runs √170" along its pitch, which is atan(7/11).
    const cap = box('rail:cap:0');
    expect(cap.geometry.parameters.width).toBeCloseTo(Math.sqrt(170), 6);
    expect([cap.geometry.parameters.height, cap.geometry.parameters.depth]).toEqual([1.5, 1.5]);
    expect(cap.rotation.z).toBeCloseTo(Math.atan2(7, 11), 6);
    expect(cap.position.x).toBeCloseTo(5.5, 6);
    expect(cap.position.y).toBeCloseTo(33.5 + 0.75, 6);
    const post = new THREE.Box3().setFromObject(box('rail:post:1'));
    expect(
      post
        .getSize(new THREE.Vector3())
        .toArray()
        .map((v) => Number(v.toFixed(6))),
    ).toEqual([1.5, 43, 1.5]);
    expect(post.min.y).toBeCloseTo(0, 6);
    const shoe = box('rail:shoe:2').geometry.parameters;
    expect([shoe.width, shoe.height, shoe.depth]).toEqual([20, 4, 2.5]);
    expect(size(box('fitting:standoff:p1:0').geometry)).toMatchObject({ x: 2, y: 2 });
    expect(size(box('fitting:spigot:p1:1').geometry)).toMatchObject({ x: 2, y: 8 });
  });
});

describe('hardware finish', () => {
  const metal = (finish?: string) => {
    const r: DesignResult = {
      ...result20x30,
      scene: {
        ...result20x30.scene,
        ...(finish === undefined ? {} : { finish }),
        rails: [{ role: 'header', from: { x: 0, y: 0 }, to: { x: 20 * IN, y: 0 }, heightTicks: 0 }],
      },
    };
    const o = buildScene(r, 'colour').getObjectByName('rail:header:0');
    if (!(o instanceof THREE.Mesh)) throw new Error('no rail');
    return (o.material as THREE.MeshStandardMaterial).color.getHex();
  };
  it('the metal colour follows the finish; none or unknown stays chrome', () => {
    expect(metal()).toBe(0xc0c4c8);
    expect(metal('nonsense')).toBe(0xc0c4c8);
    expect(metal('matte-black')).not.toBe(metal());
    expect(metal('brushed-brass')).not.toBe(metal('matte-black'));
  });
});
