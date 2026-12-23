import type { SceneGraph } from '@openglazier/core/design-engine';
import { TICKS_PER_INCH } from '@openglazier/core/units';
import * as THREE from 'three';

// Reused every call, so an animation frame allocates nothing.
const point = new THREE.Vector3();
const axis = new THREE.Vector3();
const turned = new THREE.Vector3();

/**
 * Swings each hinged door of a `buildScene` group to `t` of its open angle (t clamped to [0, 1];
 * NaN = closed) about its hinge axis. Only the door's own rotation and position change.
 */
export function setDoorSwing(group: THREE.Group, scene: SceneGraph, t: number): void {
  const k = t > 0 ? Math.min(1, t) : 0;
  for (const s of scene.panels) {
    if (!s.hinge) continue;
    const door = group.getObjectByName(`panel:${s.panelId}`);
    if (!door) continue;
    const a = s.hinge.axis[0];
    const b = s.hinge.axis[1];
    point.set(a.x / TICKS_PER_INCH, a.y / TICKS_PER_INCH, 0);
    axis.set(b.x - a.x, b.y - a.y, 0).normalize();
    door.quaternion.setFromAxisAngle(axis, THREE.MathUtils.degToRad(k * (s.hinge.swingDeg ?? 90)));
    // Turn about the hinge line, not the panel's origin: p' = a + R(p − a).
    door.position.copy(point).sub(turned.copy(point).applyQuaternion(door.quaternion));
  }
}
