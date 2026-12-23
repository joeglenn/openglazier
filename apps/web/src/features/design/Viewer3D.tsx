import type { DesignResult } from '@openglazier/core/design-engine';
import type { UnitSystem } from '@openglazier/core/units';
import { DIMENSION_LAYER, buildScene, setDoorSwing, setSlide } from '@openglazier/render/scene3d';
import {
  Alert,
  Button,
  Group,
  SegmentedControl,
  Stack,
  Switch,
  useComputedColorScheme,
} from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

type Preset = 'front' | 'plan' | 'iso';
const PRESETS: Record<Preset, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, 1),
  plan: new THREE.Vector3(0, 1, 0.001), // a hair off vertical keeps OrbitControls' up axis defined
  iso: new THREE.Vector3(1, 1, 1).normalize(),
};

const SWING_MS = 800;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface View {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly render: () => void;
}

function dispose(group: THREE.Group) {
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Line)) return;
    const { geometry, material } = o as THREE.Mesh | THREE.Line; // instanceof narrows to <any>
    geometry.dispose();
    for (const m of Array.isArray(material) ? material : [material]) m.dispose();
  });
}

/** How far from a sphere's centre the camera sees all of it, across the narrower of its two fovs. */
export function fitDistance(radius: number, fovDeg: number, aspect: number): number {
  const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(fovDeg / 2)) * Math.min(1, aspect));
  return radius / Math.sin(half);
}

/** Fits the design in view, looking from `direction` (a unit vector from the target). */
function frame(v: View, group: THREE.Group, direction: THREE.Vector3) {
  const sphere = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere());
  if (sphere.isEmpty()) {
    v.render(); // no panels (invalid input): keep the camera where it is
    return;
  }
  const distance = fitDistance(sphere.radius, v.camera.fov, v.camera.aspect);
  v.camera.position.copy(sphere.center).addScaledVector(direction, distance * 1.2);
  v.controls.target.copy(sphere.center);
  v.controls.update(); // fires 'change' → render
}

/** Hinged doors swing and sliders slide, both `t` of the way open. */
function openTo(group: THREE.Group, r: DesignResult, t: number) {
  setDoorSwing(group, r.scene, t);
  setSlide(group, r, t);
}

/**
 * The design in 3D with orbit controls. Renders on demand (only when the camera or the design
 * changes, or while a door swings), so there is no idle frame loop and nothing is allocated while
 * orbiting or swinging.
 */
export function Viewer3D({
  result,
  units = 'imperial',
  height = 360,
  leaf = 'door',
}: {
  result: DesignResult;
  /** What a hinged panel is called: door, gate. */
  leaf?: string;
  units?: UnitSystem;
  /** CSS height of the canvas. */
  height?: number | string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const framed = useRef(false);
  const [noWebGl, setNoWebGl] = useState(false);
  const [mode, setMode] = useState<'colour' | 'outline'>('colour');
  const [dims, setDims] = useState(true);
  const [open, setOpen] = useState(false);
  const swing = useRef(0); // 0 closed … 1 open, kept across design changes
  const doors =
    result.scene.panels.filter((p) => p.hinge).length +
    result.panels.filter((p) => p.role === 'slider').length;
  const hinged = doors > 0;
  const scheme = useComputedColorScheme('light');
  // Rebuilt only when the design changes; the camera moving never touches geometry.
  const group = useMemo(
    () => buildScene(result, mode, { units, scheme }),
    [result, mode, units, scheme],
  );

  useEffect(() => {
    const el = host.current;
    if (el === null) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setNoWebGl(true);
      return;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const labels = new CSS2DRenderer();
    labels.domElement.style.position = 'absolute';
    labels.domElement.style.inset = '0';
    labels.domElement.style.pointerEvents = 'none';
    el.append(renderer.domElement, labels.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
    camera.layers.enable(DIMENSION_LAYER);
    const controls = new OrbitControls(camera, renderer.domElement);
    const render = () => {
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    controls.addEventListener('change', render);
    const fit = () => {
      const { clientWidth: w, clientHeight: h } = el;
      // Hidden (0×0) keeps the last aspect: an aspect of 0 would frame from infinitely far away.
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    fit(); // the first frame() needs the real aspect, before the observer's first callback
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    view.current = { scene, camera, controls, render };
    if (import.meta.env.DEV) Object.assign(window, { __ogViewerInfo: renderer.info }); // e2e probe
    return () => {
      resize.disconnect();
      controls.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
      view.current = null;
      framed.current = false;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v === null) return;
    v.scene.background = new THREE.Color(scheme === 'dark' ? 0x2e2e2e : 0xf4f6f8);
    v.render();
  }, [scheme]);

  useEffect(() => {
    const v = view.current;
    if (v === null) return;
    const lines: THREE.Line[] = [];
    group.traverse((o) => {
      if (o instanceof THREE.Line) lines.push(o as THREE.Line);
    });
    const labels = lines.flatMap((o) => {
      const text: unknown = o.userData['label'];
      if (typeof text !== 'string') return [];
      const div = document.createElement('div');
      div.textContent = text;
      div.style.cssText =
        'font: 12px sans-serif; color: var(--mantine-color-text); background: color-mix(in srgb, var(--mantine-color-body) 80%, transparent); padding: 0 4px';
      const label = new CSS2DObject(div);
      label.layers.set(DIMENSION_LAYER);
      o.geometry.computeBoundingSphere();
      if (o.geometry.boundingSphere) label.position.copy(o.geometry.boundingSphere.center);
      o.add(label);
      return [label];
    });
    openTo(group, result, swing.current);
    v.scene.add(group);
    // Refit to the new size but keep the angle the user orbited to.
    const looking = v.camera.position.clone().sub(v.controls.target).normalize();
    frame(v, group, framed.current ? looking : PRESETS.iso);
    framed.current = true;
    return () => {
      v.scene.remove(group);
      for (const label of labels) {
        label.element.remove();
        label.removeFromParent();
      }
      dispose(group);
    };
  }, [group, result]);

  useEffect(() => {
    const v = view.current;
    const target = open ? 1 : 0;
    if (v === null || swing.current === target) return;
    if (reducedMotion()) {
      swing.current = target;
      openTo(group, result, target);
      v.render();
      return;
    }
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const delta = (now - last) / SWING_MS;
      last = now;
      swing.current =
        target > swing.current
          ? Math.min(target, swing.current + delta)
          : Math.max(target, swing.current - delta);
      openTo(group, result, swing.current);
      v.render();
      if (swing.current !== target) frame = requestAnimationFrame(step); // stops once there
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open, group, result]);

  useEffect(() => {
    const v = view.current;
    if (v === null) return;
    if (dims) v.camera.layers.enable(DIMENSION_LAYER);
    else v.camera.layers.disable(DIMENSION_LAYER);
    v.render();
  }, [dims]);

  if (noWebGl) {
    return (
      <Alert color="yellow" title="No 3D view">
        This browser cannot show the 3D view (WebGL is off or missing). The shop drawing still
        works.
      </Alert>
    );
  }
  return (
    <Stack gap="xs">
      <Group gap="xs">
        {(['front', 'plan', 'iso'] as const).map((p) => (
          <Button
            key={p}
            size="xs"
            variant="default"
            onClick={() => {
              if (view.current) frame(view.current, group, PRESETS[p]);
            }}
          >
            {p === 'iso' ? 'Iso' : p === 'plan' ? 'Plan' : 'Front'}
          </Button>
        ))}
        <SegmentedControl
          size="xs"
          value={mode}
          onChange={(m) => {
            setMode(m === 'outline' ? 'outline' : 'colour');
          }}
          data={[
            { value: 'colour', label: 'Glass' },
            { value: 'outline', label: 'Outline' },
          ]}
        />
        {hinged && (
          <Button
            size="xs"
            variant="default"
            aria-pressed={open}
            onClick={() => {
              setOpen((o) => !o);
            }}
          >
            {`${open ? 'Close' : 'Open'} ${leaf}${doors > 1 ? 's' : ''}`}
          </Button>
        )}
        <Switch
          label="Dimensions"
          checked={dims}
          onChange={(e) => {
            setDims(e.currentTarget.checked);
          }}
        />
      </Group>
      <div
        ref={host}
        role="img"
        aria-label="3D view of the design"
        data-testid="viewer3d"
        style={{ position: 'relative', height, borderRadius: 4, overflow: 'hidden' }}
      />
    </Stack>
  );
}
