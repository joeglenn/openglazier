import type {
  DesignResult,
  Panel,
  SceneFitting,
  SceneGraph,
} from '@openglazier/core/design-engine';
import {
  applyFeatures,
  bbox,
  tessellate,
  type CutoutDef,
  type Ring,
  type Vec2,
} from '@openglazier/core/geometry';
import { TICKS_PER_INCH, formatCut, type UnitSystem } from '@openglazier/core/units';
import * as THREE from 'three';

export { setDoorSwing, setSlide } from './animate.js';

/** Dimension lines live on their own layer so a viewer toggles them with `camera.layers`. */
export const DIMENSION_LAYER = 1;

export interface SceneOptions {
  readonly units?: UnitSystem;
  /** Needed to cut catalog cutouts; without a def a cutout is left uncut. */
  readonly cutouts?: ReadonlyMap<string, CutoutDef>;
  /** Glass edge tint (seen through the thickness). */
  readonly tint?: THREE.ColorRepresentation;
  /** The page behind the scene: lines turn light on `dark`. */
  readonly scheme?: 'light' | 'dark';
}

const DIM_OFFSET_IN = 2;
const HINGE_RADIUS_IN = 0.375;
/** Simple stand-ins for the fittings, width × height in inches (SYNTHETIC look, not catalog sizes). */
const FITTING_IN = {
  hinge: [2.5, 3.5],
  clamp: [2, 2],
  handle: [0.75, 8],
  patch: [6.5, 2], // 164 × 51 mm (dormakaba PT10/PT20)
  standoff: [2, 2],
  spigot: [2, 8],
} as const;
/** Rail cross-sections, height × depth in inches (SYNTHETIC look); a post is a square of `depth`. */
const RAIL_IN = {
  header: { height: 1.5, depth: 1 },
  track: { height: 1.5, depth: 1 },
  shoe: { height: 4, depth: 2.5 },
  cap: { height: 1.5, depth: 1.5 },
  post: { height: 1.5, depth: 1.5 },
} as const;
/** Fitting colour, roughness and metalness per hardware finish (SYNTHETIC look); else chrome. */
const FINISH: Readonly<Record<string, readonly [number, number, number]>> = {
  'polished-chrome': [0xc0c4c8, 0.3, 0.9],
  'brushed-nickel': [0xb4ada3, 0.5, 0.9],
  'polished-nickel': [0xd2cbbb, 0.25, 0.9],
  'matte-black': [0x1e1e1e, 0.8, 0.2], // a powder coat, not a metal face
  'brushed-brass': [0xc6a04a, 0.45, 0.9],
  'oil-rubbed-bronze': [0x4b3526, 0.6, 0.5],
};
const inches = (ticks: number) => ticks / TICKS_PER_INCH;
const points = (r: Ring) => tessellate(r).map((v) => new THREE.Vector2(inches(v.x), inches(v.y)));

/** The finished glass (notches, clips, holes and cutouts cut in) as a three.js shape in inches. */
function glassShape(p: Panel, cutouts: ReadonlyMap<string, CutoutDef>): THREE.Shape {
  const cut = applyFeatures(p.shape, p.features, cutouts).shape;
  const shape = new THREE.Shape(points(cut.outer));
  shape.holes.push(...cut.holes.map((h) => new THREE.Path(points(h))));
  return shape;
}

function dimension(from: THREE.Vector3, to: THREE.Vector3, label: string, mat: THREE.Material) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, to]), mat);
  line.layers.set(DIMENSION_LAYER);
  line.userData['label'] = label;
  return line;
}

function hinge(id: string, [a, b]: readonly [Vec2, Vec2], mat: THREE.Material): THREE.Mesh {
  const from = new THREE.Vector3(inches(a.x), inches(a.y), 0);
  const dir = new THREE.Vector3(inches(b.x), inches(b.y), 0).sub(from);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(HINGE_RADIUS_IN, HINGE_RADIUS_IN, dir.length()),
    mat,
  );
  mesh.name = `hinge:${id}`;
  mesh.position.copy(from).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function fitting(f: SceneFitting, name: string, thicknessIn: number, mat: THREE.Material) {
  const [w, h] = FITTING_IN[f.role];
  // A pull stands off the room-side face; hinges and clamps grip both faces.
  const depth = f.role === 'handle' ? 0.75 : thicknessIn + 1;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), mat);
  mesh.name = name;
  const z = f.role === 'handle' ? thicknessIn + 1.5 : thicknessIn / 2;
  mesh.position.set(inches(f.at.x), inches(f.at.y), z);
  return mesh;
}

function rail(r: NonNullable<SceneGraph['rails']>[number], name: string, mat: THREE.Material) {
  const dx = inches(r.to.x - r.from.x);
  const dy = inches(r.to.y - r.from.y);
  const [h0, h1] = [inches(r.heightTicks), inches(r.toHeightTicks ?? r.heightTicks)];
  const { height, depth } = RAIL_IN[r.role];
  const post = r.role === 'post';
  const run = Math.hypot(dx, dy);
  const mesh = new THREE.Mesh(
    post
      ? new THREE.BoxGeometry(depth, h1 - h0, depth)
      : new THREE.BoxGeometry(Math.hypot(run, h1 - h0), height, depth),
    mat,
  );
  mesh.name = name;
  // Plan y runs back into the shower, which is world −z.
  mesh.position.set(
    inches(r.from.x) + dx / 2,
    post ? (h0 + h1) / 2 : (h0 + h1) / 2 + height / 2,
    -(inches(r.from.y) + dy / 2),
  );
  // Yaw to the plan direction, then pitch up the rise.
  if (!post) mesh.rotation.set(0, Math.atan2(dy, dx), Math.atan2(h1 - h0, run), 'YZX');
  return mesh;
}

/**
 * One object per panel, named `panel:<id>`, in inches: an extruded glass mesh (`colour`) or its edges
 * (`outline`). A hinged panel sits in a `door:<id>` group carrying its placement, so
 * `setDoorSwing` turns it in place. Fittings (`fitting:<role>:<panel>:<i>`) and rails
 * (`rail:<role>:<i>`) are metal boxes. Materials are shared across panels; the caller disposes
 * geometries and materials.
 */
export function buildScene(
  r: DesignResult,
  mode: 'colour' | 'outline',
  { units = 'imperial', cutouts = new Map(), tint = 0x9fd8b8, scheme = 'light' }: SceneOptions = {},
): THREE.Group {
  const dark = scheme === 'dark';
  const glass =
    mode === 'colour'
      ? new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          transmission: 0.9,
          roughness: 0.05,
          thickness: 0.375,
          attenuationColor: new THREE.Color(tint),
          attenuationDistance: 3, // clear face-on, green through the edges
          side: THREE.DoubleSide,
        })
      : new THREE.LineBasicMaterial({ color: dark ? 0x66d9e8 : 0x0b3d4f });
  const [color, roughness, metalness] = FINISH[r.scene.finish ?? ''] ?? [0xc0c4c8, 0.3, 0.9];
  const metal = new THREE.MeshStandardMaterial({ color, metalness, roughness });
  const dimMat = new THREE.LineBasicMaterial({ color: dark ? 0xdee2e6 : 0x222222 });
  const transforms = new Map(r.scene.panels.map((s) => [s.panelId, s]));

  const group = new THREE.Group();
  for (const p of r.panels) {
    const solid = new THREE.ExtrudeGeometry(glassShape(p, cutouts), {
      depth: inches(p.glass.thicknessTicks),
      bevelEnabled: false,
    });
    const obj =
      glass instanceof THREE.LineBasicMaterial
        ? new THREE.LineSegments(new THREE.EdgesGeometry(solid), glass)
        : new THREE.Mesh(solid, glass);
    if (obj instanceof THREE.LineSegments) solid.dispose();
    obj.name = `panel:${p.id}`;
    const placed = transforms.get(p.id);
    const node = placed?.hinge ? new THREE.Group() : obj;
    if (node !== obj) {
      node.name = `door:${p.id}`;
      node.add(obj);
    }
    if (placed)
      new THREE.Matrix4()
        .fromArray(placed.transform)
        .decompose(node.position, node.quaternion, node.scale);

    const b = bbox(p.shape);
    const [x0, x1, y0, y1] = [b.minX, b.maxX, b.minY, b.maxY].map(inches) as [
      number,
      number,
      number,
      number,
    ];
    obj.add(
      dimension(
        new THREE.Vector3(x0, y0 - DIM_OFFSET_IN, 0),
        new THREE.Vector3(x1, y0 - DIM_OFFSET_IN, 0),
        formatCut(p.cutSize.widthTicks, 16, units),
        dimMat,
      ),
      dimension(
        new THREE.Vector3(x0 - DIM_OFFSET_IN, y0, 0),
        new THREE.Vector3(x0 - DIM_OFFSET_IN, y1, 0),
        formatCut(p.cutSize.heightTicks, 16, units),
        dimMat,
      ),
    );
    if (placed?.hinge) obj.add(hinge(p.id, placed.hinge.axis, metal));
    placed?.fittings?.forEach((f, i) => {
      obj.add(
        fitting(f, `fitting:${f.role}:${p.id}:${String(i)}`, inches(p.glass.thicknessTicks), metal),
      );
    });
    group.add(node);
  }
  r.scene.rails?.forEach((x, i) => {
    group.add(rail(x, `rail:${x.role}:${String(i)}`, metal));
  });
  return group;
}
