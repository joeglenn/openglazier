import { describe, expect, it } from 'vitest';
import { fitDistance } from './Viewer3D.js';

describe('fitDistance', () => {
  it('landscape fits the vertical fov; portrait backs off to fit the narrower horizontal one', () => {
    const square = fitDistance(1, 35, 1);
    expect(fitDistance(1, 35, 2)).toBe(square);
    expect(square).toBeCloseTo(1 / Math.sin((17.5 * Math.PI) / 180), 12);
    // At 0.7 the sphere touches the left and right edges: its half-angle is the horizontal half-fov.
    const d = fitDistance(1, 35, 0.7);
    const hHalf = Math.atan(Math.tan((17.5 * Math.PI) / 180) * 0.7);
    expect(Math.asin(1 / d)).toBeCloseTo(hHalf, 12);
    expect(d).toBeGreaterThan(square);
  });
});
